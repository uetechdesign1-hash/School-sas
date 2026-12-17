"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BadgePercent,
  Check,
  CheckSquare,
  ChevronRight,
  Clock3,
  FileSpreadsheet,
  GraduationCap,
  IndianRupee,
  Loader2,
  Square,
  Users,
  X,
} from "lucide-react";
import { annualAmount } from "@/lib/fees/year-bill";
import { createClient } from "@/lib/supabase/client";
import { pagedRead } from "@/lib/supabase/paged-read";
import {
  calculateCarriedForwardAmount,
  isCarryForwardFromEarlierAcademicYear,
  summarizeAcademicYearFeeTotals,
  summarizeStudentFees,
  sumStudentPaymentsForYear,
} from "@/lib/fees/student-fee-summary";
import { resolveStudentYearPlacement } from "@/lib/students/enrollment-history";

type StudentStatus =
  | "active"
  | "inactive"
  | "transferred"
  | "completed"
  | "alumni";

type Student = {
  id: string;
  school_id: string;
  academic_year_id: string | null;
  admission_no: string;
  roll_no: string | null;
  first_name: string;
  middle_name: string | null;
  last_name: string | null;
  parent_phone: string | null;
  gender: "male" | "female" | "other" | null;
  class_id: string | null;
  section_id: string | null;
  status: StudentStatus;
  photo_url: string | null;
  city: string | null;
};

type SchoolClass = {
  id: string;
  name: string;
  display_order: number;
};

type Section = {
  id: string;
  class_id: string;
  name: string;
};

type AcademicYear = {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  is_current: boolean;
};

type PromotionForm = {
  targetAcademicYearId: string;
  targetClassId: string;
  targetSectionId: string;
};

type FeeStructure = {
  id: string;
  academic_year_id: string;
  class_id: string | null;
  active: boolean;
};

type FeeStructureItem = {
  fee_structure_id: string;
  amount: number;
  frequency: string;
  mandatory: boolean;
};

