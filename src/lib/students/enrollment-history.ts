import type { createClient } from "@/lib/supabase/client";

type SupabaseBrowserClient = ReturnType<typeof createClient>;

/**
 * PostgREST `in.()` filters travel in the request URL, so a few hundred UUIDs
 * push the query string past proxy URL limits ("Bad Request" 400) — receipt
 * history can hand these loaders 600+ student/bill ids. Kept local because
 * this module is imported directly by tests/academic-year-history.test.mjs
 * under plain Node, which cannot resolve the `@/` alias for a shared helper.
 */
const ID_BATCH_SIZE = 100;

async function selectInIdBatches<TRow>(
  supabase: SupabaseBrowserClient,
  runBatch: (
    batch: string[],
  ) => PromiseLike<{ data: TRow[] | null; error?: { message: string } | null }>,
  ids: string[],
): Promise<{ data: TRow[] | null; error: { message: string } | null }> {
  const uniqueIds = Array.from(new Set(ids));
  const rows: TRow[] = [];

  for (let index = 0; index < uniqueIds.length; index += ID_BATCH_SIZE) {
    const { data, error } = await runBatch(
      uniqueIds.slice(index, index + ID_BATCH_SIZE),
    );
    if (error) return { data: null, error };
    rows.push(...(data || []));
  }

  return { data: rows, error: null };
}

export type EnrollmentLabel = {
  academicYearId: string;
  academicYearName: string;
  className: string;
  sectionName: string;
};

export function enrollmentKey(studentId: string, academicYearId: string) {
  return `${studentId}|${academicYearId}`;
}

export function resolveStudentYearPlacement({
  student,
  academicYearId,
  enrollment,
  billClassId,
}: {
  student: {
    academic_year_id: string | null;
    class_id: string | null;
    section_id: string | null;
  };
  academicYearId: string;
  enrollment?: { class_id: string | null; section_id: string | null } | null;
  billClassId?: string | null;
}) {
  if (enrollment) return enrollment;
  if (billClassId) return { class_id: billClassId, section_id: null };
  if (student.academic_year_id === academicYearId) {
    return { class_id: student.class_id, section_id: student.section_id };
  }
  return null;
}

export class SchoolScopeError extends Error {
  constructor(message = "Record belongs to a different school.") {
    super(message);
    this.name = "SchoolScopeError";
  }
}

export function assertSameSchool(
  recordSchoolId: string | null | undefined,
  expectedSchoolId: string,
) {
  if (!recordSchoolId || recordSchoolId !== expectedSchoolId) {
    throw new SchoolScopeError();
  }
}

export type EnrollmentRecord = {
  id: string;
  school_id: string;
  student_id: string;
  academic_year_id: string;
  class_id: string | null;
  section_id: string | null;
  enrollment_status: string;
  promotion_from_enrollment_id?: string | null;
};

export function buildEnrollmentLookup(rows: EnrollmentRecord[]) {
  return new Map(
    rows.map((row) => [enrollmentKey(row.student_id, row.academic_year_id), row]),
  );
}

export function resolveHistoricalPlacement({
  lookup,
  studentId,
  academicYearId,
  currentStudent,
}: {
  lookup: ReadonlyMap<string, EnrollmentRecord>;
  studentId: string;
  academicYearId: string;
  currentStudent: {
    academic_year_id: string | null;
    class_id: string | null;
    section_id: string | null;
  };
}) {
  const enrollment = lookup.get(enrollmentKey(studentId, academicYearId));
  if (enrollment) {
    return {
      classId: enrollment.class_id,
      sectionId: enrollment.section_id,
      source: "enrollment" as const,
      enrollmentStatus: enrollment.enrollment_status,
    };
  }
  if (currentStudent.academic_year_id === academicYearId) {
    return {
      classId: currentStudent.class_id,
      sectionId: currentStudent.section_id,
      source: "current-student" as const,
      enrollmentStatus: "active",
    };
  }
  return {
    classId: null,
    sectionId: null,
    source: "unknown" as const,
    enrollmentStatus: null,
  };
}

