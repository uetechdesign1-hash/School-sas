"use client";

import Link from "next/link";
import {
  FormEvent,
  useEffect,
  useState,
} from "react";
import type { ReactNode } from "react";
import {
  useParams,
  useRouter,
} from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import {
  BadgePercent,
  Clock3,
  Download,
  IndianRupee,
  Wallet,
} from "lucide-react";
import { generateFeeLedgerPDF } from "@/lib/fees/generateFeeLedger";
import { loadBillClassLabels, loadEnrollmentLabels, enrollmentKey } from "@/lib/students/enrollment-history";
import {
  calculateCarriedForwardAmount,
  isCarryForwardFromEarlierAcademicYear,
  summarizeStudentFees,
} from "@/lib/fees/student-fee-summary";
import { pagedRead } from "@/lib/supabase/paged-read";
import { useSchoolContext } from "@/lib/school-context";
import { ProvisionParentButton } from "@/components/parent/provision-parent-button";

type Gender =
  | "male"
  | "female"
  | "other";

type StudentStatus =
  | "active"
  | "inactive"
  | "transferred"
  | "completed"
  | "alumni";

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

type Student = {
  id: string;
  school_id: string;
  academic_year_id: string | null;
  admission_no: string;
  roll_no: string | null;
  first_name: string;
  middle_name: string | null;
  last_name: string | null;
  father_name: string | null;
  mother_name: string | null;
  parent_phone: string | null;
  date_of_birth: string | null;
  gender: Gender | null;
  class_id: string | null;
  section_id: string | null;
  admission_date: string | null;
  status: StudentStatus;
  photo_url: string | null;
  blood_group: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  notes: string | null;
};

type FeeSummary = {
  overall: number;
  oldFee: number;
  collected: number;
  pending: number;
  concession: number;
};