export default function StudentsPage() {
  const [students, setStudents] = useState<Student[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [academicYears, setAcademicYears] = useState<AcademicYear[]>([]);
  const [feeStructures, setFeeStructures] = useState<FeeStructure[]>([]);
  const [feeStructureItems, setFeeStructureItems] = useState<FeeStructureItem[]>([]);
  const [role, setRole] = useState("");

  // Fee totals across ALL students of ALL classes (canonical fee_bills source,
  // same as the per-student dashboard boxes and the Fee Ledger).
  // Raw fee rows are kept so every box can be recomputed for the academic
  // year chosen in the selector (current year by default).
  const [feeYearId, setFeeYearId] = useState("");
  const [yearBills, setYearBills] = useState<
    Array<{
      id: string;
      student_id: string;
      academic_year_id: string | null;
      bill_date?: string | null;
      total_amount: number;
      paid_amount: number;
      balance_amount: number;
      status: string | null;
    }>
  >([]);
  const [yearPayments, setYearPayments] = useState<
    Array<{
      bill_id: string | null;
      student_id: string | null;
      payment_date: string | null;
      amount: number | null;
    }>
  >([]);
  const [yearConcessions, setYearConcessions] = useState<
    Array<{ student_id: string; bill_id: string | null; amount: number }>
  >([]);
  const [yearCarryForwards, setYearCarryForwards] = useState<
    Array<{
      student_id: string;
      to_academic_year_id: string;
      source_bill_id: string | null;
      source_academic_year_id: string | null;
      target_bill_id?: string | null;
      amount: number;
      paid_amount: number;
      status: string | null;
    }>
  >([]);
  const [yearCarryForwardItems, setYearCarryForwardItems] = useState<
    Array<{
      id: string;
      bill_id: string;
      description: string | null;
      net_amount: number | null;
      amount: number | null;
      discount: number | null;
    }>
  >([]);
  const [yearPaymentAllocations, setYearPaymentAllocations] = useState<
    Array<{ fee_bill_item_id: string | null; amount: number | null }>
  >([]);
  // "studentId|yearId" -> class derived from the fee structure of that year's bill
  const [billClassByYear, setBillClassByYear] = useState<Map<string, string>>(new Map());
  // "studentId|yearId" -> class/section the student had in that year
  const [enrollmentByYear, setEnrollmentByYear] = useState<
    Map<string, { class_id: string | null; section_id: string | null }>
  >(new Map());

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [classId, setClassId] = useState("all");
  const [sectionId, setSectionId] = useState("all");
  const [carryForwardFilter, setCarryForwardFilter] = useState("all");

  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);
  const [promotionOpen, setPromotionOpen] = useState(false);
  const [promotionStudentIds, setPromotionStudentIds] = useState<string[]>([]);
  const [promoting, setPromoting] = useState(false);
  const [promotionError, setPromotionError] = useState("");

  const [promotionForm, setPromotionForm] = useState<PromotionForm>({
    targetAcademicYearId: "",
    targetClassId: "",
    targetSectionId: "",
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const loadingStudents = useRef(false);

  useEffect(() => {
    void loadStudents();

    const refreshStudents = () => {
      if (document.visibilityState === "visible") {
        void loadStudents();
      }
    };

    window.addEventListener("focus", refreshStudents);
    document.addEventListener("visibilitychange", refreshStudents);
    return () => {
      window.removeEventListener("focus", refreshStudents);
      document.removeEventListener("visibilitychange", refreshStudents);
    };
  }, []);

  async function loadStudents() {
    if (loadingStudents.current) return;
    loadingStudents.current = true;

    try {
      setLoading(true);
      setError("");

      const supabase = createClient();

      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        window.location.assign("/login");
        return;
      }

      const { data: membership, error: membershipError } = await supabase
        .from("school_users")
        .select("school_id, role, is_active")
        .eq("user_id", user.id)
        .eq("is_active", true)
        .limit(1)
        .maybeSingle();

      if (membershipError) {
        throw membershipError;
      }

      if (!membership) {
        throw new Error("Your account is not assigned to a school.");
      }

      const schoolId = membership.school_id;
      setRole(String(membership.role || "").toLowerCase());

      const [
        studentsResult,
        classesResult,
        sectionsResult,
        yearsResult,
        feeStructuresResult,
        feeStructureItemsResult,
        feeBillsResult,
        feeBillItemsResult,
        feeConcessionsResult,
        feePaymentsResult,
      ] = await Promise.all([
        pagedRead((from, to) =>
          supabase
            .from("students")
            .select(
            `
              id,
              school_id,
              academic_year_id,
              admission_no,
              roll_no,
              first_name,
              middle_name,
              last_name,
              parent_phone,
              gender,
              class_id,
              section_id,
              status,
              photo_url,
              city
            `,
            )
            .eq("school_id", schoolId)
            .order("created_at", { ascending: false })
            .order("id", { ascending: true })
            .range(from, to),
        ),

        supabase
          .from("classes")
          .select("id, name, display_order")
          .eq("school_id", schoolId)
          .order("display_order", { ascending: true })
          .order("name", { ascending: true }),

        supabase
          .from("sections")
          .select("id, class_id, name")
          .eq("school_id", schoolId)
          .order("name", { ascending: true }),

        supabase
          .from("academic_years")
          .select("id, name, start_date, end_date, is_current")
          .eq("school_id", schoolId)
          .order("start_date", { ascending: false }),

        // Fee structures provide the expected charge before a bill exists.
        // Once a current-year bill exists, the bill is the canonical current
        // charge because it also contains student-specific optional fees and
        // any applied previous-year carry-forward.
        supabase
          .from("fee_structures")
          .select("id, academic_year_id, class_id, active")
          .eq("school_id", schoolId),

        pagedRead((from, to) =>
          supabase
            .from("fee_structure_items")
            .select("fee_structure_id, amount, frequency, mandatory")
            .eq("school_id", schoolId)
            .order("id", { ascending: true })
            .range(from, to),
        ),

        pagedRead((from, to) =>
          supabase
            .from("fee_bills")
            .select("id, student_id, academic_year_id, bill_date, total_amount, paid_amount, balance_amount, status")
            .eq("school_id", schoolId)
            .order("id", { ascending: true })
            .range(from, to),
        ),
        pagedRead((from, to) =>
          supabase
            .from("fee_bill_items")
            .select("id, bill_id, fee_structure_id, description, net_amount, amount, discount")
            .eq("school_id", schoolId)
            .order("id", { ascending: true })
            .range(from, to),
        ),
        pagedRead((from, to) =>
          supabase
            .from("fee_concessions")
            .select("student_id, bill_id, amount")
            .eq("school_id", schoolId)
            .order("id", { ascending: true })
            .range(from, to),
        ),
        pagedRead((from, to) =>
          supabase
            .from("fee_payments")
            .select("bill_id, student_id, payment_date, amount")
            .eq("school_id", schoolId)
            .order("id", { ascending: true })
            .range(from, to),
        ),
      ]);

      if (studentsResult.error) {
        throw studentsResult.error;
      }

      if (classesResult.error) {
        throw classesResult.error;
      }

      if (sectionsResult.error) {
        throw sectionsResult.error;
      }

      if (yearsResult.error) {
        throw yearsResult.error;
      }

      if (feeStructuresResult.error) {
        throw feeStructuresResult.error;
      }

      if (feeStructureItemsResult.error) {
        throw feeStructureItemsResult.error;
      }

      if (feeBillsResult.error) {
        throw feeBillsResult.error;
      }

      if (feeBillItemsResult.error) {
        throw feeBillItemsResult.error;
      }

      if (feeConcessionsResult.error) {
        throw feeConcessionsResult.error;
      }
      if (feePaymentsResult.error) throw feePaymentsResult.error;

      const loadedStudents = (studentsResult.data || []) as Student[];
      const loadedClasses = (classesResult.data || []) as SchoolClass[];
      const loadedSections = (sectionsResult.data || []) as Section[];
      const loadedYears = (yearsResult.data || []) as AcademicYear[];
      const currentYear = loadedYears.find((year) => year.is_current) || null;

      // Fee Management is the source of truth for the current charge.
      // Only mandatory items are included automatically. Optional items are
      // student-specific and remain represented by an existing current-year
      // bill when one has been assigned.
      const structures = (feeStructuresResult.data || []) as FeeStructure[];

      const bills = (feeBillsResult.data || []) as Array<{
        id: string;
        student_id: string;
        academic_year_id: string | null;
        bill_date: string | null;
        total_amount: number;
        paid_amount: number;
        balance_amount: number;
        status: string | null;
      }>;

      setStudents(loadedStudents);
      setClasses(loadedClasses);
      setSections(loadedSections);
      setAcademicYears(loadedYears);
      setFeeStructures(structures);
      setFeeStructureItems(
        (feeStructureItemsResult.data || []).map((item) => ({
          ...item,
          amount: Number(item.amount || 0),
          mandatory: Boolean(item.mandatory),
        })) as FeeStructureItem[],
      );

      // Keep the raw rows; totals are computed per selected academic year.
      // Bills saved without an academic year belong to the year whose dates
      // contain the bill date.
      const yearForBill = (bill: {
        academic_year_id: string | null;
        bill_date?: string | null;
      }) => {
        // The academic year on the bill is authoritative. Fee structures can
        // be reused or linked to carried-forward items from a different year.
        return (
          bill.academic_year_id ||
          loadedYears.find(
            (year) =>
              bill.bill_date &&
              String(bill.bill_date) >= year.start_date &&
              String(bill.bill_date) <= year.end_date,
          )?.id ||
          null
        );
      };
      const normalizedBills = bills.map((bill) => {
        return {
          ...bill,
          academic_year_id: yearForBill(bill),
        };
      });
      setYearBills(normalizedBills);
      setYearPayments(
        (feePaymentsResult.data || []) as Array<{
          bill_id: string | null;
          student_id: string | null;
          payment_date: string | null;
          amount: number | null;
        }>,
      );

      // Class of each student in a past year, taken from the fee structure the
      // bill was built from (works for students promoted before history existed).
      const structureClass = new Map<string, string>();
      for (const structure of structures) {
        if (structure.class_id) structureClass.set(structure.id, structure.class_id);
      }
      const billStructureClass = new Map<string, string>();
      for (const item of (feeBillItemsResult.data || []) as Array<{ bill_id: string; fee_structure_id: string | null }>) {
        const classOfStructure = item.fee_structure_id ? structureClass.get(item.fee_structure_id) : undefined;
        if (classOfStructure && !billStructureClass.has(item.bill_id)) {
          billStructureClass.set(item.bill_id, classOfStructure);
        }
      }
      const derived = new Map<string, string>();
      for (const bill of normalizedBills) {
        const classOfBill = billStructureClass.get(bill.id);
        if (classOfBill && bill.academic_year_id) {
          derived.set(`${bill.student_id}|${bill.academic_year_id}`, classOfBill);
        }
      }
      setBillClassByYear(derived);
      setYearConcessions(
        (feeConcessionsResult.data || []) as Array<{
          student_id: string;
          bill_id: string | null;
          amount: number;
        }>,
      );

      // Every carry-forward (any status) so "Old Fee" stays visible after it
      // has been applied to the new-year bill.
      const allCarryResult = await pagedRead((from, to) =>
        supabase
          .from("fee_carry_forwards")
          .select("student_id, to_academic_year_id, source_bill_id, source_academic_year_id, target_bill_id, amount, paid_amount, status")
          .eq("school_id", schoolId)
          .order("id", { ascending: true })
          .range(from, to),
      );
      if (allCarryResult.error) throw allCarryResult.error;
      setYearCarryForwards(
        (allCarryResult.data || []) as Array<{
          student_id: string;
          to_academic_year_id: string;
          source_bill_id: string | null;
          source_academic_year_id: string | null;
          target_bill_id?: string | null;
          amount: number;
          paid_amount: number;
          status: string | null;
        }>,
      );
      setYearCarryForwardItems(
        (feeBillItemsResult.data || []) as Array<{
          id: string;
          bill_id: string;
          description: string | null;
          net_amount: number | null;
          amount: number | null;
          discount: number | null;
        }>,
      );
      const allocationsResult = await pagedRead((from, to) =>
        supabase
          .from("fee_payment_allocations")
          .select("fee_bill_item_id, amount")
          .eq("school_id", schoolId)
          .order("id", { ascending: true })
          .range(from, to),
      );
      if (allocationsResult.error) throw allocationsResult.error;
      setYearPaymentAllocations(
        (allocationsResult.data || []) as Array<{
          fee_bill_item_id: string | null;
          amount: number | null;
        }>,
      );

      // Class history per year.
      const enrollmentResult = await pagedRead((from, to) =>
        supabase
          .from("student_enrollments")
          .select("student_id, academic_year_id, class_id, section_id")
          .eq("school_id", schoolId)
          .order("student_id", { ascending: true })
          .range(from, to),
      );
      if (enrollmentResult.error) throw enrollmentResult.error;
      const enrollmentMap = new Map<
        string,
        { class_id: string | null; section_id: string | null }
      >();
      for (const row of enrollmentResult.data || []) {
        enrollmentMap.set(`${row.student_id}|${row.academic_year_id}`, {
          class_id: row.class_id,
          section_id: row.section_id,
        });
      }
      setEnrollmentByYear(enrollmentMap);

      setFeeYearId((current) => current || currentYear?.id || loadedYears[0]?.id || "");

      setSelectedStudentIds([]);
    } catch (loadError) {
      console.error("STUDENTS ERROR:", loadError);
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Unable to load students.",
      );
    } finally {
      loadingStudents.current = false;
      setLoading(false);
    }
  }

  const classMap = useMemo(() => {
    return new Map(classes.map((item) => [item.id, item]));
  }, [classes]);

  const sectionMap = useMemo(() => {
    return new Map(sections.map((item) => [item.id, item]));
  }, [sections]);

  const filteredSections = useMemo(() => {
    if (classId === "all") {
      return sections;
    }

    return sections.filter((section) => section.class_id === classId);
  }, [sections, classId]);

  useEffect(() => {
    if (
      sectionId !== "all" &&
      !filteredSections.some((section) => section.id === sectionId)
    ) {
      setSectionId("all");
    }
  }, [filteredSections, sectionId]);

  const carryForwardsForYear = useMemo(() => {
    const sourceBillById = new Map(yearBills.map((bill) => [bill.id, bill]));
    return yearCarryForwards.filter((carry) => {
      if (carry.to_academic_year_id !== feeYearId) return false;
      const sourceYearId =
        (carry.source_bill_id
          ? sourceBillById.get(carry.source_bill_id)?.academic_year_id
          : null) || carry.source_academic_year_id;
      return isCarryForwardFromEarlierAcademicYear(
        sourceYearId,
        feeYearId,
        academicYears,
      );
    });
  }, [yearBills, yearCarryForwards, feeYearId, academicYears]);

  const oldFeeByStudent = useMemo(() => {
    const carryForwardsByStudent = new Map<
      string,
      typeof yearCarryForwards
    >();
    for (const carry of carryForwardsForYear) {
      const studentCarryForwards =
        carryForwardsByStudent.get(carry.student_id) || [];
      studentCarryForwards.push(carry);
      carryForwardsByStudent.set(carry.student_id, studentCarryForwards);
    }

    const amounts = new Map<string, number>();
    for (const [studentId, carryForwards] of carryForwardsByStudent) {
      amounts.set(
        studentId,
        calculateCarriedForwardAmount(
          carryForwards,
          yearBills,
          yearPayments,
          yearCarryForwardItems,
          yearPaymentAllocations,
        ),
      );
    }
    return amounts;
  }, [
    carryForwardsForYear,
    yearBills,
    yearPayments,
    yearCarryForwardItems,
    yearPaymentAllocations,
  ]);

  // Class/section of a student in the selected academic year.
  const classForYear = useCallback(
    (student: Student) => {
      if (!feeYearId) return null;
      return resolveStudentYearPlacement({
        student,
        academicYearId: feeYearId,
        enrollment: enrollmentByYear.get(`${student.id}|${feeYearId}`),
        billClassId: billClassByYear.get(`${student.id}|${feeYearId}`),
      });
    },
    [enrollmentByYear, billClassByYear, feeYearId],
  );

  const yearStudents = useMemo(
    () => students.filter((student) => classForYear(student)),
    [students, classForYear],
  );

  const filteredStudents = useMemo(() => {
    const query = search.trim().toLowerCase();

    return yearStudents.filter((student) => {
      const fullName = [
        student.first_name,
        student.middle_name,
        student.last_name,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      const matchesSearch =
        !query ||
        fullName.includes(query) ||
        student.admission_no.toLowerCase().includes(query) ||
        (student.roll_no || "").toLowerCase().includes(query);

      const matchesStatus =
        status === "all" || student.status === status;

      const yearClass = classForYear(student);

      if (!yearClass) return false;

      const matchesClass =
        classId === "all" || yearClass.class_id === classId;

      const matchesSection =
        sectionId === "all" || yearClass.section_id === sectionId;

      const matchesCarryForward =
        carryForwardFilter === "all" ||
        (oldFeeByStudent.get(student.id) || 0) > 0;

      return (
        matchesSearch &&
        matchesStatus &&
        matchesClass &&
        matchesSection &&
        matchesCarryForward
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    yearStudents,
    search,
    status,
    classId,
    sectionId,
    feeYearId,
    enrollmentByYear,
    billClassByYear,
    carryForwardFilter,
    oldFeeByStudent,
    classForYear,
  ]);

  const feeTotals = useMemo(() => {
    const studentIds = new Set(filteredStudents.map((student) => student.id));
    const activeStudentIds = new Set(
      filteredStudents
        .filter((student) => student.status === "active")
        .map((student) => student.id),
    );
    const billsOfYear = yearBills.filter(
      (bill) =>
        bill.academic_year_id === feeYearId &&
        studentIds.has(bill.student_id),
    );
    const summary = summarizeStudentFees(
      billsOfYear,
      yearPayments,
      activeStudentIds,
    );
    const selectedYear = academicYears.find((year) => year.id === feeYearId);
    const billByStudent = new Map(
      billsOfYear.map((bill) => [bill.student_id, bill]),
    );
    const currentYearStructures = feeStructures.filter(
      (structure) => structure.active && structure.academic_year_id === feeYearId,
    );
    const expectedFeesWithoutBills = selectedYear
      ? filteredStudents.reduce((total, student) => {
          if (billByStudent.has(student.id)) return total;
          const studentClass = classForYear(student)?.class_id;
          if (!studentClass) return total;
          const structure =
            currentYearStructures.find((item) => item.class_id === studentClass) ||
            currentYearStructures.find((item) => item.class_id === null);
          if (!structure) return total;

          return (
            total +
            feeStructureItems
              .filter(
                (item) =>
                  item.fee_structure_id === structure.id && item.mandatory,
              )
              .reduce(
                (feeTotal, item) =>
                  feeTotal + annualAmount(item.amount, item.frequency),
                0,
              )
          );
        }, 0)
      : 0;

    let concession = 0;
    for (const item of yearConcessions) {
      if (item.bill_id && summary.billIds.has(item.bill_id)) {
        concession += Math.max(Number(item.amount || 0), 0);
      }
    }

    const oldFee = calculateCarriedForwardAmount(
      carryForwardsForYear.filter((item) => studentIds.has(item.student_id)),
      yearBills,
      yearPayments,
      yearCarryForwardItems,
      yearPaymentAllocations,
    );
    const unappliedOldFee = calculateCarriedForwardAmount(
      carryForwardsForYear.filter(
        (item) =>
          studentIds.has(item.student_id) &&
          String(item.status || "").toLowerCase() === "pending" &&
          !item.target_bill_id,
      ),
      yearBills,
      yearPayments,
      yearCarryForwardItems,
      yearPaymentAllocations,
    );

    const collected = selectedYear
      ? sumStudentPaymentsForYear(yearPayments, studentIds, selectedYear)
      : summary.collected;
    const totals = summarizeAcademicYearFeeTotals({
      assigned: summary.assigned,
      expectedFeesWithoutBills,
      concession,
      collected,
      pending: summary.pending,
      oldFee,
      unappliedOldFee,
    });

    return {
      ...totals,
      outstandingByBillId: summary.outstandingByBillId,
    };
  }, [
    yearBills,
    yearPayments,
    yearConcessions,
    carryForwardsForYear,
    yearCarryForwardItems,
    yearPaymentAllocations,
    feeYearId,
    filteredStudents,
    academicYears,
    feeStructures,
    feeStructureItems,
    classForYear,
  ]);

  const activeCount = yearStudents.filter(
    (student) => student.status === "active",
  ).length;

  const inactiveCount = yearStudents.filter(
    (student) => student.status === "inactive",
  ).length;

  const promotionSourceYear = useMemo(
    () => academicYears.find((year) => year.id === feeYearId) || null,
    [academicYears, feeYearId],
  );

  const targetAcademicYearOptions = useMemo(() => {
    if (!promotionSourceYear) return [];
    return academicYears.filter(
      (year) =>
        year.id !== promotionSourceYear.id &&
        year.start_date > promotionSourceYear.start_date,
    );
  }, [academicYears, promotionSourceYear]);

  const promotionSections = useMemo(() => {
    if (!promotionForm.targetClassId) {
      return [];
    }

    return sections.filter(
      (section) => section.class_id === promotionForm.targetClassId,
    );
  }, [sections, promotionForm.targetClassId]);

  const selectedStudents = useMemo(() => {
    const selected = new Set(promotionStudentIds);
    return students.filter((student) => selected.has(student.id));
  }, [students, promotionStudentIds]);

  const selectedFilteredCount = filteredStudents.filter((student) =>
    selectedStudentIds.includes(student.id),
  ).length;

  const allFilteredSelected =
    filteredStudents.length > 0 &&
    selectedFilteredCount === filteredStudents.length;

  function toggleStudentSelection(studentId: string) {
    setSelectedStudentIds((current) =>
      current.includes(studentId)
        ? current.filter((id) => id !== studentId)
        : [...current, studentId],
    );
  }

  function toggleSelectAllFiltered() {
    if (allFilteredSelected) {
      const filteredIds = new Set(filteredStudents.map((student) => student.id));
      setSelectedStudentIds((current) =>
        current.filter((id) => !filteredIds.has(id)),
      );
      return;
    }

    setSelectedStudentIds((current) => {
      const merged = new Set(current);
      for (const student of filteredStudents) {
        merged.add(student.id);
      }
      return Array.from(merged);
    });
  }

  function clearSelection() {
    setSelectedStudentIds([]);
  }

  function openPromotion(studentIds: string[]) {
    if (!canPromoteStudents || !promotionSourceYear) return;

    if (studentIds.length === 0) {
      return;
    }

    setPromotionError("");
    setPromotionStudentIds(studentIds);

    const defaultTargetYear =
      targetAcademicYearOptions[0]?.id || "";

    setPromotionForm({
      targetAcademicYearId: defaultTargetYear,
      targetClassId: "",
      targetSectionId: "",
    });

    setPromotionOpen(true);
  }

  function closePromotion() {
    setPromotionOpen(false);
    setPromotionStudentIds([]);
    setPromotionError("");
  }

  async function promoteStudents() {
    if (!canPromoteStudents) {
      setPromotionError("Only a school administrator can promote students.");
      return;
    }

    if (promotionStudentIds.length === 0) {
      return;
    }

    if (!promotionSourceYear) {
      setPromotionError(
        "Select the academic year the students are currently enrolled in.",
      );
      return;
    }

    if (!promotionForm.targetAcademicYearId) {
      setPromotionError("Please select the target academic year.");
      return;
    }

    if (promotionForm.targetAcademicYearId === promotionSourceYear.id) {
      setPromotionError(
        "Target academic year must be different from the source academic year.",
      );
      return;
    }

    if (!promotionForm.targetClassId) {
      setPromotionError("Please select the target class.");
      return;
    }

    if (!promotionForm.targetSectionId) {
      setPromotionError("Please select the target section.");
      return;
    }

    const invalidStudents = selectedStudents.filter(
      (student) =>
        student.status !== "active" ||
        student.academic_year_id !== promotionSourceYear.id,
    );

    if (invalidStudents.length > 0) {
      setPromotionError(
        `${invalidStudents.length} selected student(s) are not active students in the selected source academic year.`,
      );
      return;
    }

    try {
      setPromoting(true);
      setPromotionError("");

      const supabase = createClient();

      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        window.location.assign("/login");
        return;
      }

      const { data: membership, error: membershipError } = await supabase
        .from("school_users")
        .select("school_id, is_active")
        .eq("user_id", user.id)
        .eq("is_active", true)
        .limit(1)
        .maybeSingle();

      if (membershipError) {
        throw membershipError;
      }

      if (!membership) {
        throw new Error("Your account is not assigned to a school.");
      }

      const { error: promotionErrorResult } = await supabase.rpc(
        "promote_students",
        {
          p_school_id: membership.school_id,
          p_from_academic_year_id: promotionSourceYear.id,
          p_to_academic_year_id: promotionForm.targetAcademicYearId,
          p_to_class_id: promotionForm.targetClassId,
          p_to_section_id: promotionForm.targetSectionId,
          p_student_ids: promotionStudentIds,
        },
      );

      if (promotionErrorResult) {
        throw promotionErrorResult;
      }

      closePromotion();
      clearSelection();
      setFeeYearId(promotionForm.targetAcademicYearId);
      await loadStudents();
    } catch (promotionErrorResult) {
      console.error("PROMOTION ERROR:", promotionErrorResult);
      setPromotionError(
        promotionErrorResult instanceof Error
          ? promotionErrorResult.message
          : "Unable to promote selected students.",
      );
    } finally {
      setPromoting(false);
    }
  }

  async function deleteStudent(student: Student) {
    if (!isPrincipal) {
      alert("Only the Principal can delete students.");
      return;
    }

    const confirmed = window.confirm(
      `Delete ${getStudentName(student)}? This action cannot be undone.`,
    );

    if (!confirmed) {
      return;
    }

    try {
      const supabase = createClient();

      const { error: deleteError } = await supabase.rpc("delete_student_and_owned_records", {
        p_student_id: student.id,
        p_school_id: student.school_id,
      });

      if (deleteError) {
        throw deleteError;
      }

      setStudents((current) =>
        current.filter((item) => item.id !== student.id),
      );

      setSelectedStudentIds((current) =>
        current.filter((id) => id !== student.id),
      );
    } catch (deleteError) {
      const details = deleteError && typeof deleteError === "object"
        ? deleteError as { message?: string; details?: string; hint?: string; code?: string }
        : null;
      console.error("DELETE STUDENT ERROR:", {
        message: details?.message || (deleteError instanceof Error ? deleteError.message : String(deleteError)),
        details: details?.details,
        hint: details?.hint,
        code: details?.code,
        error: deleteError,
      });

      alert(
        [details?.message || (deleteError instanceof Error ? deleteError.message : "Unable to delete student."), details?.details, details?.hint]
          .filter(Boolean)
          .join("\n"),
      );
    }
  }

  function clearFilters() {
    setSearch("");
    setStatus("all");
    setClassId("all");
    setSectionId("all");
    setCarryForwardFilter("all");
  }

  const isPrincipal = role === "owner";
  const canPromoteStudents = [
    "owner",
    "admin",
    "principal",
    "school_admin",
  ].includes(role);
  const canEditStudentPlacement = [
    "owner",
    "admin",
    "principal",
    "school_admin",
  ].includes(role);

  return (
    <div className="p-4 md:p-6">
      <div className="mx-auto max-w-7xl">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-sm text-slate-500">School Management</p>

            <h1 className="mt-1 text-3xl font-bold text-slate-900">
              Students
            </h1>

            <p className="mt-1 text-sm text-slate-500">
              {canEditStudentPlacement
                ? "Manage student details, class/year placement and fee records."
                : "Find students, review fee balances and collect fees."}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Link
              href={`/dashboard/students/fee-structure?classId=${encodeURIComponent(classId)}&sectionId=${encodeURIComponent(sectionId)}&yearId=${encodeURIComponent(feeYearId)}`}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-5 py-3 text-sm font-semibold text-blue-700 shadow-sm transition hover:bg-blue-100"
            >
              <IndianRupee size={17} />
              Fee Structure
            </Link>

            {canPromoteStudents && selectedStudentIds.length > 0 && (
              <button
                type="button"
                onClick={() => openPromotion(selectedStudentIds)}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700"
              >
                <ArrowRight size={17} />
                Promote {selectedStudentIds.length} Student
                {selectedStudentIds.length === 1 ? "" : "s"}
              </button>
            )}

            {isPrincipal && (
              <>
                <Link
                  href="/dashboard/students/import"
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-5 py-3 text-sm font-semibold text-emerald-700 shadow-sm transition hover:bg-emerald-100"
                >
                  <FileSpreadsheet size={17} />
                  Import from Excel
                </Link>

                <Link
                  href="/dashboard/students/new"
                  className="inline-flex items-center justify-center rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700"
                >
                  + Add Student
                </Link>
              </>
            )}
          </div>

        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          <Stat title="Total Students" value={yearStudents.length} />
          <Stat title="Active" value={activeCount} />
          <Stat title="Inactive" value={inactiveCount} />
        </div>

        {/* FEE SUMMARY (selected academic year, all classes) */}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <label
            htmlFor="fee-year"
            className="text-sm font-semibold text-slate-700"
          >
            Academic Year
          </label>

          <select
            id="fee-year"
            value={feeYearId}
            onChange={(event) => {
              setFeeYearId(event.target.value);
              setSelectedStudentIds([]);
            }}
            className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
          >
            {academicYears.map((year) => (
              <option key={year.id} value={year.id}>
                {year.name}
                {year.is_current ? " (Current)" : ""}
              </option>
            ))}
          </select>

          <p className="text-xs text-slate-500">
            Fee boxes and each student&apos;s class follow this year.
          </p>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <FeeStat
            title="Overall Fee Assigned"
            value={formatINR(feeTotals.overall)}
            subtitle="This year's fee for shown students"
            icon={<IndianRupee size={20} />}
            iconClassName="bg-blue-50 text-blue-600"
          />

          <FeeStat
            title="Old Fee"
            value={formatINR(feeTotals.oldFee)}
            subtitle="Carried forward for shown students"
            icon={<Clock3 size={20} />}
            iconClassName="bg-rose-50 text-rose-600"
          />

          <FeeStat
            title="Fee Collection"
            value={formatINR(feeTotals.collected)}
            subtitle="Collected from shown students"
            icon={<Check size={20} />}
            iconClassName="bg-green-50 text-green-600"
          />

          <FeeStat
            title="Pending Collection"
            value={formatINR(feeTotals.pending)}
            subtitle="Pending from shown students"
            icon={<Clock3 size={20} />}
            iconClassName="bg-amber-50 text-amber-600"
          />

          <FeeStat
            title="Concession Given"
            value={formatINR(feeTotals.concession)}
            subtitle="Concession for shown students"
            icon={<BadgePercent size={20} />}
            iconClassName="bg-purple-50 text-purple-600"
          />
        </div>

        <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search name, admission no. or roll no."
              className="w-full rounded-xl border border-slate-300 px-4 py-3 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
            />

            <select
              value={classId}
              onChange={(event) => {
                setClassId(event.target.value);
                setSectionId("all");
              }}
              className="rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
            >
              <option value="all">All Classes</option>

              {classes.map((schoolClass) => (
                <option key={schoolClass.id} value={schoolClass.id}>
                  {schoolClass.name}
                </option>
              ))}
            </select>

            <select
              value={sectionId}
              onChange={(event) => setSectionId(event.target.value)}
              disabled={classId === "all" && sections.length === 0}
              className="rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100 disabled:bg-slate-100"
            >
              <option value="all">
                {classId === "all"
                  ? "All Sections"
                  : "All Sections in Selected Class"}
              </option>

              {filteredSections.map((section) => (
                <option key={section.id} value={section.id}>
                  {section.name}
                </option>
              ))}
            </select>

            <select
              value={status}
              onChange={(event) => setStatus(event.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="transferred">Transferred</option>
              <option value="completed">Completed</option>
              <option value="alumni">Alumni</option>
            </select>

            <select
              value={carryForwardFilter}
              onChange={(event) => setCarryForwardFilter(event.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
            >
              <option value="all">All Students</option>
              <option value="outstanding">Has Outstanding Old Fee</option>
            </select>
          </div>

          {(search ||
            status !== "all" ||
            classId !== "all" ||
            sectionId !== "all" ||
            carryForwardFilter !== "all") && (
            <div className="mt-3 flex items-center justify-between gap-3">
              <p className="text-xs text-slate-500">
                Showing {filteredStudents.length} of {yearStudents.length} students
              </p>

              <button
                type="button"
                onClick={clearFilters}
                className="rounded-lg px-3 py-2 text-xs font-semibold text-blue-600 hover:bg-blue-50"
              >
                Clear Filters
              </button>
            </div>
          )}
        </div>

        {selectedStudentIds.length > 0 && (
          <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-bold text-emerald-900">
                {selectedStudentIds.length} student
                {selectedStudentIds.length === 1 ? "" : "s"} selected
              </p>
              <p className="mt-1 text-xs text-emerald-700">
                Select Promote to move them to the next academic year, class and
                section.
              </p>
            </div>

            <button
              type="button"
              onClick={clearSelection}
              className="inline-flex items-center justify-center rounded-xl border border-emerald-300 bg-white px-4 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
            >
              Clear Selection
            </button>
          </div>
        )}

        {error && (
          <div className="mt-6 rounded-2xl border border-red-200 bg-red-50 p-5">
            <p className="font-semibold text-red-800">Unable to load students</p>

            <p className="mt-1 text-sm text-red-700">{error}</p>

            <button
              type="button"
              onClick={() => void loadStudents()}
              className="mt-4 rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white"
            >
              Try Again
            </button>
          </div>
        )}

        <div className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          {loading ? (
            <div className="p-10 text-center">
              <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-blue-600" />

              <p className="mt-3 text-sm text-slate-500">
                Loading students...
              </p>
            </div>
          ) : filteredStudents.length === 0 ? (
            <div className="p-10 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-2xl">
                👨‍🎓
              </div>

              <h2 className="mt-4 text-lg font-bold text-slate-900">
                No students found
              </h2>

              <p className="mt-1 text-sm text-slate-500">
                {students.length === 0
                  ? isPrincipal
                    ? "Add your first student to get started."
                    : "Ask the Principal to add the first student."
                  : yearStudents.length === 0
                    ? "No students are assigned to this academic year yet. Select the previous year to promote students into this year."
                    : "Try changing your search or filters."}
              </p>

              {students.length === 0 && isPrincipal ? (
                <Link
                  href="/dashboard/students/new"
                  className="mt-5 inline-block rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white"
                >
                  + Add Student
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="mt-5 rounded-xl border border-slate-300 px-5 py-3 text-sm font-semibold text-slate-700"
                >
                  Clear Filters
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full">
                <thead className="border-b border-slate-200 bg-slate-50">
                  <tr>
                    {canPromoteStudents && (
                      <th className="w-12 px-4 py-4 text-center">
                        <button
                          type="button"
                          onClick={toggleSelectAllFiltered}
                          title={
                            allFilteredSelected
                              ? "Clear visible selection"
                              : "Select all visible students"
                          }
                          className="inline-flex items-center justify-center rounded-lg p-1 text-slate-500 hover:bg-slate-200 hover:text-blue-600"
                        >
                          {allFilteredSelected ? (
                            <CheckSquare size={19} />
                          ) : (
                            <Square size={19} />
                          )}
                        </button>
                      </th>
                    )}

                    <th className="px-5 py-4 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Student
                    </th>

                    <th className="px-5 py-4 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Guardian Mobile
                    </th>

                    <th className="px-5 py-4 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Admission No.
                    </th>

                    <th className="px-5 py-4 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Roll No.
                    </th>

                    <th className="px-5 py-4 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Class
                    </th>

                    <th className="px-5 py-4 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Section
                    </th>

                    <th className="px-5 py-4 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Gender
                    </th>

                    <th className="px-5 py-4 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Status
                    </th>

                    <th className="px-5 py-4 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Outstanding Fee
                    </th>

                    {canEditStudentPlacement && (
                      <th className="px-5 py-4 text-right text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Actions
                      </th>
                    )}
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100">
                  {filteredStudents.map((student) => {
                    const yearClass = classForYear(student);

                    const schoolClass = yearClass?.class_id
                      ? classMap.get(yearClass.class_id)
                      : null;

                    const section = yearClass?.section_id
                      ? sectionMap.get(yearClass.section_id)
                      : null;

                    const outstanding = student.status === "active"
                      ? yearBills
                      .filter(
                        (bill) =>
                          bill.student_id === student.id &&
                          bill.academic_year_id === feeYearId,
                      )
                      .reduce(
                        (sum, bill) =>
                          sum +
                          (feeTotals.outstandingByBillId.get(bill.id) || 0),
                        0,
                      )
                      : 0;
                    const selected = selectedStudentIds.includes(student.id);

                    return (
                      <tr
                        key={student.id}
                        className={
                          selected
                            ? "bg-emerald-50/50 transition hover:bg-emerald-50"
                            : "transition hover:bg-slate-50"
                        }
                      >
                        {canPromoteStudents && (
                          <td className="px-4 py-4 text-center">
                            <button
                              type="button"
                              onClick={() => toggleStudentSelection(student.id)}
                              title={selected ? "Unselect student" : "Select student"}
                              className="inline-flex items-center justify-center rounded-lg p-1 text-slate-500 hover:bg-slate-200 hover:text-blue-600"
                            >
                              {selected ? (
                                <CheckSquare
                                  size={19}
                                  className="text-emerald-600"
                                />
                              ) : (
                                <Square size={19} />
                              )}
                            </button>
                          </td>
                        )}

                        <td className="px-5 py-4">
                          <div className="flex items-center gap-3">
                            {student.photo_url ? (
                              <img
                                src={student.photo_url}
                                alt=""
                                className="h-10 w-10 rounded-xl object-cover"
                              />
                            ) : (
                              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 font-bold text-blue-600">
                                {student.first_name.charAt(0).toUpperCase()}
                              </div>
                            )}

                            <div>
                              {canEditStudentPlacement ? (
                                <Link
                                  href={`/dashboard/students/${student.id}`}
                                  className="font-semibold text-slate-900 hover:text-blue-700"
                                >
                                  {getStudentName(student)}
                                </Link>
                              ) : (
                                <p className="font-semibold text-slate-900">
                                  {getStudentName(student)}
                                </p>
                              )}

                              <p className="text-xs text-slate-500">
                                {student.city || "No city"}
                              </p>
                            </div>
                          </div>
                        </td>

                        <td className="px-5 py-4 text-sm text-slate-600">
                          {student.parent_phone || "—"}
                        </td>

                        <td className="px-5 py-4 text-sm font-medium text-slate-700">
                          {student.admission_no}
                        </td>

                        <td className="px-5 py-4 text-sm text-slate-600">
                          {student.roll_no || "—"}
                        </td>

                        <td className="px-5 py-4 text-sm text-slate-600">
                          {schoolClass?.name || "—"}
                        </td>

                        <td className="px-5 py-4 text-sm text-slate-600">
                          {section?.name || "—"}
                        </td>

                        <td className="px-5 py-4 text-sm capitalize text-slate-600">
                          {student.gender || "—"}
                        </td>

                        <td className="px-5 py-4">
                          <StatusBadge status={student.status} />
                        </td>

                        <td className="px-5 py-4">
                          {outstanding > 0 && isPrincipal ? (
                            <Link
                              href={`/dashboard/students/${student.id}/fees`}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-red-50 px-3 py-1.5 text-sm font-bold text-red-700 hover:bg-red-100"
                              title="Open student fee ledger"
                            >
                              <IndianRupee size={14} />
                              {formatINR(outstanding)}
                            </Link>
                          ) : outstanding > 0 ? (
                            <span className="inline-flex items-center gap-1.5 rounded-lg bg-red-50 px-3 py-1.5 text-sm font-bold text-red-700">
                              <IndianRupee size={14} />
                              {formatINR(outstanding)}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 rounded-lg bg-green-50 px-3 py-1.5 text-sm font-bold text-green-700">
                              <Check size={14} />
                              Paid
                            </span>
                          )}
                        </td>

                        {canEditStudentPlacement && (
                          <td className="px-5 py-4">
                            <div className="flex justify-end gap-2">
                            {canPromoteStudents && (
                              <button
                                type="button"
                                onClick={() => openPromotion([student.id])}
                                disabled={
                                  student.status !== "active" ||
                                  !promotionSourceYear ||
                                  student.academic_year_id !== promotionSourceYear.id
                                }
                                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-40"
                                title={
                                  student.status !== "active"
                                    ? "Only active students can be promoted"
                                    : student.academic_year_id !==
                                        promotionSourceYear?.id
                                      ? "Student is not in the selected academic year"
                                      : "Promote student"
                                }
                              >
                                <ArrowRight size={14} />
                                Promote
                              </button>
                            )}

                            <Link
                              href={`/dashboard/students/${student.id}`}
                              className="rounded-lg border border-blue-200 px-3 py-2 text-xs font-semibold text-blue-600 hover:bg-blue-50"
                            >
                              Edit
                            </Link>

                            {isPrincipal && (
                              <>
                                <Link
                                  href={`/dashboard/students/${student.id}`}
                                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                                >
                                  View
                                </Link>

                                <button
                                  type="button"
                                  onClick={() => void deleteStudent(student)}
                                  className="rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50"
                                >
                                  Delete
                                </button>
                              </>
                            )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {promotionOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
            <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-3xl bg-white shadow-2xl">
              <div className="flex items-start justify-between gap-4 border-b border-slate-200 p-6">
                <div>
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                      <GraduationCap size={22} />
                    </div>

                    <div>
                      <h2 className="text-xl font-bold text-slate-900">
                        Promote Students
                      </h2>

                      <p className="mt-1 text-sm text-slate-500">
                        {promotionStudentIds.length} student
                        {promotionStudentIds.length === 1 ? "" : "s"} selected
                      </p>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={closePromotion}
                  disabled={promoting}
                  className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="space-y-5 p-6">
                <div className="rounded-2xl bg-slate-50 p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                    Source Academic Year
                  </p>

                  <p className="mt-1 font-bold text-slate-900">
                    {promotionSourceYear?.name || "Select an academic year"}
                  </p>

                  <p className="mt-1 text-xs text-slate-500">
                    Previous-year class history stays preserved, and any unpaid
                    fee balance is carried forward automatically to the target
                    year. The new class fee structure is assigned from Student Fees.
                  </p>
                </div>

                <div>
                  <label className="text-sm font-semibold text-slate-700">
                    Target Academic Year
                  </label>

                  <select
                    value={promotionForm.targetAcademicYearId}
                    onChange={(event) =>
                      setPromotionForm((current) => ({
                        ...current,
                        targetAcademicYearId: event.target.value,
                      }))
                    }
                    disabled={promoting}
                    className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100"
                  >
                    <option value="">Select academic year</option>

                    {targetAcademicYearOptions.map((year) => (
                      <option key={year.id} value={year.id}>
                        {year.name}
                        {year.is_current ? " (Current)" : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="text-sm font-semibold text-slate-700">
                      Target Class
                    </label>

                    <select
                      value={promotionForm.targetClassId}
                      onChange={(event) =>
                        setPromotionForm((current) => ({
                          ...current,
                          targetClassId: event.target.value,
                          targetSectionId: "",
                        }))
                      }
                      disabled={promoting}
                      className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100"
                    >
                      <option value="">Select class</option>

                      {classes.map((schoolClass) => (
                        <option key={schoolClass.id} value={schoolClass.id}>
                          {schoolClass.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-sm font-semibold text-slate-700">
                      Target Section
                    </label>

                    <select
                      value={promotionForm.targetSectionId}
                      onChange={(event) =>
                        setPromotionForm((current) => ({
                          ...current,
                          targetSectionId: event.target.value,
                        }))
                      }
                      disabled={
                        promoting || !promotionForm.targetClassId
                      }
                      className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
                    >
                      <option value="">Select section</option>

                      {promotionSections.map((section) => (
                        <option key={section.id} value={section.id}>
                          {section.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-200">
                  <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Users size={17} className="text-slate-400" />
                      <p className="text-sm font-bold text-slate-800">
                        Students to promote
                      </p>
                    </div>

                    <span className="text-xs font-semibold text-slate-400">
                      {selectedStudents.length}
                    </span>
                  </div>

                  <div className="max-h-52 divide-y divide-slate-100 overflow-y-auto">
                    {selectedStudents.map((student) => (
                      <div
                        key={student.id}
                        className="flex items-center justify-between gap-3 px-4 py-3"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-slate-800">
                            {getStudentName(student)}
                          </p>
                          <p className="text-xs text-slate-500">
                            {student.admission_no} ·{" "}
                            {student.class_id
                              ? classMap.get(student.class_id)?.name || "—"
                              : "—"}{" "}
                            ·{" "}
                            {student.section_id
                              ? sectionMap.get(student.section_id)?.name || "—"
                              : "—"}
                          </p>
                        </div>

                        <Check size={17} className="shrink-0 text-emerald-600" />
                      </div>
                    ))}
                  </div>
                </div>

                {promotionError && (
                  <div className="rounded-2xl border border-red-200 bg-red-50 p-4">
                    <p className="text-sm font-semibold text-red-800">
                      Promotion failed
                    </p>
                    <p className="mt-1 text-sm text-red-700">
                      {promotionError}
                    </p>
                  </div>
                )}

                <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={closePromotion}
                    disabled={promoting}
                    className="rounded-xl border border-slate-300 px-5 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    Cancel
                  </button>

                  <button
                    type="button"
                    onClick={() => void promoteStudents()}
                    disabled={promoting}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {promoting ? (
                      <>
                        <Loader2 size={17} className="animate-spin" />
                        Promoting...
                      </>
                    ) : (
                      <>
                        <ArrowRight size={17} />
                        Confirm Promotion
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function formatINR(value: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(value || 0);
}

function getStudentName(student: Student) {
  return [
    student.first_name,
    student.middle_name,
    student.last_name,
  ]
    .filter(Boolean)
    .join(" ");
}

function StatusBadge({ status }: { status: StudentStatus }) {
  const styles: Record<StudentStatus, string> = {
    active: "bg-green-50 text-green-700 border-green-200",
    inactive: "bg-slate-100 text-slate-600 border-slate-200",
    transferred: "bg-yellow-50 text-yellow-700 border-yellow-200",
    completed: "bg-blue-50 text-blue-700 border-blue-200",
    alumni: "bg-purple-50 text-purple-700 border-purple-200",
  };

  return (
    <span
      className={
        "rounded-full border px-3 py-1 text-xs font-semibold capitalize " +
        styles[status]
      }
    >
      {status}
    </span>
  );
}

function Stat({
  title,
  value,
}: {
  title: string;
  value: number;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-sm text-slate-500">{title}</p>

      <p className="mt-2 text-3xl font-bold text-slate-900">{value}</p>
    </div>
  );
}

function FeeStat({
  title,
  value,
  subtitle,
  icon,
  iconClassName,
}: {
  title: string;
  value: string;
  subtitle: string;
  icon: React.ReactNode;
  iconClassName: string;
}) {
  return (
    <div className="relative min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="min-w-0">
        <p className="min-h-10 pr-12 text-sm font-medium text-slate-500">
          {title}
        </p>

        <p className="mt-2 whitespace-nowrap text-[clamp(0.8rem,1.05vw,1.125rem)] font-bold leading-7 tracking-tight tabular-nums text-slate-900">
          {value}
        </p>

        <p className="mt-1 min-h-8 text-xs text-slate-400">{subtitle}</p>
      </div>

      <div
        className={`absolute right-4 top-4 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${iconClassName}`}
      >
        {icon}
      </div>
    </div>
  );
}