export type CarryForwardLine = {
  fee_category_id: string | null;
  category_name: string;
  academic_year_name: string;
  amount: number;
};

const CARRY_FORWARD_NOTE_PREFIX = "[[fee-category-carry-forward:v1]]";

function roundMoney(value: number) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

export function buildCarryForwardLines({
  billBalance,
  academicYearName,
  items,
  paidByItemId,
}: {
  billBalance: number | string | null;
  academicYearName: string;
  items: Array<{
    id: string;
    fee_category_id: string | null;
    description: string | null;
    amount: number | string | null;
    discount?: number | string | null;
    net_amount?: number | string | null;
  }>;
  paidByItemId: ReadonlyMap<string, number>;
}): CarryForwardLine[] {
  const outstanding = Math.max(Number(billBalance || 0), 0);
  if (outstanding <= 0.005) return [];

  let lines = items.flatMap((item) => {
    const net = Number(
      item.net_amount ??
        (Number(item.amount || 0) - Number(item.discount || 0)),
    );
    const remaining = Math.max(net - (paidByItemId.get(item.id) || 0), 0);
    if (remaining <= 0.005) return [];
    return [{
      fee_category_id: item.fee_category_id || null,
      category_name: item.description?.trim() || "Fee",
      academic_year_name: academicYearName,
      amount: roundMoney(remaining),
    }];
  });

  const lineTotal = lines.reduce((sum, line) => sum + line.amount, 0);
  if (lineTotal > outstanding + 0.005) {
    lines = lines.map((line) => ({
      ...line,
      amount: roundMoney((line.amount / lineTotal) * outstanding),
    }));
    const difference = roundMoney(
      outstanding - lines.reduce((sum, line) => sum + line.amount, 0),
    );
    if (lines.length && difference !== 0) {
      const last = lines.length - 1;
      lines[last] = {
        ...lines[last],
        amount: roundMoney(lines[last].amount + difference),
      };
    }
  } else if (outstanding - lineTotal > 0.005) {
    lines.push({
      fee_category_id: null,
      category_name: lineTotal === 0 ? "Unallocated fee balance" : "Other outstanding fee",
      academic_year_name: academicYearName,
      amount: roundMoney(outstanding - lineTotal),
    });
  }

  lines = lines.filter((line) => line.amount > 0.005);
  return lines.length
    ? lines
    : [{
        fee_category_id: null,
        category_name: "Unallocated fee balance",
        academic_year_name: academicYearName,
        amount: roundMoney(outstanding),
      }];
}

export function serializeCarryForwardNotes(lines: CarryForwardLine[]) {
  return `${CARRY_FORWARD_NOTE_PREFIX}${JSON.stringify({ items: lines })}`;
}

export function parseCarryForwardNotes(
  notes: string | null | undefined,
): CarryForwardLine[] | null {
  if (!notes?.startsWith(CARRY_FORWARD_NOTE_PREFIX)) return null;
  try {
    const parsed: unknown = JSON.parse(notes.slice(CARRY_FORWARD_NOTE_PREFIX.length));
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !("items" in parsed) ||
      !Array.isArray(parsed.items)
    ) {
      return null;
    }
    return parsed.items
      .filter((item): item is CarryForwardLine =>
        Boolean(item) &&
        typeof item === "object" &&
        "category_name" in item &&
        typeof item.category_name === "string" &&
        "academic_year_name" in item &&
        typeof item.academic_year_name === "string" &&
        "amount" in item &&
        Number.isFinite(Number(item.amount)) &&
        Number(item.amount) > 0,
      )
      .map((item) => ({
        fee_category_id:
          "fee_category_id" in item && typeof item.fee_category_id === "string"
            ? item.fee_category_id
            : null,
        category_name: item.category_name,
        academic_year_name: item.academic_year_name,
        amount: roundMoney(Number(item.amount)),
      }));
  } catch {
    return null;
  }
}