export default function StudentDetailsPage() {
  const params = useParams();
  const router = useRouter();
  const schoolContext = useSchoolContext();

  const studentId =
    typeof params.id === "string"
      ? params.id
      : "";

  const [student, setStudent] =
    useState<Student | null>(null);

  const [feeSummary, setFeeSummary] =
    useState<FeeSummary>({
      overall: 0,
      oldFee: 0,
      collected: 0,
      pending: 0,
      concession: 0,
    });

  const [feeSummaryLoading, setFeeSummaryLoading] =
    useState(true);

  // Academic year the four/five fee boxes are showing. Defaults to the
  // current year so a promoted student does not mix last year's fees in.
  const [summaryYearId, setSummaryYearId] =
    useState("");

  // "Class 1 - A" the student belonged to in the selected year.
  const [summaryYearClass, setSummaryYearClass] =
    useState("");

  const [ledgerDownloading, setLedgerDownloading] =
    useState(false);

  const [loading, setLoading] =
    useState(true);

  const [saving, setSaving] =
    useState(false);

  const [editing, setEditing] =
    useState(false);

  const [canEditStudent, setCanEditStudent] =
    useState(false);

  const [isPrincipal, setIsPrincipal] =
    useState(false);

  const [error, setError] =
    useState("");

  const [admissionNo, setAdmissionNo] =
    useState("");

  const [rollNo, setRollNo] =
    useState("");

  const [firstName, setFirstName] =
    useState("");

  const [middleName, setMiddleName] =
    useState("");

  const [lastName, setLastName] =
    useState("");

  const [fatherName, setFatherName] =
    useState("");

  const [motherName, setMotherName] =
    useState("");

  const [parentPhone, setParentPhone] =
    useState("");

  const [dateOfBirth, setDateOfBirth] =
    useState("");

  const [gender, setGender] =
    useState<Gender | "">("");

  const [admissionDate, setAdmissionDate] =
    useState("");

  const [status, setStatus] =
    useState<StudentStatus>("active");

  const [bloodGroup, setBloodGroup] =
    useState("");

  const [classId, setClassId] =
    useState("");

  const [sectionId, setSectionId] =
    useState("");

  const [academicYearId, setAcademicYearId] =
    useState("");

  const [academicYears, setAcademicYears] =
    useState<AcademicYear[]>([]);

  const [academicYearsLoading, setAcademicYearsLoading] =
    useState(true);

  const [classes, setClasses] =
    useState<SchoolClass[]>([]);

  const [sections, setSections] =
    useState<Section[]>([]);

  const [classesLoading, setClassesLoading] =
    useState(true);

  const [sectionsLoading, setSectionsLoading] =
    useState(false);

  const [address, setAddress] =
    useState("");

  const [city, setCity] =
    useState("");

  const [state, setState] =
    useState("");

  const [postalCode, setPostalCode] =
    useState("");

  const [notes, setNotes] =
    useState("");

  useEffect(() => {
    if (studentId) {
      loadStudent();
    }
  }, [studentId]);

  useEffect(() => {
    if (!student || !summaryYearId) {
      return;
    }

    const refreshFeeSummary = () => {
      if (document.visibilityState !== "visible") return;

      void loadFeeSummary(
        createClient(),
        student.school_id,
        studentId,
        summaryYearId
      );
    };

    refreshFeeSummary();
    window.addEventListener("focus", refreshFeeSummary);
    document.addEventListener("visibilitychange", refreshFeeSummary);
    return () => {
      window.removeEventListener("focus", refreshFeeSummary);
      document.removeEventListener("visibilitychange", refreshFeeSummary);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [student?.id, student?.school_id, summaryYearId, studentId]);

  async function getSchoolId(
    supabase: ReturnType<
      typeof createClient
    >
  ) {
    const {
      data: { user },
    } =
      await supabase.auth.getUser();

    if (!user) {
      window.location.href =
        "/login";

      return null;
    }

    const {
      data: membership,
      error: membershipError,
    } =
      await supabase
        .from("school_users")
        .select("school_id, role, is_active")
        .eq(
          "user_id",
          user.id
        )
        .eq(
          "is_active",
          true
        )
        .limit(1)
        .maybeSingle();

    if (membershipError) {
      throw membershipError;
    }

    if (!membership) {
      throw new Error(
        "Your account is not assigned to a school."
      );
    }

    const role = String(membership.role || "").toLowerCase();
    setCanEditStudent(
      ["owner", "admin", "principal", "school_admin"].includes(role),
    );
    setIsPrincipal(role === "owner");

    return membership.school_id;
  }

  async function loadClasses(
    supabase: ReturnType<
      typeof createClient
    >,
    schoolId: string
  ) {
    const {
      data,
      error: classesError,
    } =
      await supabase
        .from("classes")
        .select(
          "id, name, display_order"
        )
        .eq(
          "school_id",
          schoolId
        )
        .order("display_order", {
          ascending: true,
        })
        .order("name", {
          ascending: true,
        });

    if (classesError) {
      throw classesError;
    }

    setClasses(
      (data || []) as SchoolClass[]
    );
  }

  async function loadSections(
    supabase: ReturnType<
      typeof createClient
    >,
    schoolId: string,
    selectedClassId: string
  ) {
    if (!selectedClassId) {
      setSections([]);
      return;
    }

    setSectionsLoading(true);

    try {
      const {
        data,
        error: sectionsError,
      } =
        await supabase
          .from("sections")
          .select(
            "id, class_id, name"
          )
          .eq(
            "school_id",
            schoolId
          )
          .eq(
            "class_id",
            selectedClassId
          )
          .order("name", {
            ascending: true,
          });

      if (sectionsError) {
        throw sectionsError;
      }

      setSections(
        (data || []) as Section[]
      );
    } finally {
      setSectionsLoading(false);
    }
  }

  async function handleClassChange(
    value: string
  ) {
    setClassId(value);
    setSectionId("");
    setSections([]);

    if (!value) {
      return;
    }

    try {
      setError("");

      const supabase =
        createClient();

      const schoolId =
        await getSchoolId(
          supabase
        );

      if (!schoolId) {
        return;
      }

      await loadSections(
        supabase,
        schoolId,
        value
      );
    } catch (error) {
      console.error(
        "LOAD SECTIONS ERROR:",
        error
      );

      setError(
        error instanceof Error
          ? error.message
          : "Unable to load sections."
      );
    }
  }

  async function loadStudent() {
    try {
      setLoading(true);
      setError("");

      const supabase =
        createClient();

      const schoolId =
        await getSchoolId(
          supabase
        );

      if (!schoolId) {
        return;
      }

      setClassesLoading(true);
      setAcademicYearsLoading(true);

      const academicYearsPromise = supabase
        .from("academic_years")
        .select("id, name, start_date, end_date, is_current")
        .eq("school_id", schoolId)
        .order("start_date", { ascending: false });

      await loadClasses(
        supabase,
        schoolId
      );

      const {
        data: academicYearsData,
        error: academicYearsError,
      } = await academicYearsPromise;

      if (academicYearsError) {
        throw academicYearsError;
      }

      const loadedAcademicYears =
        (academicYearsData || []) as AcademicYear[];

      setAcademicYears(loadedAcademicYears);

      const currentAcademicYear =
        loadedAcademicYears.find((year) => year.is_current);

      if (currentAcademicYear) {
        setAcademicYearId(currentAcademicYear.id);
      }

      setSummaryYearId(
        (current) =>
          current ||
          currentAcademicYear?.id ||
          loadedAcademicYears[0]?.id ||
          ""
      );

      const {
        data,
        error: studentError,
      } =
        await supabase
          .from("students")
          .select(`
            id,
            school_id,
            academic_year_id,
            admission_no,
            roll_no,
            first_name,
            middle_name,
            last_name,
            father_name,
            mother_name,
            parent_phone,
            date_of_birth,
            gender,
            class_id,
            section_id,
            admission_date,
            status,
            photo_url,
            blood_group,
            address,
            city,
            state,
            postal_code,
            notes
          `)
          .eq(
            "id",
            studentId
          )
          .eq(
            "school_id",
            schoolId
          )
          .maybeSingle();

      if (studentError) {
        throw studentError;
      }

      if (!data) {
        setError(
          "Student not found."
        );

        return;
      }

      const record =
        data as Student;

      setStudent(record);

      fillForm(record);

      setClassId(
        record.class_id || ""
      );

      setSectionId(
        record.section_id || ""
      );

      if (record.class_id) {
        await loadSections(
          supabase,
          schoolId,
          record.class_id
        );
      }
    } catch (error) {
      console.error(
        "LOAD STUDENT ERROR:",
        error
      );

      setError(
        error instanceof Error
          ? error.message
          : "Unable to load student."
      );
    } finally {
      setClassesLoading(false);
      setAcademicYearsLoading(false);
      setLoading(false);
    }
  }

  /*
   * Fee summary for the four dashboard boxes.
   *
   * Bill/payment rows and statuses follow the Student Fee Structure report.
   */
  async function loadFeeSummary(
    supabase: ReturnType<typeof createClient>,
    schoolId: string,
    studentId: string,
    academicYearId: string
  ) {
    setFeeSummaryLoading(true);

    try {
      const [
        billsResult,
        concessionsResult,
        carryForwardResult,
      ] = await Promise.all([
        pagedRead((from, to) =>
          supabase
            .from("fee_bills")
            .select(
              "id, student_id, academic_year_id, bill_date, total_amount, paid_amount, balance_amount, status"
            )
            .eq("school_id", schoolId)
            .eq("student_id", studentId)
            .order("id", { ascending: true })
            .range(from, to),
        ),

        pagedRead((from, to) =>
          supabase
          .from("fee_concessions")
          .select("amount, bill_id")
          .eq("school_id", schoolId)
          .eq("student_id", studentId)
          .order("id", { ascending: true })
          .range(from, to),
        ),

        // Unpaid fee carried in from earlier years ("Old Fee").
        pagedRead((from, to) =>
          supabase
            .from("fee_carry_forwards")
            .select("source_bill_id, source_academic_year_id, target_bill_id, amount, paid_amount, status")
            .eq("school_id", schoolId)
            .eq("student_id", studentId)
            .eq("to_academic_year_id", academicYearId)
            .order("id", { ascending: true })
            .range(from, to),
        ),
      ]);

      if (billsResult.error) {
        throw billsResult.error;
      }

      if (concessionsResult.error) {
        throw concessionsResult.error;
      }

      const selectedYear = academicYears.find(
        (year) => year.id === academicYearId
      );

      // A bill saved without an academic year belongs to the year whose
      // dates contain the bill date.
      const yearBills = (billsResult.data || []).filter((bill) => {
        if (bill.academic_year_id) return bill.academic_year_id === academicYearId;
        return Boolean(
          selectedYear &&
            bill.bill_date &&
            bill.bill_date >= selectedYear.start_date &&
            bill.bill_date <= selectedYear.end_date
        );
      });
      const billIds = yearBills.map((bill) => bill.id);
      if (carryForwardResult.error) throw carryForwardResult.error;
      const billById = new Map(
        (billsResult.data || []).map((bill) => [bill.id, bill]),
      );
      const carryForwards = ((carryForwardResult.data || []) as Array<{
        source_bill_id: string | null;
        source_academic_year_id: string | null;
        target_bill_id: string | null;
        amount: number | null;
        paid_amount: number | null;
        status: string | null;
      }>).filter((item) => {
        const sourceBill = item.source_bill_id
          ? billById.get(item.source_bill_id)
          : null;
        const sourceYearId =
          sourceBill?.academic_year_id || item.source_academic_year_id;

        return isCarryForwardFromEarlierAcademicYear(
          sourceYearId,
          academicYearId,
          academicYears,
        );
      });
      const sourceBillIds = carryForwards
        .map((item) => item.source_bill_id)
        .filter((id): id is string => Boolean(id));
      const paymentBillIds = Array.from(new Set([...billIds, ...sourceBillIds]));
      const paymentResult = paymentBillIds.length
        ? await pagedRead((from, to) =>
            supabase
              .from("fee_payments")
              .select("bill_id, amount")
              .eq("school_id", schoolId)
              .eq("student_id", studentId)
              .in("bill_id", paymentBillIds)
              .order("id", { ascending: true })
              .range(from, to),
          )
        : { data: [], error: null };
      if (paymentResult.error) throw paymentResult.error;
      const targetBillIds = Array.from(
        new Set(
          carryForwards
            .map((item) => item.target_bill_id)
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const carryBillItemsResult = targetBillIds.length
        ? await pagedRead((from, to) =>
            supabase
              .from("fee_bill_items")
              .select("id, bill_id, description, net_amount, amount, discount")
              .eq("school_id", schoolId)
              .in("bill_id", targetBillIds)
              .order("id", { ascending: true })
              .range(from, to),
          )
        : { data: [], error: null };
      if (carryBillItemsResult.error) throw carryBillItemsResult.error;
      const carryBillItemIds = (carryBillItemsResult.data || []).map(
        (item) => item.id,
      );
      const carryAllocationsResult = carryBillItemIds.length
        ? await pagedRead((from, to) =>
            supabase
              .from("fee_payment_allocations")
              .select("fee_bill_item_id, amount")
              .eq("school_id", schoolId)
              .in("fee_bill_item_id", carryBillItemIds)
              .order("id", { ascending: true })
              .range(from, to),
          )
        : { data: [], error: null };
      if (carryAllocationsResult.error) throw carryAllocationsResult.error;

      const concessions =
        (concessionsResult.data ||
          []) as Array<{
          amount: number | null;
          bill_id: string | null;
        }>;

      const feeTotals = summarizeStudentFees(
        yearBills,
        (paymentResult.data || []).filter((payment) =>
          billIds.includes(payment.bill_id || ""),
        ),
        student?.status === "active" ? new Set([studentId]) : new Set(),
      );
      let concession = 0;
      for (const item of concessions) {
        if (item.bill_id && feeTotals.billIds.has(item.bill_id)) {
          concession += Math.max(Number(item.amount || 0), 0);
        }
      }

      const oldFee = calculateCarriedForwardAmount(
        carryForwards,
        (billsResult.data || []) as Array<{
          id: string;
          student_id: string;
          status?: string | null;
          total_amount: number | null;
          paid_amount: number | null;
          balance_amount: number | null;
        }>,
        paymentResult.data || [],
        carryBillItemsResult.data || [],
        carryAllocationsResult.data || [],
      );
      const carriedForwardAssigned = carryForwards.reduce((total, item) => {
        if (["cancelled", "void"].includes(String(item.status || "").toLowerCase())) {
          return total;
        }
        return total + Math.max(Number(item.amount || 0), 0);
      }, 0);

      // The bill total already contains the carried-forward lines, so
      // "Overall" is this year's own fee and "Old Fee" is shown separately.
      // Show the original assigned amount before concessions. Concessions are
      // displayed separately, but are already reflected in each bill total.
      const overall = Math.max(
        feeTotals.assigned - carriedForwardAssigned + concession,
        0,
      );
      setFeeSummary({
        overall,
        oldFee,
        collected: feeTotals.collected,
        pending: feeTotals.pending,
        concession,
      });

      // Class the student had in the selected year.
      let classLabel = "";
      const labels = await loadBillClassLabels(
        supabase,
        schoolId,
        yearBills.map((bill) => ({
          id: bill.id,
          student_id: bill.student_id,
          academic_year_id: bill.academic_year_id,
        }))
      );
      const firstLabel = yearBills
        .map((bill) => labels.get(bill.id))
        .find(Boolean);

      if (firstLabel?.className) {
        classLabel = [firstLabel.className, firstLabel.sectionName]
          .filter(Boolean)
          .join(" - ");
      } else {
        const enrollments = await loadEnrollmentLabels(
          supabase,
          schoolId,
          [studentId]
        );
        const enrollment = enrollments.get(
          enrollmentKey(studentId, academicYearId)
        );
        if (enrollment?.className) {
          classLabel = [enrollment.className, enrollment.sectionName]
            .filter(Boolean)
            .join(" - ");
        }
      }

      setSummaryYearClass(classLabel);
    } catch (loadError) {
      console.error(
        "LOAD FEE SUMMARY ERROR:",
        loadError
      );

      setFeeSummary({
        overall: 0,
        oldFee: 0,
        collected: 0,
        pending: 0,
        concession: 0,
      });
      setSummaryYearClass("");
    } finally {
      setFeeSummaryLoading(false);
    }
  }

  /*
   * Download the student's fee ledger as a PDF.
   *
   * Entries are built from the same canonical sources the Fee Ledger uses:
   * - fee_bill_items   -> Debit (fee assigned per category)
   * - fee_concessions  -> Credit (concession given)
   * - fee_payments     -> Credit (payment received)
   */
  async function downloadLedger() {
    if (!student || !studentId) {
      return;
    }

    setLedgerDownloading(true);

    try {
      const supabase = createClient();

      const schoolId = await getSchoolId(supabase);

      if (!schoolId) {
        return;
      }

      const [billsResult, billItemsResult, concessionsResult, paymentsResult, schoolResult] =
        await Promise.all([
          supabase
            .from("fee_bills")
            .select(
              "id, bill_number, bill_date, total_amount, paid_amount, balance_amount"
            )
            .eq("school_id", schoolId)
            .eq("student_id", studentId)
            .order("bill_date", { ascending: true }),

          supabase
            .from("fee_bill_items")
            .select(
              "id, bill_id, fee_category_id, description, amount, discount, net_amount"
            )
            .eq("school_id", schoolId)
            .in("bill_id", (await supabase
              .from("fee_bills")
              .select("id")
              .eq("school_id", schoolId)
              .eq("student_id", studentId)
            ).data?.map(b => b.id) || []),

          supabase
            .from("fee_concessions")
            .select("amount, created_at, fee_category_id, bill_id")
            .eq("school_id", schoolId)
            .eq("student_id", studentId)
            .order("created_at", { ascending: true }),

          supabase
            .from("fee_payments")
            .select("id, bill_id, receipt_number, manual_bill_number, payment_date, amount, payment_method")
            .eq("school_id", schoolId)
            .eq("student_id", studentId)
            .order("payment_date", { ascending: true }),

          supabase
            .from("schools")
            .select("name, address, phone, email")
            .eq("id", schoolId)
            .maybeSingle(),
        ]);

      if (billsResult.error) {
        throw billsResult.error;
      }

      if (billItemsResult.error) {
        throw billItemsResult.error;
      }

      if (concessionsResult.error) {
        throw concessionsResult.error;
      }

      if (paymentsResult.error) {
        throw paymentsResult.error;
      }

      type BillRow = {
        id: string;
        bill_number: string;
        bill_date: string;
        total_amount: number | null;
        paid_amount: number | null;
        balance_amount: number | null;
      };

      type BillItemRow = {
        id: string;
        bill_id: string;
        fee_category_id: string | null;
        description: string;
        amount: number | null;
        discount: number | null;
        net_amount: number | null;
      };

      type ConcessionRow = {
        amount: number | null;
        created_at: string | null;
        fee_category_id: string | null;
        bill_id: string | null;
      };

      type PaymentRow = {
        id: string;
        bill_id?: string | null;
        receipt_number: string;
        manual_bill_number?: string | null;
        payment_date: string;
        amount: number | null;
        payment_method: string | null;
      };

      const bills = (billsResult.data || []) as BillRow[];
      const billItems = (billItemsResult.data || []) as BillItemRow[];
      const concessions = (concessionsResult.data || []) as ConcessionRow[];
      const payments = (paymentsResult.data || []) as PaymentRow[];
      const school = (schoolResult.data || null) as {
        name: string;
        address: string | null;
        phone: string | null;
        email: string | null;
      } | null;

      // Build a map of bill_id -> bill for reference
      const billMap = new Map(bills.map(bill => [bill.id, bill]));

      // Category names so Particulars always shows the Fee Category used
      // (e.g. "Tuition Fee", "Exam Fee"). Falls back to item description.
      const categoryById = new Map<string, string>();
      try {
        const catResult = await supabase
          .from("fee_categories")
          .select("id, name")
          .eq("school_id", schoolId);
        if (!catResult.error) {
          for (const cat of (catResult.data || []) as Array<{ id: string; name: string }>) {
            if (cat?.id) categoryById.set(cat.id, cat.name || "");
          }
        }
      } catch {
        /* categories optional - description fallback below covers it */
      }

      const categoryNameForItem = (item: BillItemRow): string => {
        if (item.fee_category_id && categoryById.get(item.fee_category_id)) {
          return categoryById.get(item.fee_category_id) as string;
        }
        const raw = (item.description || "").trim();
        // "Other Fee: Late fee" -> keep full text; "Tuition Fee - 2024-2025"
        // (carry-forward) -> keep full text so year stays visible.
        return raw || "Fee Category";
      };

      // Payment -> per-category split so one receipt with 2 categories
      // produces 2 ledger rows (one Particular per Fee Category used).
      const allocationsByPayment = new Map<string, Array<{ itemId: string; amount: number }>>();
      try {
        const paymentIds = payments.map((p) => p.id).filter(Boolean);
        if (paymentIds.length > 0) {
          const allocResult = await supabase
            .from("fee_payment_allocations")
            .select("payment_id, fee_bill_item_id, amount")
            .eq("school_id", schoolId)
            .in("payment_id", paymentIds);
          if (!allocResult.error) {
            for (const row of (allocResult.data || []) as Array<{ payment_id: string; fee_bill_item_id: string | null; amount: number | null }>) {
              if (!row?.payment_id) continue;
              const list = allocationsByPayment.get(row.payment_id) || [];
              list.push({
                itemId: (row.fee_bill_item_id || "") as string,
                amount: Math.max(Number(row.amount || 0), 0),
              });
              allocationsByPayment.set(row.payment_id, list);
            }
          }
        }
      } catch {
        /* allocations optional - falls back to single payment row below */
      }

      const itemById = new Map(billItems.map((item) => [item.id, item]));

      type LedgerEntry = {
        sortDate: string;
        date: string;
        particulars: string;
        reference: string;
        debit: number;
        credit: number;
      };

      const entries: LedgerEntry[] = [];

      // Debit side: one row per Fee Category assigned (Date = Bill Date).
      for (const item of billItems) {
        const bill = billMap.get(item.bill_id);
        if (!bill) continue;

        const netAmount = Number(item.net_amount ?? (Number(item.amount || 0) - Number(item.discount || 0)));
        if (!(netAmount > 0)) continue;

        entries.push({
          sortDate: bill.bill_date || "",
          date: bill.bill_date || "",
          particulars: categoryNameForItem(item),
          reference: bill.bill_number || "—",
          debit: netAmount,
          credit: 0,
        });
      }

      for (const item of concessions) {
        const bill = item.bill_id ? billMap.get(item.bill_id) : null;
        const categoryName = item.fee_category_id
          ? categoryById.get(item.fee_category_id) || "Concession"
          : "Concession Given";

        entries.push({
          sortDate: item.created_at || "",
          date: (item.created_at || "").slice(0, 10),
          particulars: `Concession - ${categoryName}`,
          reference: bill?.bill_number || "—",
          debit: 0,
          credit: Math.max(Number(item.amount || 0), 0),
        });
      }

      // Credit side: one row per Fee Category paid (Date = Payment Date,
      // Reference = Manual Receipt Number).
      for (const payment of payments) {
        const receiptRef = (payment.receipt_number || "").trim() || "—";
        const paymentDate = payment.payment_date || "";
        const splits = allocationsByPayment.get(payment.id) || [];
        const namedSplits = splits.filter((s) => s.itemId && itemById.get(s.itemId));

        if (namedSplits.length > 0) {
          for (const split of namedSplits) {
            if (!(split.amount > 0)) continue;
            const item = itemById.get(split.itemId);
            entries.push({
              sortDate: paymentDate,
              date: paymentDate,
              particulars: item ? categoryNameForItem(item) : "Fee Collection",
              reference: receiptRef,
              debit: 0,
              credit: split.amount,
            });
          }
        } else {
          entries.push({
            sortDate: paymentDate,
            date: paymentDate,
            particulars: "Fee Collection",
            reference: receiptRef,
            debit: 0,
            credit: Math.max(Number(payment.amount || 0), 0),
          });
        }
      }

      entries.sort((a, b) => a.sortDate.localeCompare(b.sortDate));

      generateFeeLedgerPDF({
        schoolName: school?.name || "School",
        schoolAddress: school?.address || "",
        schoolPhone: school?.phone || "",
        schoolEmail: school?.email || "",

        studentName: getStudentName(student),
        admissionNumber: student.admission_no,
        className: getClassName(classes, student.class_id),
        section: getSectionName(sections, student.section_id),

        academicYear: getAcademicYearName(
          academicYears,
          student.academic_year_id
        ),

        entries: entries.map((entry) => ({
          date: entry.date,
          particulars: entry.particulars,
          reference: entry.reference,
          debit: entry.debit,
          credit: entry.credit,
        })),

        summary: {
          overall: feeSummary.overall,
          collected: feeSummary.collected,
          pending: feeSummary.pending,
          concession: feeSummary.concession,
        },
      });
    } catch (downloadError) {
      console.error("DOWNLOAD LEDGER ERROR:", downloadError);

      alert(
        downloadError instanceof Error
          ? downloadError.message
          : "Unable to download the fee ledger."
      );
    } finally {
      setLedgerDownloading(false);
    }
  }

  function fillForm(
    record: Student
  ) {
    setAcademicYearId(
      record.academic_year_id || ""
    );

    setAdmissionNo(
      record.admission_no || ""
    );

    setRollNo(
      record.roll_no || ""
    );

    setFirstName(
      record.first_name || ""
    );

    setMiddleName(
      record.middle_name || ""
    );

    setLastName(
      record.last_name || ""
    );

    setFatherName(
      record.father_name || ""
    );

    setMotherName(
      record.mother_name || ""
    );

    setParentPhone(
      record.parent_phone || ""
    );

    setDateOfBirth(
      record.date_of_birth || ""
    );

    setGender(
      record.gender || ""
    );

    setAdmissionDate(
      record.admission_date || ""
    );

    setStatus(
      record.status
    );

    setBloodGroup(
      record.blood_group || ""
    );

    setClassId(
      record.class_id || ""
    );

    setSectionId(
      record.section_id || ""
    );

    setAddress(
      record.address || ""
    );

    setCity(
      record.city || ""
    );

    setState(
      record.state || ""
    );

    setPostalCode(
      record.postal_code || ""
    );

    setNotes(
      record.notes || ""
    );
  }

  async function handleSave(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    if (!canEditStudent) {
      setError("Only a school admin or Principal can edit student details.");
      return;
    }

    if (!student) {
      return;
    }

    setError("");

    if (!admissionNo.trim()) {
      setError(
        "Admission number is required."
      );
      return;
    }

    if (!firstName.trim()) {
      setError(
        "First name is required."
      );
      return;
    }

    try {
      setSaving(true);

      const supabase =
        createClient();

      const schoolId =
        await getSchoolId(
          supabase
        );

      if (!schoolId) {
        return;
      }

      if (!academicYearId) {
        setError(
          "Please select an academic year."
        );
        return;
      }

      const updates = {
        academic_year_id:
          academicYearId,

        admission_no:
          admissionNo.trim(),

        roll_no:
          rollNo.trim() || null,

        first_name:
          firstName.trim(),

        middle_name:
          middleName.trim() || null,

        last_name:
          lastName.trim() || null,

        father_name:
          fatherName.trim() || null,

        mother_name:
          motherName.trim() || null,

        parent_phone:
          parentPhone.trim() || null,

        date_of_birth:
          dateOfBirth || null,

        gender:
          gender || null,

        class_id:
          classId || null,

        section_id:
          sectionId || null,

        admission_date:
          admissionDate || null,

        status,

        blood_group:
          bloodGroup.trim() || null,

        address:
          address.trim() || null,

        city:
          city.trim() || null,

        state:
          state.trim() || null,

        postal_code:
          postalCode.trim() || null,

        notes:
          notes.trim() || null,
      };

      const {
        data,
        error: updateError,
      } =
        await supabase
          .from("students")
          .update(updates)
          .eq(
            "id",
            student.id
          )
          .eq(
            "school_id",
            schoolId
          )
          .select(`
            id,
            school_id,
            academic_year_id,
            admission_no,
            roll_no,
            first_name,
            middle_name,
            last_name,
            father_name,
            mother_name,
            parent_phone,
            date_of_birth,
            gender,
            class_id,
            section_id,
            admission_date,
            status,
            photo_url,
            blood_group,
            address,
            city,
            state,
            postal_code,
            notes
          `)
          .single();

      if (updateError) {
        throw updateError;
      }

      setStudent(
        data as Student
      );

      setClassId(
        data.class_id || ""
      );

      setSectionId(
        data.section_id || ""
      );

      setEditing(false);
    } catch (error) {
      console.error(
        "UPDATE STUDENT ERROR:",
        error
      );

      setError(
        error instanceof Error
          ? error.message
          : "Unable to update student."
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!student) {
      return;
    }

    const confirmed =
      window.confirm(
        `Delete ${getStudentName(
          student
        )}? This action cannot be undone.`
      );

    if (!confirmed) {
      return;
    }

    try {
      const supabase =
        createClient();

      const schoolId =
        await getSchoolId(
          supabase
        );

      if (!schoolId) {
        return;
      }

      const { data: deleteResult, error: deleteError } = await supabase.rpc(
        "delete_student_and_owned_records",
        {
          p_student_id: student.id,
          p_school_id: schoolId,
        },
      );

      if (deleteError) {
        throw deleteError;
      }
      if (!deleteResult?.success) {
        throw new Error(deleteResult?.message || "Student was not deleted.");
      }

      router.replace(
        "/dashboard/students"
      );

      router.refresh();
    } catch (error) {
      const details = error && typeof error === "object"
        ? error as { message?: string; details?: string; hint?: string; code?: string }
        : null;
      const message = details?.message || (error instanceof Error ? error.message : "Unable to delete student.");
      const isMissingDeleteRpc = details?.code === "PGRST202" || /delete_student_and_owned_records.*(not found|schema cache)/i.test(message);
      const readableMessage = isMissingDeleteRpc
        ? "Student deletion database migration is not installed yet. Apply the pending Supabase migrations, then try again."
        : [message, details?.details, details?.hint, details?.code ? `Code: ${details.code}` : null]
            .filter(Boolean)
            .join("\n");

      setError(readableMessage);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="text-center">

          <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-blue-600" />

          <p className="mt-3 text-sm text-slate-500">
            Loading student...
          </p>

        </div>
      </div>
    );
  }

  if (error && !student) {
    return (
      <div className="p-6">
        <div className="rounded-2xl border border-red-200 bg-red-50 p-6">

          <h1 className="text-lg font-bold text-red-800">
            Unable to load student
          </h1>

          <p className="mt-2 text-sm text-red-700">
            {error}
          </p>

          <Link
            href="/dashboard/students"
            className="mt-5 inline-block rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white"
          >
            ← Back to Students
          </Link>

        </div>
      </div>
    );
  }

  if (!student) {
    return null;
  }

  return (
    <div className="p-4 md:p-6">
      <div className="mx-auto max-w-5xl">

        {/* HEADER */}

        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">

          <div>
            <Link
              href="/dashboard/students"
              className="text-sm font-semibold text-blue-600"
            >
              ← Back to Students
            </Link>

            <h1 className="mt-3 text-3xl font-bold text-slate-900">
              {getStudentName(student)}
            </h1>

            <p className="mt-1 text-sm text-slate-500">
              Admission No:{" "}
              {student.admission_no}
            </p>
          </div>

          {!editing && canEditStudent && (
            <div className="flex gap-2">

              {schoolContext.schoolId === student.school_id && !schoolContext.error &&
                schoolContext.modules.includes("parent_portal") && (
                  <ProvisionParentButton
                    schoolId={student.school_id}
                    student={{ id: student.id, name: getStudentName(student) }}
                  />
                )}

              <button
                type="button"
                onClick={() =>
                  setEditing(true)
                }
                className="rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700"
              >
                Edit Student
              </button>

              {isPrincipal && (
                <button
                  type="button"
                  onClick={handleDelete}
                  className="rounded-xl border border-red-200 bg-white px-5 py-3 text-sm font-semibold text-red-600 hover:bg-red-50"
                >
                  Delete
                </button>
              )}

            </div>
          )}

        </div>

        {error && (
          <div className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-medium text-red-700">
            {error}
          </div>
        )}

        {editing ? (
          <form
            onSubmit={handleSave}
            className="mt-6 space-y-6"
          >

            {/* EDIT BASIC INFORMATION */}

            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">

              <h2 className="text-lg font-bold text-slate-900">
                Edit Student
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                Correct the academic year, class, or section if the student was assigned incorrectly. Existing fee bills stay in their recorded academic years.
              </p>

              <div className="mt-5 grid gap-5 md:grid-cols-2">

                <Field
                  label="Admission Number"
                  required
                >
                  <input
                    value={admissionNo}
                    onChange={(event) =>
                      setAdmissionNo(
                        event.target.value
                      )
                    }
                    required
                    className={inputClass}
                  />
                </Field>

                <Field label="Roll Number">
                  <input
                    value={rollNo}
                    onChange={(event) =>
                      setRollNo(
                        event.target.value
                      )
                    }
                    className={inputClass}
                  />
                </Field>

                <Field
                  label="First Name"
                  required
                >
                  <input
                    value={firstName}
                    onChange={(event) =>
                      setFirstName(
                        event.target.value
                      )
                    }
                    required
                    className={inputClass}
                  />
                </Field>

                <Field label="Middle Name">
                  <input
                    value={middleName}
                    onChange={(event) =>
                      setMiddleName(
                        event.target.value
                      )
                    }
                    className={inputClass}
                  />
                </Field>

                <Field label="Last Name">
                  <input
                    value={lastName}
                    onChange={(event) =>
                      setLastName(
                        event.target.value
                      )
                    }
                    className={inputClass}
                  />
                </Field>

                <Field label="Father's Name">
                  <input
                    value={fatherName}
                    onChange={(event) => setFatherName(event.target.value)}
                    className={inputClass}
                  />
                </Field>

                <Field label="Mother's Name">
                  <input
                    value={motherName}
                    onChange={(event) => setMotherName(event.target.value)}
                    className={inputClass}
                  />
                </Field>

                <Field label="Parent / Guardian Mobile Number">
                  <input
                    type="tel"
                    value={parentPhone}
                    onChange={(event) =>
                      setParentPhone(event.target.value)
                    }
                    autoComplete="tel"
                    className={inputClass}
                  />
                </Field>

                <Field label="Gender">
                  <select
                    value={gender}
                    onChange={(event) =>
                      setGender(
                        event.target
                          .value as Gender | ""
                      )
                    }
                    className={inputClass}
                  >
                    <option value="">
                      Select gender
                    </option>

                    <option value="male">
                      Male
                    </option>

                    <option value="female">
                      Female
                    </option>

                    <option value="other">
                      Other
                    </option>
                  </select>
                </Field>

                <Field label="Date of Birth">
                  <input
                    type="date"
                    value={dateOfBirth}
                    onChange={(event) =>
                      setDateOfBirth(
                        event.target.value
                      )
                    }
                    className={inputClass}
                  />
                </Field>

                <Field label="Admission Date">
                  <input
                    type="date"
                    value={admissionDate}
                    onChange={(event) =>
                      setAdmissionDate(
                        event.target.value
                      )
                    }
                    className={inputClass}
                  />
                </Field>

                <Field label="Status">
                  <select
                    value={status}
                    onChange={(event) =>
                      setStatus(
                        event.target
                          .value as StudentStatus
                      )
                    }
                    className={inputClass}
                  >
                    <option value="active">
                      Active
                    </option>

                    <option value="inactive">
                      Inactive
                    </option>

                    <option value="transferred">
                      Transferred
                    </option>

                    <option value="completed">
                      Completed
                    </option>

                    <option value="alumni">
                      Alumni
                    </option>
                  </select>
                </Field>

                <Field label="Blood Group">
                  <input
                    value={bloodGroup}
                    onChange={(event) =>
                      setBloodGroup(
                        event.target.value
                      )
                    }
                    className={inputClass}
                  />
                </Field>

                {/* ACADEMIC YEAR */}

                <Field label="Academic Year" required>
                  <select
                    value={academicYearId}
                    onChange={(event) =>
                      setAcademicYearId(
                        event.target.value
                      )
                    }
                    disabled={
                      academicYearsLoading ||
                      saving
                    }
                    required
                    className={inputClass}
                  >
                    <option value="">
                      {academicYearsLoading
                        ? "Loading academic years..."
                        : academicYears.length === 0
                        ? "No academic years"
                        : "Select academic year"}
                    </option>

                    {academicYears.map(
                      (year) => (
                        <option
                          key={year.id}
                          value={year.id}
                        >
                          {year.name}
                          {year.is_current
                            ? " (Current)"
                            : ""}
                        </option>
                      )
                    )}
                  </select>
                </Field>

                {/* CLASS */}

                <Field label="Class">
                  <select
                    value={classId}
                    onChange={(event) =>
                      handleClassChange(
                        event.target.value
                      )
                    }
                    disabled={
                      classesLoading ||
                      saving
                    }
                    className={inputClass}
                  >
                    <option value="">
                      {classesLoading
                        ? "Loading classes..."
                        : "Select class"}
                    </option>

                    {classes.map(
                      (schoolClass) => (
                        <option
                          key={
                            schoolClass.id
                          }
                          value={
                            schoolClass.id
                          }
                        >
                          {
                            schoolClass.name
                          }
                        </option>
                      )
                    )}
                  </select>
                </Field>

                {/* SECTION */}

                <Field label="Section">
                  <select
                    value={sectionId}
                    onChange={(event) =>
                      setSectionId(
                        event.target.value
                      )
                    }
                    disabled={
                      !classId ||
                      sectionsLoading ||
                      saving
                    }
                    className={inputClass}
                  >
                    <option value="">
                      {!classId
                        ? "Select class first"
                        : sectionsLoading
                        ? "Loading sections..."
                        : sections.length ===
                          0
                        ? "No sections"
                        : "Select section"}
                    </option>

                    {sections.map(
                      (section) => (
                        <option
                          key={
                            section.id
                          }
                          value={
                            section.id
                          }
                        >
                          {section.name}
                        </option>
                      )
                    )}
                  </select>
                </Field>

              </div>
            </section>

            {/* ADDRESS */}

            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">

              <h2 className="text-lg font-bold text-slate-900">
                Address
              </h2>

              <div className="mt-5 grid gap-5 md:grid-cols-2">

                <div className="md:col-span-2">
                  <Field label="Address">
                    <textarea
                      value={address}
                      onChange={(event) =>
                        setAddress(
                          event.target.value
                        )
                      }
                      rows={3}
                      className={inputClass}
                    />
                  </Field>
                </div>

                <Field label="City">
                  <input
                    value={city}
                    onChange={(event) =>
                      setCity(
                        event.target.value
                      )
                    }
                    className={inputClass}
                  />
                </Field>

                <Field label="State">
                  <input
                    value={state}
                    onChange={(event) =>
                      setState(
                        event.target.value
                      )
                    }
                    className={inputClass}
                  />
                </Field>

                <Field label="Postal Code">
                  <input
                    value={postalCode}
                    onChange={(event) =>
                      setPostalCode(
                        event.target.value
                      )
                    }
                    className={inputClass}
                  />
                </Field>

              </div>
            </section>

            {/* NOTES */}

            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">

              <Field label="Notes">

                <textarea
                  value={notes}
                  onChange={(event) =>
                    setNotes(
                      event.target.value
                    )
                  }
                  rows={4}
                  className={inputClass}
                />

              </Field>

            </section>

            {/* ACTIONS */}

            <div className="flex justify-end gap-3">

              <button
                type="button"
                onClick={() => {
                  if (student) {
                    fillForm(student);
                  }

                  setEditing(false);
                  setError("");
                }}
                className="rounded-xl border border-slate-300 px-5 py-3 text-sm font-semibold text-slate-700"
              >
                Cancel
              </button>

              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-blue-600 px-6 py-3 text-sm font-semibold text-white disabled:bg-blue-400"
              >
                {saving
                  ? "Saving..."
                  : "Save Changes"}
              </button>

            </div>

          </form>
        ) : (
          <div className="mt-6 space-y-6">

            {/* FEE SUMMARY */}

            <section className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <label
                  htmlFor="summary-year"
                  className="text-sm font-semibold text-slate-700"
                >
                  Academic Year
                </label>

                <select
                  id="summary-year"
                  value={summaryYearId}
                  onChange={(event) =>
                    setSummaryYearId(event.target.value)
                  }
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
                >
                  {academicYears.map((year) => (
                    <option key={year.id} value={year.id}>
                      {year.name}
                      {year.is_current ? " (Current)" : ""}
                    </option>
                  ))}
                </select>
              </div>

              <p className="text-sm text-slate-600">
                Class in this year:{" "}
                <span className="font-bold text-slate-900">
                  {summaryYearClass ||
                    (student.academic_year_id === summaryYearId
                      ? classes.find((item) => item.id === student.class_id)
                          ?.name || "—"
                      : "—")}
                </span>
              </p>
            </section>

            <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">

              <FeeSummaryBox
                title="Overall"
                value={formatINR(feeSummary.overall)}
                subtitle="This year's fee assigned"
                icon={<Wallet size={20} />}
                iconClassName="bg-blue-50 text-blue-600"
                loading={feeSummaryLoading}
              />

              <FeeSummaryBox
                title="Old Fee"
                value={formatINR(feeSummary.oldFee)}
                subtitle="Carried forward from earlier years"
                icon={<Clock3 size={20} />}
                iconClassName="bg-rose-50 text-rose-600"
                loading={feeSummaryLoading}
              />

              <FeeSummaryBox
                title="Fee Collection"
                value={formatINR(feeSummary.collected)}
                subtitle="Total amount collected"
                icon={<IndianRupee size={20} />}
                iconClassName="bg-emerald-50 text-emerald-600"
                loading={feeSummaryLoading}
              />

              <FeeSummaryBox
                title="Pending Collection"
                value={formatINR(feeSummary.pending)}
                subtitle="Amount still pending"
                icon={<Clock3 size={20} />}
                iconClassName="bg-amber-50 text-amber-600"
                loading={feeSummaryLoading}
              />

              <FeeSummaryBox
                title="Concession Given"
                value={formatINR(feeSummary.concession)}
                subtitle="Total concession applied"
                icon={<BadgePercent size={20} />}
                iconClassName="bg-purple-50 text-purple-600"
                loading={feeSummaryLoading}
              />

            </section>

            {/* PROFILE */}

            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">

              <div className="flex items-center gap-5">

                {student.photo_url ? (
                  <img
                    src={
                      student.photo_url
                    }
                    alt=""
                    className="h-20 w-20 rounded-2xl object-cover"
                  />
                ) : (
                  <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-blue-50 text-2xl font-bold text-blue-600">
                    {student.first_name
                      .charAt(0)
                      .toUpperCase()}
                  </div>
                )}

                <div>

                  <h2 className="text-xl font-bold text-slate-900">
                    {getStudentName(
                      student
                    )}
                  </h2>

                  <p className="mt-1 text-sm text-slate-500">
                    Admission No:{" "}
                    {
                      student.admission_no
                    }
                  </p>

                  <div className="mt-2">
                    <StatusBadge
                      status={
                        student.status
                      }
                    />
                  </div>

                </div>

              </div>

            </section>

            {/* DETAILS */}

            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">

              <h2 className="text-lg font-bold text-slate-900">
                Student Information
              </h2>

              <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">

                <Info
                  label="Admission Number"
                  value={
                    student.admission_no
                  }
                />

                <Info
                  label="Father's Name"
                  value={student.father_name || "—"}
                />

                <Info
                  label="Mother's Name"
                  value={student.mother_name || "—"}
                />

                <Info
                  label="Parent / Guardian Mobile Number"
                  value={student.parent_phone || "—"}
                />

                <Info
                  label="Roll Number"
                  value={
                    student.roll_no ||
                    "—"
                  }
                />

                <Info
                  label="Gender"
                  value={
                    student.gender ||
                    "—"
                  }
                />

                <Info
                  label="Date of Birth"
                  value={formatDate(
                    student.date_of_birth
                  )}
                />

                <Info
                  label="Admission Date"
                  value={formatDate(
                    student.admission_date
                  )}
                />

                <Info
                  label="Blood Group"
                  value={
                    student.blood_group ||
                    "—"
                  }
                />

                <Info
                  label="Academic Year"
                  value={
                    getAcademicYearName(
                      academicYears,
                      student.academic_year_id
                    )
                  }
                />

                <Info
                  label="Class"
                  value={
                    getClassName(
                      classes,
                      student.class_id
                    )
                  }
                />

                <Info
                  label="Section"
                  value={
                    getSectionName(
                      sections,
                      student.section_id
                    )
                  }
                />

              </div>

            </section>

            {/* ADDRESS */}

            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">

              <h2 className="text-lg font-bold text-slate-900">
                Address
              </h2>

              <div className="mt-5">

                <p className="text-sm leading-6 text-slate-700">
                  {student.address ||
                    "No address provided."}
                </p>

                <p className="mt-2 text-sm text-slate-500">
                  {[
                    student.city,
                    student.state,
                    student.postal_code,
                  ]
                    .filter(Boolean)
                    .join(", ") ||
                    "No location provided."}
                </p>

              </div>

            </section>

            {/* NOTES */}

            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">

              <h2 className="text-lg font-bold text-slate-900">
                Notes
              </h2>

              <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-600">
                {student.notes ||
                  "No notes."}
              </p>

            </section>

            {/* FEES */}

            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">

              <h2 className="text-lg font-bold text-slate-900">
                Student Fees
              </h2>

              <p className="mt-2 text-sm text-slate-500">
                Manage this student&apos;s fees and payments.
              </p>

              <div className="mt-5 flex flex-wrap gap-3">
                <Link
                  href={`/dashboard/students/${student.id}/fees`}
                  className="inline-block rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700"
                >
                  Open Fees
                </Link>

                <button
                  type="button"
                  onClick={() => void downloadLedger()}
                  disabled={ledgerDownloading}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {ledgerDownloading ? (
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-slate-600" />
                  ) : (
                    <Download size={16} />
                  )}
                  Download Ledger (PDF)
                </button>
              </div>

            </section>

          </div>
        )}

      </div>
    </div>
  );
}

function getStudentName(
  student: Student
) {
  return [
    student.first_name,
    student.middle_name,
    student.last_name,
  ]
    .filter(Boolean)
    .join(" ");
}

function getAcademicYearName(
  academicYears: AcademicYear[],
  academicYearId: string | null
) {
  if (!academicYearId) {
    return "Not assigned";
  }

  return (
    academicYears.find(
      (item) => item.id === academicYearId
    )?.name || "—"
  );
}

function getClassName(
  classes: SchoolClass[],
  classId: string | null
) {
  if (!classId) {
    return "—";
  }

  return (
    classes.find(
      (item) => item.id === classId
    )?.name || "—"
  );
}

function getSectionName(
  sections: Section[],
  sectionId: string | null
) {
  if (!sectionId) {
    return "—";
  }

  return (
    sections.find(
      (item) => item.id === sectionId
    )?.name || "—"
  );
}

function FeeSummaryBox({
  title,
  value,
  subtitle,
  icon,
  iconClassName,
  loading,
}: {
  title: string;
  value: string;
  subtitle: string;
  icon: ReactNode;
  iconClassName: string;
  loading: boolean;
}) {
  return (
    <div className="relative min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:shadow-md">
      <div className="min-w-0">
        <p className="min-h-10 pr-12 text-sm font-medium text-slate-500">
          {title}
        </p>

        <p className="mt-2 whitespace-nowrap text-[clamp(0.8rem,1.05vw,1.125rem)] font-bold leading-7 tracking-tight tabular-nums text-slate-900">
          {loading
            ? "—"
            : value}
        </p>

        <p className="mt-1 min-h-8 text-xs text-slate-400">
          {subtitle}
        </p>
      </div>
      <div
        className={`absolute right-5 top-5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${iconClassName}`}
      >
        {icon}
      </div>
    </div>
  );
}

function formatINR(value: number) {
  return new Intl.NumberFormat(
    "en-IN",
    {
      style: "currency",
      currency: "INR",
      maximumFractionDigits: 0,
    }
  ).format(value || 0);
}

function formatDate(
  value: string | null
) {
  if (!value) {
    return "—";
  }

  const date = new Date(
    `${value}T00:00:00`
  );

  if (
    Number.isNaN(
      date.getTime()
    )
  ) {
    return value;
  }

  return date.toLocaleDateString(
    "en-IN",
    {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }
  );
}

function StatusBadge({
  status,
}: {
  status: StudentStatus;
}) {
  const styles: Record<
    StudentStatus,
    string
  > = {
    active:
      "bg-green-50 text-green-700 border-green-200",
    inactive:
      "bg-slate-100 text-slate-600 border-slate-200",
    transferred:
      "bg-yellow-50 text-yellow-700 border-yellow-200",
    completed:
      "bg-blue-50 text-blue-700 border-blue-200",
    alumni:
      "bg-purple-50 text-purple-700 border-purple-200",
  };

  return (
    <span
      className={`rounded-full border px-3 py-1 text-xs font-semibold capitalize ${styles[status]}`}
    >
      {status}
    </span>
  );
}

function Info({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-xl bg-slate-50 p-4">

      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
        {label}
      </p>

      <p className="mt-2 text-sm font-semibold capitalize text-slate-800">
        {value}
      </p>

    </div>
  );
}

const inputClass =
  "w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100";

function Field({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div>

      <label className="mb-2 block text-sm font-semibold text-slate-700">

        {label}

        {required && (
          <span className="ml-1 text-red-500">
            *
          </span>
        )}

      </label>

      {children}

    </div>
  );
}