type OutstandingBill = {
  student_id: string;
  balance_amount: number | string | null;
  status?: string | null;
};

export function isOutstandingBill(bill: OutstandingBill) {
  const status = (bill.status || "").toLowerCase();
  return (
    status !== "cancelled" &&
    status !== "carried_forward" &&
    Number(bill.balance_amount || 0) > 0.005
  );
}

export function sumStudentOutstanding(bills: OutstandingBill[], studentId: string) {
  return roundMoney(
    bills
      .filter((bill) => bill.student_id === studentId && isOutstandingBill(bill))
      .reduce((sum, bill) => sum + Math.max(Number(bill.balance_amount || 0), 0), 0),
  );
}

export function isYearEligibleForArchive(
  year: {
    end_date: string | null;
    is_current: boolean;
    archived_at?: string | null;
  },
  retentionYears: number,
  today = new Date(),
) {
  if (
    !year.end_date ||
    year.is_current ||
    year.archived_at ||
    !Number.isFinite(retentionYears) ||
    retentionYears <= 0
  ) {
    return false;
  }
  const cutoff = new Date(today);
  cutoff.setFullYear(cutoff.getFullYear() - retentionYears);
  const endDate = new Date(`${year.end_date}T00:00:00`);
  return Number.isFinite(endDate.getTime()) && endDate < cutoff;
}

/**
 * Returns the class/section each student belonged to in each academic year.
 *
 * A student who was in Class 1 in 2025-2026 and promoted to Class 2 for
 * 2026-2027 has two rows, so old receipts and bills keep showing Class 1.
 * If the student_enrollments table is not available (migration not applied)
 * an empty map is returned and callers fall back to the student's current class.
 */
export async function loadEnrollmentLabels(
  supabase: SupabaseBrowserClient,
  schoolId: string,
  studentIds: string[],
): Promise<Map<string, EnrollmentLabel>> {
  const result = new Map<string, EnrollmentLabel>();
  const ids = Array.from(new Set(studentIds.filter(Boolean)));
  if (!schoolId || ids.length === 0) return result;

  // Batched: receipt history can pass 600+ student ids, which overflows the
  // URL limit for a single `in.()` filter ("Bad Request" 400).
  const { data: rows, error } = await selectInIdBatches(
    supabase,
    (batch) =>
      supabase
        .from("student_enrollments")
        .select("student_id, academic_year_id, class_id, section_id")
        .eq("school_id", schoolId)
        .in("student_id", batch),
    ids,
  );

  if (error || !rows?.length) return result;

  const classIds = Array.from(new Set(rows.map((r) => r.class_id).filter(Boolean))) as string[];
  const sectionIds = Array.from(new Set(rows.map((r) => r.section_id).filter(Boolean))) as string[];
  const yearIds = Array.from(new Set(rows.map((r) => r.academic_year_id).filter(Boolean))) as string[];

  const [classes, sections, years] = await Promise.all([
    classIds.length
      ? supabase.from("classes").select("id, name").in("id", classIds)
      : Promise.resolve({ data: [] as Array<{ id: string; name: string }> }),
    sectionIds.length
      ? supabase.from("sections").select("id, name").in("id", sectionIds)
      : Promise.resolve({ data: [] as Array<{ id: string; name: string }> }),
    yearIds.length
      ? supabase.from("academic_years").select("id, name").in("id", yearIds)
      : Promise.resolve({ data: [] as Array<{ id: string; name: string }> }),
  ]);

  const className = new Map((classes.data || []).map((c) => [c.id, c.name]));
  const sectionName = new Map((sections.data || []).map((s) => [s.id, s.name]));
  const yearName = new Map((years.data || []).map((y) => [y.id, y.name]));

  for (const row of rows) {
    result.set(enrollmentKey(row.student_id, row.academic_year_id), {
      academicYearId: row.academic_year_id,
      academicYearName: String(yearName.get(row.academic_year_id) ?? ""),
      className: row.class_id ? String(className.get(row.class_id) ?? "") : "",
      sectionName: row.section_id ? String(sectionName.get(row.section_id) ?? "") : "",
    });
  }

  return result;
}

export type BillRef = {
  id: string;
  student_id: string;
  academic_year_id: string | null;
};

/**
 * Class/section label for each bill, based on the academic year of the bill.
 *
 * Priority:
 *  1. student_enrollments row for (student, bill year)
 *  2. the class of the fee structure the bill was created from. This works
 *     even for students promoted before enrollment history existed, because
 *     a 2025-2026 bill was built from the Class 1 fee structure.
 * Returns no entry when neither is known; callers then fall back to the
 * student's current class.
 */
export async function loadBillClassLabels(
  supabase: SupabaseBrowserClient,
  schoolId: string,
  bills: BillRef[],
): Promise<Map<string, EnrollmentLabel>> {
  const result = new Map<string, EnrollmentLabel>();
  const withYear = bills.filter((bill) => bill.id && bill.student_id && bill.academic_year_id);
  if (!schoolId || withYear.length === 0) return result;

  const enrollments = await loadEnrollmentLabels(
    supabase,
    schoolId,
    withYear.map((bill) => bill.student_id),
  );

  const missing: BillRef[] = [];
  for (const bill of withYear) {
    const label = enrollments.get(enrollmentKey(bill.student_id, bill.academic_year_id as string));
    if (label?.className) result.set(bill.id, label);
    else missing.push(bill);
  }
  if (missing.length === 0) return result;

  // Batched: bill lists from receipt history can hold 600+ ids.
  const { data: items } = await selectInIdBatches(
    supabase,
    (batch) =>
      supabase
        .from("fee_bill_items")
        .select("bill_id, fee_structure_id")
        .eq("school_id", schoolId)
        .in("bill_id", batch)
        .not("fee_structure_id", "is", null),
    missing.map((bill) => bill.id),
  );

  const structureIds = Array.from(
    new Set((items || []).map((item) => item.fee_structure_id).filter(Boolean)),
  ) as string[];
  if (structureIds.length === 0) return result;

  const { data: structures } = await supabase
    .from("fee_structures")
    .select("id, class_id")
    .eq("school_id", schoolId)
    .in("id", structureIds);

  const classIdByStructure = new Map<string, string>();
  for (const structure of structures || []) {
    if (structure.class_id) classIdByStructure.set(structure.id, structure.class_id);
  }
  const classIds = Array.from(new Set(classIdByStructure.values()));
  if (classIds.length === 0) return result;

  const yearIds = Array.from(new Set(missing.map((bill) => bill.academic_year_id as string)));
  const [classes, years] = await Promise.all([
    supabase.from("classes").select("id, name").in("id", classIds),
    supabase.from("academic_years").select("id, name").in("id", yearIds),
  ]);
  const classNameById = new Map<string, string>(
    (classes.data || []).map((c: { id: string; name: string }) => [c.id, c.name]),
  );
  const yearNameById = new Map<string, string>(
    (years.data || []).map((y: { id: string; name: string }) => [y.id, y.name]),
  );

  const classIdByBill = new Map<string, string>();
  for (const item of items || []) {
    const classId = item.fee_structure_id ? classIdByStructure.get(item.fee_structure_id) : undefined;
    if (classId && !classIdByBill.has(item.bill_id)) classIdByBill.set(item.bill_id, classId);
  }

  for (const bill of missing) {
    const classId = classIdByBill.get(bill.id);
    const className = classId ? classNameById.get(classId) : undefined;
    if (!className) continue;
    result.set(bill.id, {
      academicYearId: bill.academic_year_id as string,
      academicYearName: yearNameById.get(bill.academic_year_id as string) || "",
      className,
      sectionName: "",
    });
  }

  return result;
}
