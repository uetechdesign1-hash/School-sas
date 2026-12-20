"use client";


import {
  FormEvent,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import jsPDF from "jspdf";
import * as XLSX from "xlsx";
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  IndianRupee,
  Landmark,
  Loader2,
  Pencil,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Trash2,
  User,
  Wallet,
  X,
} from "lucide-react";

import { createClient } from "@/lib/supabase/client";
import { inBatches } from "@/lib/supabase/in-batches";
import { enrollmentKey, loadBillClassLabels, loadEnrollmentLabels } from "@/lib/students/enrollment-history";
import { applyCarryForwardToBill, ensureCarryForwardRecords } from "@/lib/fees/year-bill";
import { getCurrentSchoolId } from "@/lib/supabase/current-school";
import { generateReceiptPDF, loadReceiptLogoDataUrl } from "@/lib/fees/generateReceipt";
import {
  ensureSchoolAccountingSetup,
  postReceiptJournal,
} from "@/lib/accounting/canonical-accounting";
import { isStudentFeeIncome } from "@/lib/accounting/income-postings";
import { listInventoryItems, type InventoryItemRecord } from "@/lib/inventory/inventory-items";
import { getStockSummary } from "@/lib/inventory/valuation";
import { saveStudentBookSale } from "@/lib/inventory/book-sales";
import { attachInventorySaleToFeeBill as linkInventorySaleToFeeBill } from "@/lib/inventory/fee-bill-link";
import { useAccountingAcademicYear } from "@/components/accounting/academic-year-provider";

type ReceiptType = "student_fee" | "other_income";

type Account = {
  id: string;
  school_id: string;
  code: string | null;
  name: string;
  account_type: string;
  opening_balance: number | null;
  is_system: boolean;
  is_active: boolean;
};

type ClassRow = {
  id: string;
  school_id: string;
  name: string;
  display_order: number;
};

type SectionRow = {
  id: string;
  school_id: string;
  class_id: string;
  name: string;
};

type Student = {
  id: string;
  school_id: string;
  admission_no: string;
  roll_no: string | null;
  first_name: string;
  middle_name: string | null;
  last_name: string | null;
  class_id: string | null;
  section_id: string | null;
  status: string;
};

type FeeConcession = {
  id: string;
  school_id: string;
  student_id: string;
  bill_id: string;
  concession_type: string;
  percentage: number | null;
  amount: number;
  reason: string | null;
};

type FeeBillItem = {
  id: string;
  school_id: string;
  bill_id: string;
  fee_category_id: string | null;
  description: string;
  amount: number;
  discount: number;
  net_amount: number;
  balance: number;
  inventory_sale_id?: string | null;
};

type ReceiptPaymentLine = {
  feeBillItemId: string;
  amount: string;
};

type InventoryIssueLine = { inventoryItemId: string; quantity: string };

type FeeBill = {
  id: string;
  school_id: string;
  student_id: string;
  academic_year_id?: string | null;
  bill_number: string;
  bill_date: string;
  due_date: string | null;
  status: string;
  subtotal: number;
  discount: number;
  late_fee: number;
  total_amount: number;
  paid_amount: number;
  balance_amount: number;
  notes: string | null;
};

type ReceiptHistoryRow = {
  id: string;
  transaction_number: string | null;
  manual_bill_number?: string | null;
  fee_categories?: string[];
  fee_category_amounts?: Array<{ description: string; amount: number }>;
  student_name?: string | null;
  class_name?: string | null;
  section_name?: string | null;
  academic_year_name?: string | null;
  academic_year_id?: string | null;
  transaction_date: string;
  description: string | null;
  debit_account: string;
  credit_account: string;
  amount: number;
  cash_amount: number;
  bank_amount: number;
  receipt_type: ReceiptType;
  reference_id: string | null;
};

type TransactionEntry = {
  id: string;
  transaction_id: string;
  account_id: string;
  debit: number;
  credit: number;
  description: string | null;
};

type TransactionRow = {
  id: string;
  school_id: string;
  transaction_number: string | null;
  transaction_date: string;
  transaction_type: string;
  description: string | null;
  reference_type: string | null;
  reference_id: string | null;
  created_by: string | null;
};

type FeePayment = {
  id: string;
  school_id: string;
  student_id: string;
  receipt_number: string;
  manual_bill_number: string | null;
  payment_date: string;
  amount: number;
  payment_method: string;
  account_id: string | null;
  reference_number: string | null;
  notes: string | null;
  received_by: string | null;
  receipt_generated: boolean;
  bill_id: string | null;
};

const PAYMENT_METHODS = [
  { value: "cash", label: "Cash" },
  { value: "bank_transfer", label: "Bank Transfer" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "cheque", label: "Cheque" },
  { value: "online", label: "Online" },
  { value: "other", label: "Other" },
];

function today() {
  return new Date().toISOString().split("T")[0];
}

/**
 * Sort receipt history rows by receipt number in ascending sequence
 * (1, 2, 3...). Numeric receipt numbers are compared as numbers so
 * "10" comes after "2", not before it. Rows are ordered by date first
 * so receipts from the same date sit together before moving on.
 */
function sortReceiptsByNumber(a: ReceiptHistoryRow, b: ReceiptHistoryRow) {
  const dateA = String(a.transaction_date || "").slice(0, 10);
  const dateB = String(b.transaction_date || "").slice(0, 10);
  if (dateA !== dateB) return dateA.localeCompare(dateB);
  const numA = Number(a.transaction_number);
  const numB = Number(b.transaction_number);
  if (!Number.isNaN(numA) && !Number.isNaN(numB)) return numA - numB;
  return String(a.transaction_number || "").localeCompare(
    String(b.transaction_number || ""),
  );
}

function formatReceiptNumber(
  row: Pick<ReceiptHistoryRow, "transaction_number" | "id">,
): string {
  const receiptNumber = row.transaction_number?.trim();
  if (receiptNumber) {
    const numericReceiptNumber = Number(receiptNumber);
    if (Number.isFinite(numericReceiptNumber)) {
      return String(numericReceiptNumber).padStart(4, "0");
    }
    return receiptNumber;
  }
  return row.id.slice(0, 8);
}

function dateDDMMYYYY(value: string) {
  const [year, month, day] = String(value || "").slice(0, 10).split("-");
  return year && month && day ? `${day}-${month}-${year}` : value || "—";
}

function money(value: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(value || 0));
}

function getStudentName(student: Student) {
  return [student.first_name, student.middle_name, student.last_name]
    .filter(Boolean)
    .join(" ");
}

function cleanFeeCategory(value: string) {
  return value
    .replace(/^Fee Management\s*-\s*/i, "")
    .replace(/^Fee\s*[-:]\s*/i, "")
    .trim();
}

function isEditableOtherFee(item: FeeBillItem) {
  return (
    !item.fee_category_id &&
    !item.inventory_sale_id &&
    /^Other Fee\s*:/i.test(item.description)
  );
}

function otherFeeDescriptionText(item: FeeBillItem) {
  return item.description.replace(/^Other Fee\s*:\s*/i, "").trim();
}

function paymentMethodLabel(value: string) {
  return (
    PAYMENT_METHODS.find((item) => item.value === value)?.label || value
  );
}

const STUDENT_FEE_INCOME_CODE = "STUDENT_FEES";
const STUDENT_FEE_INCOME_NAMES = new Set([
  "student fees",
  "fee income",
  "student fee income",
  "fees income",
]);

function accountType(account: Account) {
  return account.account_type.trim().toLowerCase();
}

function isIncomeAccount(account: Account) {
  return accountType(account) === "income";
}

function isStudentFeeIncomeAccount(account: Account) {
  if (!account.is_active || !isIncomeAccount(account)) return false;

  const code = account.code?.trim().toLowerCase();
  const name = account.name.trim().toLowerCase();

  return code === STUDENT_FEE_INCOME_CODE.toLowerCase() ||
    STUDENT_FEE_INCOME_NAMES.has(name);
}

function findStudentFeeIncomeAccount(rows: Account[]) {
  return rows.find(isStudentFeeIncomeAccount);
}

function isCashOrBankAccount(account: Account) {
  const type = accountType(account);
  return account.is_active && (type === "cash" || type === "bank");
}

function isOtherIncomeCategoryAccount(account: Account) {
  return (
    account.is_active &&
    !account.is_system &&
    isIncomeAccount(account) &&
    !isStudentFeeIncome({ code: account.code, name: account.name })
  );
}

function getHistoryCategories(row: ReceiptHistoryRow, accounts: Account[]) {
  if (row.receipt_type !== "other_income") {
    return row.fee_categories || [];
  }

  const accountName = String(row.credit_account || "").trim().toLowerCase();
  const incomeAccount = accounts.find(
    (account) =>
      isOtherIncomeCategoryAccount(account) &&
      account.name.trim().toLowerCase() === accountName,
  );

  return incomeAccount ? [incomeAccount.name] : [];
}

function getDisplayedHistoryCategories(
  row: ReceiptHistoryRow,
  categoryFilter: string,
  accounts: Account[],
) {
  const categories = getHistoryCategories(row, accounts);
  return categoryFilter === "all"
    ? categories
    : categories.filter((category) => category === categoryFilter);
}

function getDisplayedHistoryAmount(
  row: ReceiptHistoryRow,
  categoryFilter: string,
  accounts: Account[],
) {
  if (categoryFilter === "all") return Number(row.amount || 0);
  if (row.receipt_type === "other_income") {
    return getHistoryCategories(row, accounts).includes(categoryFilter)
      ? Number(row.amount || 0)
      : 0;
  }
  return (row.fee_category_amounts || [])
    .filter((item) => item.description === categoryFilter)
    .reduce((sum, item) => sum + Number(item.amount || 0), 0);
}


type ReceiptPageProps = {
  mode?: "collect" | "history";
};

export default function ReceiptPage({ mode = "history" }: ReceiptPageProps) {
  const supabase = useMemo(() => createClient(), []);
  const { academicYear } = useAccountingAcademicYear();
  const isCollectMode = mode === "collect";

  const [schoolId, setSchoolId] = useState<string | null>(null);
  const [schoolName, setSchoolName] = useState("School");
  const [schoolLogoUrl, setSchoolLogoUrl] = useState<string | null>(null);
  const [schoolRole, setSchoolRole] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadingBills, setLoadingBills] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [inventoryLoaded, setInventoryLoaded] = useState(false);
  const [loadingInventory, setLoadingInventory] = useState(false);

  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [receiptType, setReceiptType] =
    useState<ReceiptType>("student_fee");

  const [receiptDate, setReceiptDate] = useState(today());
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [collectionType, setCollectionType] = useState<"single" | "split">("single");
  const [cashCollectionAmount, setCashCollectionAmount] = useState("");
  const [bankCollectionAmount, setBankCollectionAmount] = useState("");
  const [cashCollectionAccountId, setCashCollectionAccountId] = useState("");
  const [bankCollectionAccountId, setBankCollectionAccountId] = useState("");
  const [receiveIntoAccountId, setReceiveIntoAccountId] = useState("");
  const [amount, setAmount] = useState("");
  const [manualBillNumber, setManualBillNumber] = useState("");
  const [manualReceiptNumber, setManualReceiptNumber] = useState("");

  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [selectedClassId, setSelectedClassId] = useState("");

  const [sections, setSections] = useState<SectionRow[]>([]);
  const [selectedSectionId, setSelectedSectionId] = useState("");

  const [students, setStudents] = useState<Student[]>([]);
  const [selectedStudentId, setSelectedStudentId] = useState("");

  const [feeBills, setFeeBills] = useState<FeeBill[]>([]);
  const [concessionsByBillId, setConcessionsByBillId] = useState<Record<string, number>>({});
  const [selectedBillId, setSelectedBillId] = useState("");
  const [receiptFeeItems, setReceiptFeeItems] = useState<FeeBillItem[]>([]);
  const [optionalFeeChoices, setOptionalFeeChoices] = useState<Array<{ id: string; categoryId: string; name: string; amount: number; frequency: string }>>([]);
  const [selectedOptionalFeeIds, setSelectedOptionalFeeIds] = useState<string[]>([]);
  const [receiptPaymentLines, setReceiptPaymentLines] = useState<ReceiptPaymentLine[]>([]);
  const [includeInventory, setIncludeInventory] = useState(false);
  const [inventoryItems, setInventoryItems] = useState<InventoryItemRecord[]>([]);
  const [inventoryStock, setInventoryStock] = useState<Record<string, number>>({});
  const [inventoryIssueLines, setInventoryIssueLines] = useState<InventoryIssueLine[]>([{ inventoryItemId: "", quantity: "1" }]);
  const [otherFeeDescription, setOtherFeeDescription] = useState("");
  const [otherFeeAmount, setOtherFeeAmount] = useState("");
  const [editingOtherFeeItemId, setEditingOtherFeeItemId] = useState<string | null>(null);
  const [editingOtherFeeText, setEditingOtherFeeText] = useState("");
  const [feeManagementName, setFeeManagementName] = useState("");
  const [feeManagementAcademicYear, setFeeManagementAcademicYear] = useState("");
  const [feeManagementAmount, setFeeManagementAmount] = useState(0);

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [incomeAccountId, setIncomeAccountId] = useState("");

  const [receivedFrom, setReceivedFrom] = useState("");
  const [particulars, setParticulars] = useState("");

  const [referenceNumber, setReferenceNumber] = useState("");
  const [notes, setNotes] = useState("");

  const [history, setHistory] = useState<ReceiptHistoryRow[]>([]);
  const [historyTypeFilter, setHistoryTypeFilter] = useState<ReceiptType | "all">("all");
  const [historyCategoryFilter, setHistoryCategoryFilter] = useState("all");
  const [historyClassFilter, setHistoryClassFilter] = useState("all");
  const [historySectionFilter, setHistorySectionFilter] = useState("all");
  const [historyFromDate, setHistoryFromDate] = useState(() => {
    return `${today().slice(0, 7)}-01`;
  });
  const [historyToDate, setHistoryToDate] = useState(() => today());

  const [editingId, setEditingId] = useState<string | null>(null);
  const [viewingId, setViewingId] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] =
    useState<ReceiptHistoryRow | null>(null);

  const filteredSections = useMemo(() => {
    if (!selectedClassId) return [];

    return sections.filter(
      (section) => section.class_id === selectedClassId
    );
  }, [sections, selectedClassId]);

  const filteredStudents = useMemo(() => {
    let result = students;

    if (selectedClassId) {
      result = result.filter(
        (student) => student.class_id === selectedClassId
      );
    }

    if (selectedSectionId) {
      result = result.filter(
        (student) => student.section_id === selectedSectionId
      );
    }

    return result;
  }, [students, selectedClassId, selectedSectionId]);

  const selectedClass = useMemo(
    () =>
      classes.find((item) => item.id === selectedClassId) || null,
    [classes, selectedClassId]
  );

  const selectedSection = useMemo(
    () =>
      sections.find((item) => item.id === selectedSectionId) || null,
    [sections, selectedSectionId]
  );

  const selectedStudent = useMemo(
    () =>
      students.find((item) => item.id === selectedStudentId) || null,
    [students, selectedStudentId]
  );

  const selectedBill = useMemo(
    () =>
      feeBills.find((item) => item.id === selectedBillId) || null,
    [feeBills, selectedBillId]
  );

  const selectedBillConcession = useMemo(
    () => (selectedBillId ? Number(concessionsByBillId[selectedBillId] || 0) : 0),
    [concessionsByBillId, selectedBillId]
  );

  const selectedBillNetFee = useMemo(
    () =>
      selectedBill
        ? Math.max(0, Number(selectedBill.total_amount || 0))
        : 0,
    [selectedBill]
  );

  const cashBankAccounts = useMemo(
    () => accounts.filter(isCashOrBankAccount),
    [accounts]
  );

  const cashAccounts = useMemo(
    () =>
      accounts.filter(
        (account) =>
          account.is_active && accountType(account) === "cash"
      ),
    [accounts]
  );
  const bankAccounts = useMemo(
    () =>
      accounts.filter(
        (account) =>
          account.is_active && accountType(account) === "bank"
      ),
    [accounts]
  );
  const cashSplit = Number(cashCollectionAmount || 0);
  const bankSplit = Number(bankCollectionAmount || 0);
  const splitCollectionTotal = cashSplit + bankSplit;

  const incomeAccounts = useMemo(
    () => accounts.filter(isOtherIncomeCategoryAccount),
    [accounts]
  );

  const selectedReceiveAccount = useMemo(
    () =>
      accounts.find(
        (account) => account.id === receiveIntoAccountId
      ) || null,
    [accounts, receiveIntoAccountId]
  );

  const selectedIncomeAccount = useMemo(
    () =>
      accounts.find(
        (account) => account.id === incomeAccountId
      ) || null,
    [accounts, incomeAccountId]
  );

  const incomeAccountOptions = useMemo(() => {
    if (
      !editingId ||
      !selectedIncomeAccount ||
      incomeAccounts.some((account) => account.id === selectedIncomeAccount.id)
    ) {
      return incomeAccounts;
    }

    return [...incomeAccounts, selectedIncomeAccount];
  }, [editingId, incomeAccounts, selectedIncomeAccount]);

  const numericAmount = Number(amount || 0);
  const receiptPaymentTotal = useMemo(
    () => receiptPaymentLines.reduce((sum, line) => sum + Math.max(Number(line.amount || 0), 0), 0),
    [receiptPaymentLines],
  );

  async function loadAccounts(currentSchoolId: string) {
    const { data, error } = await supabase
      .from("accounts")
      .select(
        `
          id,
          school_id,
          code,
          name,
          account_type,
          opening_balance,
          is_system,
          is_active
        `
      )
      .eq("school_id", currentSchoolId)
      .eq("is_active", true)
      .order("account_type")
      .order("name");

    if (error) throw new Error(error.message);

    const rows = (data || []) as Account[];
    setAccounts(rows);

    const mainCash =
      rows.find(
        (account) =>
          accountType(account) === "cash" &&
          account.name.toLowerCase().includes("main cash")
      ) ||
      rows.find((account) => accountType(account) === "cash");

    if (mainCash) {
      setReceiveIntoAccountId(mainCash.id);
    }

    const feeIncome = findStudentFeeIncomeAccount(rows);

    if (feeIncome) {
      setIncomeAccountId(feeIncome.id);
    } else {
      setIncomeAccountId("");
    }
  }

  async function loadClasses(currentSchoolId: string) {
    const { data, error } = await supabase
      .from("classes")
      .select(
        `
          id,
          school_id,
          name,
          display_order
        `
      )
      .eq("school_id", currentSchoolId)
      .order("display_order", { ascending: true })
      .order("name");

    if (error) throw new Error(error.message);

    setClasses((data || []) as ClassRow[]);
  }

  async function loadSections(currentSchoolId: string) {
    const { data, error } = await supabase
      .from("sections")
      .select(
        `
          id,
          school_id,
          class_id,
          name
        `
      )
      .eq("school_id", currentSchoolId)
      .order("name");

    if (error) throw new Error(error.message);

    setSections((data || []) as SectionRow[]);
  }

  async function loadStudents(currentSchoolId: string) {
    const { data, error } = await supabase
      .from("students")
      .select(
        `
          id,
          school_id,
          admission_no,
          roll_no,
          first_name,
          middle_name,
          last_name,
          class_id,
          section_id,
          status
        `
      )
      .eq("school_id", currentSchoolId)
      .eq("status", "active")
      .order("first_name")
      .order("last_name");

    if (error) throw new Error(error.message);

    setStudents((data || []) as Student[]);
  }

  async function loadReceiptFeeItems(billId: string, excludePaymentId?: string) {
    if (!schoolId || !billId) {
      setReceiptFeeItems([]);
      setReceiptPaymentLines([]);
      return [];
    }

    const { data: itemData, error: itemError } = await supabase
      .from("fee_bill_items")
      .select("id, school_id, bill_id, fee_category_id, description, amount, discount, net_amount, inventory_sale_id")
      .eq("school_id", schoolId)
      .eq("bill_id", billId)
      .order("created_at", { ascending: true });

    if (itemError) throw new Error(`Unable to load fee categories: ${itemError.message}`);

    const itemIds = (itemData || []).map((item) => item.id as string);
    let allocationData: Array<{ fee_bill_item_id: string | null; amount: number; payment_id: string }> = [];

    if (itemIds.length > 0) {
      let query = supabase
        .from("fee_payment_allocations")
        .select("fee_bill_item_id, amount, payment_id")
        .eq("school_id", schoolId)
        .eq("bill_id", billId)
        .in("fee_bill_item_id", itemIds);

      if (excludePaymentId) query = query.neq("payment_id", excludePaymentId);

      const { data, error } = await query;
      if (error) throw new Error(`Unable to load fee payment allocations: ${error.message}`);
      allocationData = (data || []) as typeof allocationData;
    }

    const paidByItem = new Map<string, number>();
    for (const allocation of allocationData) {
      if (!allocation.fee_bill_item_id) continue;
      paidByItem.set(
        allocation.fee_bill_item_id,
        (paidByItem.get(allocation.fee_bill_item_id) || 0) + Number(allocation.amount || 0),
      );
    }

    const items = (itemData || []).map((item) => {
      const gross = Number(item.amount || 0);
      const net = Number(item.net_amount ?? gross);
      const balance = Math.max(net - (paidByItem.get(item.id) || 0), 0);
      return {
        ...(item as any),
        fee_category_id: item.fee_category_id || null,
        amount: gross,
        discount: Number(item.discount || 0),
        net_amount: net,
        balance,
        description: cleanFeeCategory(item.description || "Fee"),
      } as FeeBillItem;
    });

    setReceiptFeeItems(items);
    return items;
  }

  async function saveOtherFeeDescription(item: FeeBillItem) {
    const description = editingOtherFeeText.trim();
    if (!isEditableOtherFee(item) || !description) {
      setError("Enter a description for this Other Fee.");
      return;
    }

    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const { data: updatedItem, error: updateError } = await supabase
        .from("fee_bill_items")
        .update({ description: `Other Fee: ${description}` })
        .eq("school_id", item.school_id)
        .eq("bill_id", item.bill_id)
        .eq("id", item.id)
        .is("fee_category_id", null)
        .is("inventory_sale_id", null)
        .select("id")
        .maybeSingle();

      if (updateError) throw new Error(updateError.message);
      if (!updatedItem) throw new Error("Other Fee was not updated. Check your permission to edit this bill.");

      await loadReceiptFeeItems(item.bill_id);
      setEditingOtherFeeItemId(null);
      setEditingOtherFeeText("");
      setSuccess("Other Fee description updated.");
    } catch (err: any) {
      setError(err?.message || "Unable to update Other Fee description.");
    } finally {
      setSaving(false);
    }
  }

  async function loadStudentBills(studentId: string) {
    if (!schoolId || !studentId) {
      setFeeBills([]);
      setConcessionsByBillId({});
      setSelectedBillId("");
      setReceiptFeeItems([]);
      setReceiptPaymentLines([]);
      setFeeManagementName("");
      setFeeManagementAcademicYear("");
      setFeeManagementAmount(0);
      return;
    }

    setFeeBills([]);
    setConcessionsByBillId({});
    setSelectedBillId("");
    setReceiptFeeItems([]);
    setReceiptPaymentLines([]);
    setFeeManagementName("");
    setFeeManagementAcademicYear("");
    setFeeManagementAmount(0);

    try {
      setLoadingBills(true);
      setError("");

      /*
       * FEE MANAGEMENT IS THE SOURCE OF TRUTH.
       *
       * For a new Student Fee receipt we do NOT show every historical
       * fee_bills row. We first resolve:
       *   1. the school's current academic year
       *   2. the active Fee Management structure for the student's class
       *   3. the fee bill directly linked to that structure
       *
       * Only the newest outstanding linked bill is shown.
       * Old/duplicate/unrelated fee bills therefore disappear from this
       * selector without deleting historical database records.
       */

      const [studentResult, academicYearResult] = await Promise.all([
        supabase
          .from("students")
          .select("id, school_id, class_id")
          .eq("id", studentId)
          .eq("school_id", schoolId)
          .maybeSingle(),
        supabase
          .from("academic_years")
          .select("id, name, start_date, end_date, is_current")
          .eq("school_id", schoolId)
          .eq("is_current", true)
          .order("start_date", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);
      const { data: student, error: studentError } = studentResult;
      const { data: academicYear, error: academicYearError } = academicYearResult;

      if (studentError) throw new Error(studentError.message);
      if (!student) throw new Error("Selected student was not found in your school.");
      if (!student.class_id) {
        throw new Error("This student has no class assigned. Assign a class before collecting fees.");
      }

      if (academicYearError) {
        throw new Error(
          `Unable to load current academic year: ${academicYearError.message}`,
        );
      }

      if (!academicYear) {
        throw new Error(
          "No current academic year is configured for this school.",
        );
      }

      const { data: structure, error: structureError } = await supabase
        .from("fee_structures")
        .select("id, name, academic_year_id, class_id, active")
        .eq("school_id", schoolId)
        .eq("academic_year_id", academicYear.id)
        .eq("class_id", student.class_id)
        .eq("active", true)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (structureError) {
        throw new Error(
          `Unable to load Fee Management structure: ${structureError.message}`,
        );
      }

      if (!structure) {
        setFeeBills([]);
        setConcessionsByBillId({});
        setSelectedBillId("");
        setFeeManagementName("");
        setFeeManagementAcademicYear(academicYear.name);
        setFeeManagementAmount(0);
        throw new Error(
          "No active Fee Management structure is assigned to this student's class for the current academic year.",
        );
      }

      const [structureItemsResult, structureBillItemsResult] = await Promise.all([
        supabase
          .from("fee_structure_items")
          .select("id, fee_category_id, amount, frequency, mandatory")
          .eq("school_id", schoolId)
          .eq("fee_structure_id", structure.id),
        supabase
          .from("fee_bill_items")
          .select("bill_id")
          .eq("school_id", schoolId)
          .eq("fee_structure_id", structure.id),
        ensureCarryForwardRecords(supabase, schoolId, studentId, academicYear.id),
      ]);
      const { data: structureItems, error: structureItemsError } = structureItemsResult;
      const { data: structureBillItems, error: structureBillItemsError } = structureBillItemsResult;

      if (structureItemsError) {
        throw new Error(
          `Unable to load Fee Management fee items: ${structureItemsError.message}`,
        );
      }

      /*
       * IMPORTANT:
       * This must match Student Fees exactly.
       * Mandatory Fee Management items are included automatically.
       * Optional items are NOT included unless the student assignment
       * explicitly selected them.
       */
      const mandatoryStructureAmount = (structureItems || [])
        .filter((item) => Boolean(item.mandatory))
        .reduce(
          (total, item) => total + Math.max(Number(item.amount || 0), 0),
          0,
        );
      const optionalItems = (structureItems || []).filter((item) => !Boolean(item.mandatory) && Boolean(item.fee_category_id));
      const [optionalCategoriesResult, pendingCarryForwardsResult] = await Promise.all([
        optionalItems.length
          ? supabase
              .from("fee_categories")
              .select("id, name")
              .eq("school_id", schoolId)
              .in("id", optionalItems.map((item) => item.fee_category_id).filter(Boolean))
          : Promise.resolve({ data: [], error: null }),
        supabase
          .from("fee_carry_forwards")
          .select("id, source_bill_id, to_academic_year_id, amount, status")
          .eq("school_id", schoolId)
          .eq("student_id", studentId)
          .eq("to_academic_year_id", academicYear.id)
          .eq("status", "pending"),
      ]);
      const { data: optionalCategories, error: optionalCategoriesError } = optionalCategoriesResult;
      if (optionalCategoriesError) throw new Error(optionalCategoriesError.message);
      const categoryNames = new Map((optionalCategories || []).map((category) => [category.id, category.name]));
      setOptionalFeeChoices(optionalItems.map((item) => ({
        id: item.id, categoryId: item.fee_category_id!, name: categoryNames.get(item.fee_category_id!) || "Optional fee",
        amount: Number(item.amount || 0), frequency: item.frequency || "annual",
      })));
      setSelectedOptionalFeeIds([]);

      // Unpaid fees from earlier years become carry-forward records for this
      // year (Tuition 1000, Bus 1000, ...). Idempotent.
      /*
       * Pending previous-year carry-forward is part of the student's
       * current fee position in Student Fees.
       */
      const { data: pendingCarryForwards, error: carryForwardError } = pendingCarryForwardsResult;

      if (carryForwardError) {
        throw new Error(
          `Unable to load previous-year carry-forward: ${carryForwardError.message}`,
        );
      }

      const carryForwardAmount = (pendingCarryForwards || []).reduce(
        (total, record) => total + Math.max(Number(record.amount || 0), 0),
        0,
      );

      const currentFeeManagementAmount =
        mandatoryStructureAmount + carryForwardAmount;

      /*
       * Direct linkage:
       * fee_bill_items.fee_structure_id -> fee_structures.id
       */
      if (structureBillItemsError) {
        throw new Error(
          `Unable to link fee bills to Fee Management: ${structureBillItemsError.message}`,
        );
      }

      const structureBillIds = Array.from(
        new Set(
          (structureBillItems || [])
            .map((row) => row.bill_id as string)
            .filter(Boolean),
        ),
      );

      let bills: FeeBill[] = [];

      // Put pending previous-year dues on this year's bill as separate
      // "Tuition Fee - 2025-2026" style lines so they appear in the payment
      // category dropdown and in the outstanding total.
      if (structureBillIds.length > 0) {
        const { data: yearBill } = await supabase
          .from("fee_bills")
          .select("id")
          .eq("school_id", schoolId)
          .eq("student_id", studentId)
          .eq("academic_year_id", academicYear.id)
          .neq("status", "cancelled")
          .in("id", structureBillIds)
          .limit(1)
          .maybeSingle();
        if (yearBill?.id) {
          await applyCarryForwardToBill(supabase, schoolId, studentId, academicYear.id, yearBill.id as string);
        }
      }

      if (structureBillIds.length > 0) {
        const { data: billData, error: billError } = await supabase
          .from("fee_bills")
          .select(
            `
              id,
              school_id,
              student_id,
              academic_year_id,
              bill_number,
              bill_date,
              due_date,
              status,
              subtotal,
              discount,
              late_fee,
              total_amount,
              paid_amount,
              balance_amount,
              notes
            `,
          )
          .eq("school_id", schoolId)
          .eq("student_id", studentId)
          .eq("academic_year_id", academicYear.id)
          .in("id", structureBillIds)
          .gt("balance_amount", 0)
          .order("bill_date", { ascending: false })
          .limit(1);

        if (billError) throw new Error(billError.message);

        bills = (billData || []) as FeeBill[];
      }

      setFeeBills(bills);
      setSelectedBillId(bills[0]?.id || "");
      setManualBillNumber(bills[0]?.bill_number || "");
      setFeeManagementName(structure.name);
      setFeeManagementAcademicYear(academicYear.name);
      setFeeManagementAmount(currentFeeManagementAmount);
      if (bills[0]) {
        const [items, concessionsResult] = await Promise.all([
          loadReceiptFeeItems(bills[0].id),
          supabase
            .from("fee_concessions")
            .select("id, school_id, student_id, bill_id, concession_type, percentage, amount, reason")
            .eq("school_id", schoolId)
            .eq("student_id", studentId)
            .in("bill_id", [bills[0].id]),
        ]);
        if (concessionsResult.error) throw new Error(concessionsResult.error.message);
        const firstAvailable = items.find((item) => item.balance > 0);
        setReceiptPaymentLines(
          firstAvailable ? [{ feeBillItemId: firstAvailable.id, amount: "" }] : [],
        );
        const totals: Record<string, number> = {};
        ((concessionsResult.data || []) as FeeConcession[]).forEach((item) => {
          totals[item.bill_id] = (totals[item.bill_id] || 0) + Number(item.amount || 0);
        });
        setConcessionsByBillId(totals);
      } else {
        setReceiptFeeItems([]);
        setReceiptPaymentLines([]);
        setConcessionsByBillId({});
      }

      setAmount("");
    } catch (err: any) {
      setFeeBills([]);
      setReceiptFeeItems([]);
      setReceiptPaymentLines([]);
      setConcessionsByBillId({});
      setSelectedBillId("");
      setAmount("");
      setError(err?.message || "Unable to load Fee Management fees.");
    } finally {
      setLoadingBills(false);
    }
  }

  async function addSelectedOptionalFees() {
    const bill = feeBills[0];
    if (!schoolId || !bill || selectedOptionalFeeIds.length === 0) return;
    setSaving(true); setError(""); setSuccess("");
    try {
      const selected = optionalFeeChoices.filter((item) => selectedOptionalFeeIds.includes(item.id));
      const existingCategories = new Set(receiptFeeItems.map((item) => item.fee_category_id));
      const fresh = selected.filter((item) => !existingCategories.has(item.categoryId));
      if (!fresh.length) throw new Error("Selected optional fees are already on this bill.");
      const rows = fresh.map((item) => {
        const multiplier: Record<string, number> = { one_time: 1, annual: 1, monthly: 12, quarterly: 4, half_yearly: 2 };
        const amount = Math.max(item.amount, 0) * (multiplier[item.frequency] || 1);
        return { school_id: schoolId, bill_id: bill.id, fee_structure_id: null, fee_category_id: item.categoryId,
          description: item.name, fee_type: item.frequency, amount, discount: 0, net_amount: amount };
      });
      const { error: insertError } = await supabase.from("fee_bill_items").insert(rows);
      if (insertError) throw new Error(insertError.message);
      const { error: recalcError } = await supabase.rpc("recalculate_fee_bill", { p_bill_id: bill.id });
      if (recalcError) throw new Error(recalcError.message);
      setSuccess("Optional fee added to this student’s bill. Outstanding balance recalculated.");
      setSelectedOptionalFeeIds([]);
      await loadStudentBills(selectedStudentId);
    } catch (err: any) { setError(err?.message || "Unable to add optional fees."); }
    finally { setSaving(false); }
  }

  async function loadHistory(currentSchoolId: string) {
    const { data, error } = await supabase.rpc("get_receipt_history", {
      p_school_id: currentSchoolId,
    });

    if (error) throw new Error(error.message);

    let rows = (data || []) as ReceiptHistoryRow[];

    // Apply date filter BEFORE enrichment so we don't fetch related
    // data (students, bills, allocations, classes, sections) for receipts
    // outside the selected date range.
    if (historyFromDate) {
      rows = rows.filter(
        (row) => String(row.transaction_date || "").slice(0, 10) >= historyFromDate,
      );
    }
    if (historyToDate) {
      rows = rows.filter(
        (row) => String(row.transaction_date || "").slice(0, 10) <= historyToDate,
      );
    }

    const paymentIds = rows
      .filter((row) => row.receipt_type === "student_fee" && row.reference_id)
      .map((row) => row.reference_id as string);

    if (paymentIds.length === 0) {
      setHistory(
        rows
          .map((row) => ({
            ...row,
            cash_amount: Number(row.cash_amount || 0),
            bank_amount: Number(row.bank_amount || 0),
          }))
          .sort(sortReceiptsByNumber),
      );
      return;
    }

    const { data: paymentData, error: paymentError } = await inBatches(
      paymentIds,
      (batch) =>
        supabase
          .from("fee_payments")
          .select("id, student_id, receipt_number, manual_bill_number, bill_id, amount, payment_method")
          .eq("school_id", currentSchoolId)
          .in("id", batch),
    );

    if (paymentError) throw new Error(paymentError?.message || "Failed to fetch payment data");

    const payments = (paymentData || []) as Array<{
      id: string;
      student_id: string;
      receipt_number: string;
      manual_bill_number: string | null;
      bill_id: string | null;
      amount: number;
      payment_method: string;
    }>;
    const splitResult = await inBatches(
      paymentIds,
      (batch) =>
        supabase
          .from("fee_payment_splits")
          .select("payment_id, payment_mode, amount")
          .eq("school_id", currentSchoolId)
          .in("payment_id", batch),
    );
    if (splitResult.error) throw new Error(splitResult.error.message || "Failed to fetch payment split data");

    const paymentSplits = new Map<string, Array<{ payment_mode: string; amount: number }>>();
    for (const split of splitResult.data || []) {
      const current = paymentSplits.get(split.payment_id) || [];
      current.push({ payment_mode: split.payment_mode, amount: Number(split.amount || 0) });
      paymentSplits.set(split.payment_id, current);
    }

    const billIds = Array.from(new Set(payments.map((payment) => payment.bill_id).filter(Boolean) as string[]));
    const studentIds = Array.from(
      new Set(payments.map((payment) => payment.student_id).filter(Boolean) as string[]),
    );

    const billNumberMap = new Map<string, string>();
    const billYearMap = new Map<string, string | null>();
    let itemData: Array<{ id: string; description: string }> = [];
    const studentMap = new Map<string, Student>();
    let yearRanges: Array<{ id: string; name: string; start_date: string; end_date: string }> = [];

    // ========================================================================
    // Step 2 — parallel independent loads (all depend only on fee_payments)
    // ========================================================================
    const [
      feeBillsResult,
      allocationResult,
      studentResult,
      yearResult,
    ] = await Promise.all([
      billIds.length > 0
        ? inBatches(
            billIds,
            (batch) =>
              supabase
                .from("fee_bills")
                .select("id, bill_number, academic_year_id")
                .eq("school_id", currentSchoolId)
                .in("id", batch),
          )
        : Promise.resolve({ data: null, error: null } as { data: any[] | null; error: any }),

      inBatches(
        paymentIds,
        (batch) =>
          supabase
            .from("fee_payment_allocations")
            .select("payment_id, fee_bill_item_id, amount")
            .eq("school_id", currentSchoolId)
            .in("payment_id", batch),
      ),

      studentIds.length > 0
        ? inBatches(
            studentIds,
            (batch) =>
              supabase
                .from("students")
                .select("id, school_id, admission_no, roll_no, first_name, middle_name, last_name, class_id, section_id, status")
                .eq("school_id", currentSchoolId)
                .in("id", batch),
          )
        : Promise.resolve({ data: null, error: null } as { data: any[] | null; error: any }),

      supabase
        .from("academic_years")
        .select("id, name, start_date, end_date")
        .eq("school_id", currentSchoolId),
    ]);

    if (feeBillsResult.error) throw new Error(feeBillsResult.error?.message || "Failed to fetch bill data");
    for (const bill of feeBillsResult.data || []) {
      billNumberMap.set(bill.id, bill.bill_number);
      billYearMap.set(bill.id, bill.academic_year_id || null);
    }

    if (allocationResult.error) throw new Error(allocationResult.error?.message || "Failed to fetch allocation data");

    const allocationData = allocationResult.data || [];
    const itemIds = Array.from(new Set(allocationData.map((item) => item.fee_bill_item_id).filter(Boolean) as string[]));

    if (studentResult.error) throw new Error(studentResult.error?.message || "Failed to fetch student data");
    for (const student of (studentResult.data || []) as Student[]) {
      studentMap.set(student.id, student);
    }

    yearRanges = yearResult.data || [];

    // ========================================================================
    // Step 3 — parallel loads that depend on step-2 results
    // ========================================================================
    const [itemsResult, classResult, sectionResult, enrollmentResult] = await Promise.all([
      itemIds.length > 0
        ? inBatches(
            itemIds,
            (batch) =>
              supabase
                .from("fee_bill_items")
                .select("id, description")
                .eq("school_id", currentSchoolId)
                .in("id", batch),
          )
        : Promise.resolve({ data: null, error: null } as { data: any[] | null; error: any }),

      (() => {
        const ids = Array.from(
          new Set(
            Array.from(studentMap.values())
              .map((student) => student.class_id)
              .filter(Boolean) as string[],
          ),
        );
        if (ids.length === 0) return Promise.resolve({ data: null, error: null } as { data: any[] | null; error: any });
        return supabase.from("classes").select("id, name").eq("school_id", currentSchoolId).in("id", ids);
      })(),

      (() => {
        const ids = Array.from(
          new Set(
            Array.from(studentMap.values())
              .map((student) => student.section_id)
              .filter(Boolean) as string[],
          ),
        );
        if (ids.length === 0) return Promise.resolve({ data: null, error: null } as { data: any[] | null; error: any });
        return supabase.from("sections").select("id, name").eq("school_id", currentSchoolId).in("id", ids);
      })(),

      loadEnrollmentLabels(supabase, currentSchoolId, Array.from(studentMap.keys())),
    ]);

    if (itemsResult.error) throw new Error(itemsResult.error?.message || "Failed to fetch fee bill items");
    itemData = (itemsResult.data || []) as Array<{ id: string; description: string }>;

    if (classResult.error) throw new Error(classResult.error?.message);
    const classMap = new Map<string, string>();
    for (const item of classResult.data || []) classMap.set(item.id, item.name);

    if (sectionResult.error) throw new Error(sectionResult.error?.message);
    const sectionMap = new Map<string, string>();
    for (const item of sectionResult.data || []) sectionMap.set(item.id, item.name);

    const dateEnrollmentLabels = enrollmentResult;

    // Class/section the student had in the academic year of each bill, so a
    // 2025-2026 receipt keeps showing Class 1 after promotion to Class 2.
    const billClassLabels = await loadBillClassLabels(
      supabase,
      currentSchoolId,
      payments
        .filter((payment) => payment.bill_id && payment.student_id)
        .map((payment) => ({
          id: payment.bill_id as string,
          student_id: payment.student_id,
          academic_year_id: billYearMap.get(payment.bill_id as string) || null,
        })),
    );

    // ========================================================================
    // Step 4 — build category maps (synchronous, depends on step-3 items)
    // ========================================================================
    const itemMap = new Map(itemData.map((item) => [item.id, cleanFeeCategory(item.description)]));
    const paymentMap = new Map(payments.map((payment) => [payment.id, payment]));
    const paymentCategoryMap = new Map<string, string[]>();
    const paymentCategoryAmountMap = new Map<string, Map<string, number>>();

    for (const allocation of allocationData) {
      if (!allocation.fee_bill_item_id) continue;

      const description = itemMap.get(allocation.fee_bill_item_id);
      if (!description) continue;

      const current = paymentCategoryMap.get(allocation.payment_id) || [];
      if (!current.includes(description)) current.push(description);
      paymentCategoryMap.set(allocation.payment_id, current);
      const amountMap = paymentCategoryAmountMap.get(allocation.payment_id) || new Map<string, number>();
      amountMap.set(description, (amountMap.get(description) || 0) + Number(allocation.amount || 0));
      paymentCategoryAmountMap.set(allocation.payment_id, amountMap);
    }

    const enriched = rows.map((row) => {
      const paidOn = String(row.transaction_date || "").slice(0, 10);
      const paidYear = (yearRanges || []).find(
        (year) => paidOn >= String(year.start_date) && paidOn <= String(year.end_date),
      );
      if (row.receipt_type !== "student_fee" || !row.reference_id) {
        return { ...row, academic_year_id: paidYear?.id || null };
      }

      const payment = paymentMap.get(row.reference_id);
      const splits = payment ? paymentSplits.get(payment.id) : undefined;
      let cashAmount = Number(row.cash_amount || 0);
      let bankAmount = Number(row.bank_amount || 0);
      if (payment && splits?.length) {
        cashAmount = splits.reduce(
          (sum, split) => sum + (split.payment_mode.trim().toLowerCase() === "cash" ? split.amount : 0),
          0,
        );
        bankAmount = splits.reduce(
          (sum, split) => sum + (split.payment_mode.trim().toLowerCase() === "cash" ? 0 : split.amount),
          0,
        );
      } else if (payment) {
        const paymentMode = payment.payment_method.trim().toLowerCase();
        if (paymentMode === "cash") {
          cashAmount = Number(payment.amount || 0);
          bankAmount = 0;
        } else if (["bank_transfer", "upi", "card", "cheque", "online"].includes(paymentMode)) {
          cashAmount = 0;
          bankAmount = Number(payment.amount || 0);
        }
      }

      const categories = payment
        ? paymentCategoryMap.get(payment.id) || []
        : [];
      const student = payment?.student_id
        ? studentMap.get(payment.student_id)
        : undefined;
      const studentName = student ? getStudentName(student) : "Student";
      let enrollment = payment?.bill_id ? billClassLabels.get(payment.bill_id) : undefined;
      if (!enrollment && payment?.student_id) {
        if (paidYear) enrollment = dateEnrollmentLabels.get(enrollmentKey(payment.student_id, paidYear.id));
      }
      const academicYearId = payment?.bill_id
        ? billYearMap.get(payment.bill_id) || paidYear?.id || null
        : paidYear?.id || null;
      const className = enrollment?.className
        ? enrollment.className
        : student?.class_id
          ? classMap.get(student.class_id) || "Class"
          : "Class";
      const sectionName = enrollment
        ? enrollment.sectionName
        : student?.section_id
          ? sectionMap.get(student.section_id) || ""
          : "";

      const categoryAmounts = payment ? paymentCategoryAmountMap.get(payment.id) : undefined;
      const feeCategoryAmounts = categories.map((description) => ({
        description,
        amount: Number(categoryAmounts?.get(description) || 0),
      }));
      const particulars = [studentName, className].filter(Boolean).join(" • ");

      return {
        ...row,
        transaction_number: payment?.receipt_number || row.transaction_number,
        cash_amount: cashAmount,
        bank_amount: bankAmount,
        manual_bill_number: payment?.manual_bill_number || (payment?.bill_id ? billNumberMap.get(payment.bill_id) || null : null),
        fee_categories: categories,
        fee_category_amounts: feeCategoryAmounts,
        student_name: studentName,
        class_name: className,
        section_name: sectionName || null,
        academic_year_name: enrollment?.academicYearName || null,
        academic_year_id: academicYearId,
        description: particulars || row.description,
      };
    });

    enriched.sort(sortReceiptsByNumber);
    setHistory(enriched);
  }

  const historyCategories = useMemo(() => {
    const values = history
      .filter((row) => historyTypeFilter === "all" || row.receipt_type === historyTypeFilter)
      .flatMap((row) => getHistoryCategories(row, accounts));
    return Array.from(new Set(values)).sort((a, b) => a.localeCompare(b));
  }, [accounts, history, historyTypeFilter]);

  const filteredHistory = useMemo(() => {
    return history
      .filter((row) => {
        const typeMatches = historyTypeFilter === "all" || row.receipt_type === historyTypeFilter;
        const categoryMatches = historyCategoryFilter === "all" || getHistoryCategories(row, accounts).includes(historyCategoryFilter);
        const classMatches = historyClassFilter === "all" || row.class_name === classes.find((item) => item.id === historyClassFilter)?.name;
        const sectionMatches = historySectionFilter === "all" || row.section_name === sections.find((item) => item.id === historySectionFilter)?.name;
        const academicYearMatches = !academicYear?.id || (
          row.academic_year_id
            ? row.academic_year_id === academicYear.id
            : Boolean(academicYear.start_date && academicYear.end_date && row.transaction_date >= academicYear.start_date && row.transaction_date <= academicYear.end_date)
        );
        const fromMatches = !historyFromDate || row.transaction_date >= historyFromDate;
        const toMatches = !historyToDate || row.transaction_date <= historyToDate;
        return academicYearMatches && typeMatches && categoryMatches && classMatches && sectionMatches && fromMatches && toMatches;
      });
  }, [history, accounts, academicYear, historyTypeFilter, historyCategoryFilter, historyClassFilter, historySectionFilter, classes, sections, historyFromDate, historyToDate]);

  const historySections = useMemo(() => sections.filter((item) => historyClassFilter === "all" || item.class_id === historyClassFilter), [sections, historyClassFilter]);

  const historyCategoryColumnLabel =
    historyTypeFilter === "other_income"
      ? "Income Category"
      : historyTypeFilter === "student_fee"
        ? "Fee Categories Paid"
        : "Categories";

  const filteredHistoryTotal = useMemo(
    () =>
      filteredHistory.reduce(
        (sum, row) => sum + getDisplayedHistoryAmount(row, historyCategoryFilter, accounts),
        0,
      ),
    [filteredHistory, historyCategoryFilter, accounts],
  );

  const historyDateRangeLabel = useMemo(() => {
    if (historyFromDate && historyToDate) {
      return `${historyFromDate} to ${historyToDate}`;
    }
    if (historyFromDate) return `From ${historyFromDate}`;
    if (historyToDate) return `Up to ${historyToDate}`;
    return "All dates";
  }, [historyFromDate, historyToDate]);

  function exportHistoryExcel() {
    if (filteredHistory.length === 0) {
      setError("No receipt history available for the selected filters.");
      return;
    }

    const rows = filteredHistory.map((row) => ({
      Date: row.transaction_date,
      "Receipt No.": formatReceiptNumber(row),
      "Bill No.": row.manual_bill_number || "",
      Student: row.student_name || "",
      Class: row.class_name || "",
      [historyCategoryColumnLabel]: getDisplayedHistoryCategories(row, historyCategoryFilter, accounts).join(", "),
      Debit: row.debit_account || "",
      Credit: row.credit_account || "",
      Cash: Number(row.cash_amount || 0),
      Bank: Number(row.bank_amount || 0),
      Amount: getDisplayedHistoryAmount(row, historyCategoryFilter, accounts),
    }));

    const totalCash = filteredHistory.reduce(
      (sum, row) => sum + Number(row.cash_amount || 0),
      0,
    );
    const totalBank = filteredHistory.reduce(
      (sum, row) => sum + Number(row.bank_amount || 0),
      0,
    );
    const totalAmount = filteredHistory.reduce(
      (sum, row) => sum + getDisplayedHistoryAmount(row, historyCategoryFilter, accounts),
      0,
    );

    if (rows.length === 0) {
      setError("No receipt history available for the selected filters.");
      return;
    }

    const sheetData = [
      {
        Date: "Date",
        "Receipt No.": "Receipt No.",
        "Bill No.": "Bill No.",
        Student: "Student",
        Class: "Class",
        [historyCategoryColumnLabel]: historyCategoryColumnLabel,
        Debit: "Debit",
        Credit: "Credit",
        Cash: "Cash",
        Bank: "Bank",
        Amount: "Amount",
      },
      ...rows,
      {},
      {
        "Receipt No.": "Total",
        Cash: totalCash,
        Bank: totalBank,
        Amount: totalAmount,
      },
    ];

    const worksheet = XLSX.utils.json_to_sheet(sheetData, { skipHeader: true });

    worksheet["!cols"] = [
      { wch: 14 },
      { wch: 16 },
      { wch: 16 },
      { wch: 22 },
      { wch: 18 },
      { wch: 26 },
      { wch: 14 },
      { wch: 14 },
      { wch: 12 },
      { wch: 12 },
      { wch: 14 },
    ];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Receipt History");

    XLSX.writeFile(
      workbook,
      `receipt-history-${historyFromDate || "all"}-${historyToDate || "all"}.xlsx`,
    );
  }

  function exportHistoryPDF() {
    if (filteredHistory.length === 0) {
      setError("No receipt history available for the selected filters.");
      return;
    }

    const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4", compress: true });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const left = 10;
    let y = 12;

    const title = historyCategoryFilter === "all"
      ? "Receipt History"
      : `Receipt History — ${historyCategoryFilter}`;

    pdf.setFontSize(14);
    pdf.setFont("helvetica", "bold");
    pdf.text(title, left, y);
    y += 6;
    pdf.setFontSize(8);
    pdf.setFont("helvetica", "normal");
    pdf.text(
      `Date: ${historyFromDate || "All"} to ${historyToDate || "All"} | Receipts: ${filteredHistory.length}`,
      left,
      y,
    );
    y += 7;

    const columns = [
      { label: "Date", x: 10, width: 23 },
      { label: "Receipt", x: 33, width: 27 },
      { label: "Bill", x: 60, width: 35 },
      { label: "Student / Class", x: 95, width: 42 },
      { label: "Category", x: 137, width: 43 },
      { label: "Debit", x: 180, width: 27 },
      { label: "Credit", x: 207, width: 28 },
      { label: "Amount", x: 235, width: 42 },
    ];

    const drawHeader = () => {
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(7);
      columns.forEach((column) => pdf.text(column.label, column.x, y));
      y += 4;
      pdf.setDrawColor(160);
      pdf.line(left, y, pageWidth - left, y);
      y += 5;
      pdf.setFont("helvetica", "normal");
    };

    drawHeader();

    const wrap = (text: string, width: number) =>
      pdf.splitTextToSize(text || "—", width) as string[];

    for (const row of filteredHistory) {
      const categories = getDisplayedHistoryCategories(row, historyCategoryFilter, accounts).join(", ") || "—";
      const studentClass = [row.student_name, row.class_name].filter(Boolean).join(" • ") || "—";
      const cells = [
        row.transaction_date || "—",
        row.transaction_number || row.id.slice(0, 8),
        row.manual_bill_number || "—",
        studentClass,
        categories,
        row.debit_account || "—",
        row.credit_account || "—",
        money(getDisplayedHistoryAmount(row, historyCategoryFilter, accounts)),
      ].map((value, index) => wrap(String(value), columns[index].width));

      const rowHeight = Math.max(...cells.map((cell) => cell.length), 1) * 3.4;
      if (y + rowHeight > pageHeight - 10) {
        pdf.addPage();
        y = 12;
        pdf.setFontSize(10);
        pdf.setFont("helvetica", "bold");
        pdf.text(title, left, y);
        y += 7;
        drawHeader();
      }

      pdf.setFontSize(6.5);
      cells.forEach((lines, index) => {
        lines.forEach((line, lineIndex) => pdf.text(line, columns[index].x, y + lineIndex * 3.4));
      });
      y += rowHeight + 2;
      pdf.setDrawColor(220);
      pdf.line(left, y - 1, pageWidth - left, y - 1);
    }

    pdf.save(`receipt-history-${historyCategoryFilter === "all" ? "all" : historyCategoryFilter}-${historyFromDate || "all"}-${historyToDate || "all"}.pdf`);
  }

  async function loadInventoryForCollection() {
    if (!schoolId || inventoryLoaded || loadingInventory) return;

    try {
      setLoadingInventory(true);
      const [inventoryRows, stockRows] = await Promise.all([
        listInventoryItems(supabase, schoolId),
        getStockSummary(supabase, schoolId),
      ]);
      setInventoryItems(inventoryRows.filter((item) => item.is_active));
      setInventoryStock(
        Object.fromEntries(stockRows.map((item) => [item.id, item.closingQuantity])),
      );
      setInventoryLoaded(true);
    } catch (err: unknown) {
      setIncludeInventory(false);
      setError(err instanceof Error ? err.message : "Unable to load inventory items.");
    } finally {
      setLoadingInventory(false);
    }
  }

  async function loadPage() {
    try {
      setLoading(true);
      setError("");

      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) throw userError;
      if (!user) throw new Error("Please sign in again.");

      const { data: membership, error: membershipError } =
        await supabase
          .from("school_users")
          .select("role")
          .eq("user_id", user.id)
          .eq("is_active", true)
          .order("created_at", { ascending: true })
          .limit(1)
          .maybeSingle();

      if (membershipError) throw membershipError;
      if (!membership) throw new Error("No active school membership found.");

      setSchoolRole(String(membership.role || "").toLowerCase());

      const currentSchoolId = await getCurrentSchoolId();

      setSchoolId(currentSchoolId);

      const { data: schoolData, error: schoolDataError } = await supabase
        .from("schools")
        .select("name, logo_url")
        .eq("id", currentSchoolId)
        .maybeSingle();
      if (schoolDataError) throw schoolDataError;
      setSchoolName(schoolData?.name || "School");
      setSchoolLogoUrl(schoolData?.logo_url || null);

      await Promise.all([
        loadAccounts(currentSchoolId),
        loadClasses(currentSchoolId),
        loadSections(currentSchoolId),
        loadStudents(currentSchoolId),
        ...(isCollectMode ? [] : [loadHistory(currentSchoolId)]),
      ]);
    } catch (err: any) {
      console.error("RECEIPT PAGE LOAD ERROR:", err);

      setError(
        err?.message || "Unable to load Receipt page."
      );
    } finally {
      setLoading(false);
    }
  }

  // REFETCH: If the parent (fee structure) updated a category name,
  // we reload the category-driven data and drop the flag from the URL.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const refetch = params.get("refetch");
    if (refetch === "categories") {
      params.delete("refetch");
      const newUrl = `${window.location.pathname}?${params.toString()}`;
      window.history.replaceState(null, '', newUrl);
      loadPage();
    }
  }, []);

  useEffect(() => {
    loadPage();
  }, []);

  function resetForm() {
    setReceiptType("student_fee");
    setReceiptDate(today());
    setPaymentMethod("cash");
    setCollectionType("single");
    setCashCollectionAmount("");
    setBankCollectionAmount("");
    setCashCollectionAccountId("");
    setBankCollectionAccountId("");

    const cash = accounts.find(
      (account) => account.is_active && accountType(account) === "cash"
    );

    setReceiveIntoAccountId(cash?.id || "");

    const feeIncome = findStudentFeeIncomeAccount(accounts);

    setIncomeAccountId(feeIncome?.id || "");

    setSelectedClassId("");
    setSelectedSectionId("");
    setSelectedStudentId("");
    setIncludeInventory(false);
    setInventoryIssueLines([{ inventoryItemId: "", quantity: "1" }]);
    setSelectedBillId("");

    setFeeBills([]);
    setConcessionsByBillId({});
    setFeeManagementName("");
    setFeeManagementAcademicYear("");
    setFeeManagementAmount(0);

    setAmount("");
    setManualBillNumber("");
    setManualReceiptNumber("");
    setCollectionType("single");
    setCashCollectionAmount("");
    setBankCollectionAmount("");
    setCashCollectionAccountId("");
    setBankCollectionAccountId("");
    setReceivedFrom("");
    setParticulars("");
    setReferenceNumber("");
   

    setEditingId(null);
    setViewingId(null);

    setError("");
    setSuccess("");
  }

  function changeReceiptType(type: ReceiptType) {
    setReceiptType(type);
    setError("");
    setSuccess("");
    if (type === "other_income") {
      setIncomeAccountId(incomeAccounts[0]?.id || "");
    } else {
      setIncomeAccountId(findStudentFeeIncomeAccount(accounts)?.id || "");
    }

    setSelectedClassId("");
    setSelectedSectionId("");
    setSelectedStudentId("");
    setIncludeInventory(false);
    setInventoryIssueLines([{ inventoryItemId: "", quantity: "1" }]);
    setSelectedBillId("");
    setFeeBills([]);
    setReceiptFeeItems([]);
    setReceiptPaymentLines([]);
    setConcessionsByBillId({});
    setFeeManagementName("");
    setFeeManagementAcademicYear("");
    setFeeManagementAmount(0);

    setAmount("");
    setManualBillNumber("");
    setManualReceiptNumber("");
    setCollectionType("single");
    setCashCollectionAmount("");
    setBankCollectionAmount("");
    setCashCollectionAccountId("");
    setBankCollectionAccountId("");
    setReceivedFrom("");
    setParticulars("");
    setReferenceNumber("");
    setNotes("");

    if (type === "student_fee") {
      const feeIncome = findStudentFeeIncomeAccount(accounts);

      setIncomeAccountId(feeIncome?.id || "");
    } else {
      setIncomeAccountId("");
    }
  }

  function handleClassChange(classId: string) {
    setSelectedClassId(classId);
    setSelectedSectionId("");
    setSelectedStudentId("");
    setSelectedBillId("");
    setFeeBills([]);
    setReceiptFeeItems([]);
    setReceiptPaymentLines([]);
    setConcessionsByBillId({});
    setAmount("");
  }

  function handleSectionChange(sectionId: string) {
    setSelectedSectionId(sectionId);
    setSelectedStudentId("");
    setSelectedBillId("");
    setFeeBills([]);
    setReceiptFeeItems([]);
    setReceiptPaymentLines([]);
    setConcessionsByBillId({});
    setAmount("");
  }

  async function handleStudentChange(studentId: string) {
    setSelectedStudentId(studentId);
    setSelectedBillId("");
    setFeeBills([]);
    setReceiptFeeItems([]);
    setReceiptPaymentLines([]);
    setConcessionsByBillId({});
    setFeeManagementName("");
    setFeeManagementAcademicYear("");
    setFeeManagementAmount(0);
    setAmount("");
    setIncludeInventory(false);
    setInventoryIssueLines([{ inventoryItemId: "", quantity: "1" }]);

    await loadStudentBills(studentId);
  }

  function changePaymentMethod(method: string) {
    setPaymentMethod(method);

    if (method === "cash") {
      const cash = accounts.find(
        (account) => account.is_active && accountType(account) === "cash"
      );

      if (cash) setReceiveIntoAccountId(cash.id);
      return;
    }

    if (
      ["bank_transfer", "upi", "card", "online"].includes(method)
    ) {
      const bank = accounts.find(
        (account) => account.is_active && accountType(account) === "bank"
      );

      if (bank) setReceiveIntoAccountId(bank.id);
    }
  }

  async function getTransaction(transactionId: string) {
    const { data, error } = await supabase
      .from("transactions")
      .select(
        `
          id,
          school_id,
          transaction_number,
          transaction_date,
          transaction_type,
          description,
          reference_type,
          reference_id,
          created_by,
          created_at
        `
      )
      .eq("id", transactionId)
      .eq("school_id", schoolId)
      .single();

    if (error) throw new Error(error.message);

    return data as TransactionRow;
  }

  async function getTransactionEntries(transactionId: string) {
    const { data, error } = await supabase
      .from("transaction_entries")
      .select(
        `
          id,
          transaction_id,
          account_id,
          debit,
          credit,
          description
        `
      )
      .eq("transaction_id", transactionId)
      .eq("school_id", schoolId);

    if (error) throw new Error(error.message);

    return (data || []) as TransactionEntry[];
  }

  async function getPayment(
    paymentId: string
  ): Promise<FeePayment | null> {
    const { data, error } = await supabase
      .from("fee_payments")
      .select(
        `
          id,
          school_id,
          student_id,
          receipt_number,
          manual_bill_number,
          payment_date,
          amount,
          payment_method,
          account_id,
          reference_number,
          notes,
          received_by,
          receipt_generated,
          bill_id
        `
      )
      .eq("id", paymentId)
      .eq("school_id", schoolId)
      .maybeSingle();

    if (error) throw new Error(error.message);

    return (data as FeePayment | null) ?? null;
  }

  async function getBill(billId: string) {
    const { data, error } = await supabase
      .from("fee_bills")
      .select(
        `
          id,
          school_id,
          student_id,
          bill_number,
          bill_date,
          due_date,
          status,
          subtotal,
          discount,
          late_fee,
          total_amount,
          paid_amount,
          balance_amount,
          notes
        `
      )
      .eq("id", billId)
      .eq("school_id", schoolId)
      .single();

    if (error) throw new Error(error.message);

    return data as FeeBill;
  }

  async function openView(row: ReceiptHistoryRow) {
    setError("");
    setSuccess("");
    setViewingId(row.id);
  }

  async function openEdit(row: ReceiptHistoryRow) {
    if (schoolRole !== "owner") {
      setError("Only the Principal can edit existing receipts.");
      return;
    }

    try {
      setError("");
      setSuccess("");
      setSaving(true);

      if (!schoolId) {
        throw new Error("School could not be determined.");
      }

      setEditingId(row.id);
      setViewingId(null);

      /*
       * Student Fee receipts are canonical fee_payments.
       * Do NOT look them up in transactions: canonical receipts
       * may have no legacy transactions row.
       */
      if (row.receipt_type === "student_fee") {
        if (!row.reference_id) {
          throw new Error("Student fee receipt has no payment reference.");
        }

        const payment = await getPayment(row.reference_id);

        if (!payment) {
          throw new Error("Fee payment could not be found.");
        }

        setReceiptType("student_fee");
        setReceiptDate(payment.payment_date);
        setAmount(Number(payment.amount || 0).toFixed(2));
        setManualReceiptNumber(payment.receipt_number || "");
        setPaymentMethod(payment.payment_method === "other" ? "cash" : payment.payment_method);
        // Split receipts store account_id = NULL with legs in fee_payment_splits.
        // Load the legs so Cash/Bank amounts and accounts can be edited.
        const isSplitReceipt = !payment.account_id && payment.payment_method === "other";
        if (isSplitReceipt) {
          let splitRows: Array<{ account_id: string | null; payment_mode: string | null; amount: number | null }> = [];
          try {
            const { data: splitsData, error: splitsError } = await supabase
              .from("fee_payment_splits")
              .select("account_id, payment_mode, amount")
              .eq("school_id", schoolId)
              .eq("payment_id", payment.id);
            if (splitsError) throw splitsError;
            splitRows = (splitsData || []) as typeof splitRows;
          } catch {
            // Older databases may not have the splits table yet.
            // Fall back to the canonical journal debit lines below.
            splitRows = [];
          }
          if (splitRows.length === 0) {
            try {
              const { data: journal } = await supabase
                .from("journal_entries")
                .select("id")
                .eq("school_id", schoolId)
                .eq("reference_type", "fee_payment")
                .eq("reference_id", payment.id)
                .order("created_at", { ascending: false })
                .limit(1)
                .maybeSingle();
              if (journal?.id) {
                const { data: lines } = await supabase
                  .from("journal_lines")
                  .select("account_id, debit, description")
                  .eq("school_id", schoolId)
                  .eq("journal_entry_id", journal.id)
                  .gt("debit", 0);
                splitRows = (lines || []).map((line: any) => ({
                  account_id: line.account_id,
                  payment_mode: /cash/i.test(String(line.description || ""))
                    ? "cash"
                    : "bank_transfer",
                  amount: Number(line.debit || 0),
                }));
              }
            } catch {
              splitRows = [];
            }
          }
          const cashLeg = splitRows.find(
            (leg) => String(leg.payment_mode || "").toLowerCase() === "cash"
          );
          const bankLeg = splitRows.find(
            (leg) => String(leg.payment_mode || "").toLowerCase() !== "cash"
          );
          setCollectionType("split");
          setCashCollectionAmount(cashLeg ? Number(cashLeg.amount || 0).toFixed(2) : "");
          setBankCollectionAmount(bankLeg ? Number(bankLeg.amount || 0).toFixed(2) : "");
          setCashCollectionAccountId(cashLeg?.account_id || "");
          setBankCollectionAccountId(bankLeg?.account_id || "");
          setReceiveIntoAccountId("");
        } else {
          setCollectionType("single");
          setCashCollectionAmount("");
          setBankCollectionAmount("");
          setCashCollectionAccountId("");
          setBankCollectionAccountId("");
          setReceiveIntoAccountId(payment.account_id || receiveIntoAccountId);
        }
        setReferenceNumber(payment.reference_number || "");
        setNotes(payment.notes || "");

        setSelectedStudentId(payment.student_id);
        setSelectedBillId(payment.bill_id || "");

        const student = students.find(
          (item) => item.id === payment.student_id
        );

        if (student) {
          setSelectedClassId(student.class_id || "");
          setSelectedSectionId(student.section_id || "");
        }

        if (payment.student_id && payment.bill_id) {
          /*
           * EDIT MODE:
           * Never load every historical bill for the student.
           * The receipt must be tied to the exact bill that this payment
           * originally paid. Loading all bills was the reason the edit form
           * displayed the old combined outstanding amount (for example
           * ₹46,200).
           *
           * New receipts use the current Fee Management structure in
           * loadStudentBills(). Existing receipts use their original bill
           * so historical accounting remains correct.
           */
          const { data: linkedBill, error: linkedBillError } = await supabase
            .from("fee_bills")
            .select(
              `
                id,
                school_id,
                student_id,
                academic_year_id,
                bill_number,
                bill_date,
                due_date,
                status,
                subtotal,
                discount,
                late_fee,
                total_amount,
                paid_amount,
                balance_amount,
                notes
              `
            )
            .eq("school_id", schoolId)
            .eq("student_id", payment.student_id)
            .eq("id", payment.bill_id)
            .maybeSingle();

          if (linkedBillError) {
            throw new Error(linkedBillError.message);
          }

          setFeeBills(linkedBill ? [linkedBill as FeeBill] : []);
          setManualBillNumber(linkedBill?.bill_number || "");
          if (linkedBill) {
            const items = await loadReceiptFeeItems(linkedBill.id, payment.id);
            const { data: allocations, error: allocationError } = await supabase
              .from("fee_payment_allocations")
              .select("fee_bill_item_id, amount")
              .eq("school_id", schoolId)
              .eq("payment_id", payment.id)
              .eq("bill_id", linkedBill.id);
            if (allocationError) throw new Error(allocationError.message);
            setReceiptPaymentLines(
              (allocations || [])
                .filter((allocation) => allocation.fee_bill_item_id)
                .map((allocation) => ({
                  feeBillItemId: allocation.fee_bill_item_id as string,
                  amount: Number(allocation.amount || 0).toFixed(2),
                })),
            );
          } else {
            setReceiptFeeItems([]);
            setReceiptPaymentLines([]);
          }
        } else {
          setManualBillNumber("");
          /*
           * A legacy Student Fee receipt without bill_id has no safe bill
           * linkage. Do not guess by loading all of the student's bills.
           */
          setFeeBills([]);
        }

        const feeIncome = findStudentFeeIncomeAccount(accounts);

        if (feeIncome) {
          setIncomeAccountId(feeIncome.id);
        }
      } else {
        /* Other Income continues to use the existing transactions ledger. */
        const transaction = await getTransaction(row.id);
        const entries = await getTransactionEntries(row.id);

        const debitEntry = entries.find(
          (entry) => Number(entry.debit || 0) > 0
        );

        const creditEntry = entries.find(
          (entry) => Number(entry.credit || 0) > 0
        );

        setReceiptType("other_income");
        setReceiptDate(transaction.transaction_date);
        setAmount(
          Number(
            debitEntry?.debit ||
              creditEntry?.credit ||
              row.amount ||
              0
          ).toFixed(2)
        );

        setReceiveIntoAccountId(debitEntry?.account_id || "");
        setIncomeAccountId(creditEntry?.account_id || "");

        const description = transaction.description || "";
        const receivedMarker = " - received from ";
        const receivedIndex = description.indexOf(receivedMarker);

        if (receivedIndex >= 0) {
          setParticulars(description.slice(0, receivedIndex).trim());

          const receivedText = description.slice(
            receivedIndex + receivedMarker.length
          );

          const referenceIndex = receivedText.indexOf(" | Reference:");

          if (referenceIndex >= 0) {
            setReceivedFrom(
              receivedText.slice(0, referenceIndex).trim()
            );

            setReferenceNumber(
              receivedText
                .slice(referenceIndex + " | Reference:".length)
                .trim()
            );
          } else {
            setReceivedFrom(receivedText.trim());
            setReferenceNumber("");
          }
        } else {
          setParticulars(description);
          setReceivedFrom("");
          setReferenceNumber("");
        }

        setNotes("");
        setSelectedClassId("");
        setSelectedSectionId("");
        setSelectedStudentId("");
        setSelectedBillId("");
        setFeeBills([]);
        setConcessionsByBillId({});
      }

      window.scrollTo({
        top: 0,
        behavior: "smooth",
      });
    } catch (err: any) {
      console.error("EDIT RECEIPT ERROR:", err);

      setEditingId(null);
      setError(
        err?.message || "Unable to load receipt for editing."
      );
    } finally {
      setSaving(false);
    }
  }

  function validateCommon() {
    if (!schoolId) {
      setError("Current school could not be determined.");
      return false;
    }

    const effectiveAmount = receiptType === "student_fee" ? receiptPaymentTotal : numericAmount;
    if (!Number.isFinite(effectiveAmount) || effectiveAmount <= 0) {
      setError("Enter a valid payment amount greater than zero.");
      return false;
    }

    if (receiptType === "student_fee" && collectionType === "split") {
      if (!cashCollectionAccountId || !bankCollectionAccountId) {
        setError("Select both Cash and Bank accounts for the split collection.");
        return false;
      }
      if (cashSplit <= 0 || bankSplit <= 0) {
        setError("Enter a positive amount for both Cash and Bank.");
        return false;
      }
      if (Math.abs(splitCollectionTotal - effectiveAmount) > 0.005) {
        setError(`Cash + Bank must equal ${money(effectiveAmount)}.`);
        return false;
      }
      const cashAccount = accounts.find((account) => account.id === cashCollectionAccountId);
      const bankAccount = accounts.find((account) => account.id === bankCollectionAccountId);
      if (!cashAccount || accountType(cashAccount) !== "cash") {
        setError("Selected Cash account is invalid.");
        return false;
      }
      if (!bankAccount || accountType(bankAccount) !== "bank") {
        setError("Selected Bank account is invalid.");
        return false;
      }
      return true;
    }

    if (!receiveIntoAccountId) {
      setError("Select the Cash or Bank account receiving the money.");
      return false;
    }
    const receiveAccount = accounts.find((account) => account.id === receiveIntoAccountId);
    if (!receiveAccount) {
      setError("Selected Cash/Bank account was not found.");
      return false;
    }
    if (accountType(receiveAccount) !== "cash" && accountType(receiveAccount) !== "bank") {
      setError("Receive Into must be a Cash or Bank account.");
      return false;
    }
    return true;
  }

  function validateStudentFeeForCreate() {
    if (!selectedClassId) {
      setError("Select the Class / Grade.");
      return false;
    }

    if (!selectedSectionId) {
      setError("Select the Section.");
      return false;
    }

    if (!selectedStudentId) {
      setError("Select the Student.");
      return false;
    }

    if (!selectedStudent) {
      setError("Selected student was not found.");
      return false;
    }

    if (!feeManagementName) {
      setError("Fee Management fee could not be loaded for this student.");
      return false;
    }

    if (!manualBillNumber.trim()) {
      setError("Enter the manual Bill Number.");
      return false;
    }

    if (!manualReceiptNumber.trim()) {
      setError("Enter the manual Receipt Number.");
      return false;
    }

    /*
     * Fee Management is the source of truth for the current fee.
     * Do not require the user to select an existing fee_bill.
     */
    const feeManagementOutstanding = feeBills[0]
      ? Number(feeBills[0].balance_amount || 0)
      : Number(feeManagementAmount || 0);

    if (!Number.isFinite(feeManagementOutstanding) || feeManagementOutstanding <= 0) {
      setError("No outstanding Fee Management amount is available for this student.");
      return false;
    }

    if (receiptPaymentTotal > feeManagementOutstanding + 0.005) {
      setError(
        `Payment cannot exceed Fee Management outstanding ${money(
          feeManagementOutstanding
        )}.`
      );
      return false;
    }

    if (receiptPaymentLines.length === 0) {
      setError("Select at least one fee category and enter an amount.");
      return false;
    }

    const seen = new Set<string>();
    for (const line of receiptPaymentLines) {
      const value = Number(line.amount);
      if (!line.feeBillItemId || !Number.isFinite(value) || value <= 0) {
        setError("Every selected fee category must have a valid amount.");
        return false;
      }
      if (seen.has(line.feeBillItemId)) {
        setError("Each fee category can be added only once to the same receipt.");
        return false;
      }
      seen.add(line.feeBillItemId);
      const item = receiptFeeItems.find((candidate) => candidate.id === line.feeBillItemId);
      if (!item || value > item.balance + 0.005) {
        setError(`Payment exceeds the selected fee category balance.`);
        return false;
      }
    }

    const feeIncome = incomeAccountId
      ? accounts.find((account) => account.id === incomeAccountId)
      : findStudentFeeIncomeAccount(accounts);

    if (!feeIncome || !isStudentFeeIncomeAccount(feeIncome)) {
      setError("Fee Income account was not found.");
      return false;
    }

    return true;
  }

  function validateOtherIncome() {
    if (!receivedFrom.trim()) {
      setError("Enter who the money was received from.");
      return false;
    }

    if (!incomeAccountId) {
      setError("Select the Income Category.");
      return false;
    }

    if (!particulars.trim()) {
      setError("Enter receipt particulars.");
      return false;
    }

    const incomeAccount = accounts.find(
      (account) => account.id === incomeAccountId
    );

    if (!incomeAccount) {
      setError("Selected Income Account was not found.");
      return false;
    }

    if (
      incomeAccount.account_type !== "income" &&
      incomeAccount.account_type !== "receivable"
    ) {
      setError(
        "Selected account must be Income or Receivable."
      );
      return false;
    }

    return true;
  }

  async function addInventoryToStudentBill() {
    if (!schoolId || !selectedStudentId || !feeBills[0]) {
      setError("Select a student with a current fee bill before adding inventory.");
      return;
    }
    const bill = feeBills[0];
    const selectedLines = inventoryIssueLines.filter((line) => line.inventoryItemId);
    if (!selectedLines.length) {
      setError("Select at least one inventory item to issue.");
      return;
    }
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const userResult = await supabase.auth.getUser();
      if (userResult.error || !userResult.data.user) throw new Error("No authenticated user found.");
      const saleLines = selectedLines.map((line) => {
        const item = inventoryItems.find((candidate) => candidate.id === line.inventoryItemId);
        const quantity = Number(line.quantity);
        const available = inventoryStock[line.inventoryItemId] || 0;
        if (!item || !Number.isFinite(quantity) || quantity <= 0) throw new Error("Choose an inventory item and enter a valid quantity.");
        if (quantity > available + 0.0001) throw new Error(`${item.name} has only ${available} ${item.unit} available.`);
        if (!(Number(item.selling_price) > 0)) throw new Error(`Set the sale price for ${item.name} in Inventory before issuing it.`);
        return { inventoryItemId: item.id, quantity, unitPrice: Number(item.selling_price) };
      });
      const setup = await ensureSchoolAccountingSetup(supabase, schoolId);
      const sale = await saveStudentBookSale(supabase, {
        schoolId, saleDate: receiptDate, studentId: selectedStudentId,
        saleNumber: null, paymentMode: "receivable", paymentAccountId: null,
        receivableAccountId: setup.accountMap.OTHER_RECEIVABLES || null,
        notes: `Issued on fee bill ${manualBillNumber.trim() || bill.bill_number}`,
        createdBy: userResult.data.user.id, lines: saleLines,
      });
      const linked = await linkInventorySaleToFeeBill(supabase, schoolId, sale.saleId, bill.id);
      await loadStudentBills(selectedStudentId);
      const billItems = await loadReceiptFeeItems(bill.id);
      const linkedItemIds = new Set(linked.lines.map((line) => line.id));
      const newLines = billItems.filter((item) => linkedItemIds.has(item.id) && item.balance > 0);
      setReceiptPaymentLines((current) => [
        ...current.filter((line) => line.feeBillItemId),
        ...newLines.map((item) => ({ feeBillItemId: item.id, amount: "" })),
      ]);
      const stockRows = await getStockSummary(supabase, schoolId);
      setInventoryStock(Object.fromEntries(stockRows.map((item) => [item.id, item.closingQuantity])));
      setInventoryIssueLines([{ inventoryItemId: "", quantity: "1" }]);
      setIncludeInventory(false);
      setSuccess(`Inventory issued (${sale.saleNumber}) and added as an optional fee line. Enter any amount being collected now; the remainder stays outstanding.`);
    } catch (err: any) {
      setError(err?.message || "Unable to add inventory to this student’s bill.");
    } finally {
      setSaving(false);
    }
  }

  async function createReceipt(event: FormEvent) {
    event.preventDefault();

    setError("");
    setSuccess("");

    if (schoolRole === "admin" && receiptType !== "student_fee") {
      setError("Admins can create student fee receipts only.");
      return;
    }

    if (!validateCommon()) return;

    if (receiptType === "student_fee") {
      if (!validateStudentFeeForCreate()) return;
    } else {
      if (!validateOtherIncome()) return;
    }

    setSaving(true);

    let createdTransactionId: string | null = null;
    let createdPaymentId: string | null = null;
    let createdReceiptId: string | null = null;
    let paymentId: string | null = null;

    try {
      const {
        data: userData,
        error: userError,
      } = await supabase.auth.getUser();

      if (userError || !userData.user) {
        throw new Error("No authenticated user found.");
      }

      const userId = userData.user.id;

      const incomeAccount = accounts.find(
        (account) => account.id === incomeAccountId
      );

      const receiveAccount = accounts.find(
        (account) => account.id === receiveIntoAccountId
      );

      if (!receiveAccount) {
        throw new Error("Receipt receiving account could not be determined.");
      }
      if (receiptType === "other_income" && !incomeAccount) {
        throw new Error("Receipt income account could not be determined.");
      }

      let description = "";

      if (receiptType === "student_fee") {
        const bill = feeBills[0];
        if (!bill) {
          throw new Error("No outstanding fee bill is linked to this student. Assign the fees in Student Fees first.");
        }

        if (includeInventory) throw new Error("Add the selected inventory to the student’s bill before recording the receipt.");

        const total = receiptPaymentTotal;
        const allocationPayload = receiptPaymentLines.map((line) => ({
          fee_bill_item_id: line.feeBillItemId,
          amount: Number(line.amount),
        }));

        let data: any = null;
        let rpcError: any = null;
        if (collectionType === "split") {
          const result = await supabase.rpc("record_fee_payment_collection_split", {
            p_student_id: selectedStudentId,
            p_bill_id: bill.id,
            p_amount: total,
            p_receipt_number: manualReceiptNumber.trim(),
            p_payment_date: receiptDate,
            p_reference_number: referenceNumber.trim() || null,
            p_remarks: notes.trim() || null,
            p_allocations: allocationPayload,
            p_splits: [
              { account_id: cashCollectionAccountId, payment_mode: "cash", amount: cashSplit },
              { account_id: bankCollectionAccountId, payment_mode: "bank_transfer", amount: bankSplit },
            ],
          });
          data = result.data;
          rpcError = result.error;
        } else {
          const result = await supabase.rpc("record_fee_payment_collection", {
            p_student_id: selectedStudentId,
            p_bill_id: bill.id,
            p_amount: total,
            p_payment_mode: paymentMethod,
            p_account_id: receiveIntoAccountId,
            p_receipt_number: manualReceiptNumber.trim(),
            p_payment_date: receiptDate,
            p_reference_number: referenceNumber.trim() || null,
            p_remarks: notes.trim() || null,
            p_allocations: allocationPayload,
          });
          data = result.data;
          rpcError = result.error;
        }

        if (rpcError) throw new Error(`Unable to record fee payment: ${rpcError.message}`);
        if (!data || data.success === false) throw new Error(data?.message || "Unable to record fee payment.");

        const paymentId = String(data.payment_id || "");
        if (!paymentId) throw new Error("Payment was recorded but no payment ID was returned.");

        const { error: inventoryAccountingError } = await supabase.rpc(
          "reclassify_inventory_fee_payment",
          { p_payment_id: paymentId },
        );
        if (inventoryAccountingError) {
          throw new Error(`Payment was recorded, but inventory payment accounting could not be reclassified: ${inventoryAccountingError.message}`);
        }

        if (manualBillNumber.trim()) {
          const { error: billNumberError } = await supabase
            .from("fee_bills")
            .update({ bill_number: manualBillNumber.trim(), updated_at: new Date().toISOString() })
            .eq("id", bill.id)
            .eq("school_id", schoolId);
          if (billNumberError) throw new Error(`Unable to save bill number: ${billNumberError.message}`);
        }

        await supabase
          .from("fee_payments")
          .update({ receipt_generated: true })
          .eq("id", paymentId)
          .eq("school_id", schoolId);

        const feeItemsForReceipt = receiptPaymentLines.map((line) => {
          const item = receiptFeeItems.find((candidate) => candidate.id === line.feeBillItemId);
          return { description: item?.description || "Fee Payment", amount: Number(line.amount) };
        });

        const refreshedBill = await getBill(bill.id);
        const className = selectedClass?.name || "Class";
        const sectionName = selectedSection?.name || "";

        generateReceiptPDF({
          schoolName,
          schoolLogoDataUrl: await loadReceiptLogoDataUrl(schoolLogoUrl),
          receiptNumber: manualReceiptNumber.trim(),
          receiptDate,
          studentName: getStudentName(selectedStudent!),
          admissionNumber: selectedStudent!.admission_no,
          className,
          section: sectionName,
          billNumber: manualBillNumber.trim() || refreshedBill.bill_number,
          feeDescription: feeItemsForReceipt.map((item) => item.description).join(", "),
          particulars: `${getStudentName(selectedStudent!)} • ${className}`,
          feeItems: feeItemsForReceipt,
          amount: total,
          concessionAmount: Number(refreshedBill.discount || 0),
          paymentMode:
            collectionType === "split"
              ? `Split — Cash ${money(cashSplit)} + Bank ${money(bankSplit)}`
              : paymentMethod,
          referenceNumber: referenceNumber.trim() || null,
          previousOutstanding: Number(bill.balance_amount || 0),
          remainingOutstanding: Number(refreshedBill.balance_amount || 0),
          remarks: notes.trim() || null,
        });

        setSuccess(`Receipt ${manualReceiptNumber.trim()} saved successfully.`);
        resetPaymentFields();
        if (!isCollectMode) await loadHistory(schoolId!);
        return;
      }

      if (receiptType === "other_income") {
        description = `${particulars.trim()} - received from ${receivedFrom.trim()}`;
        if (referenceNumber.trim()) {
          description += ` | Reference: ${referenceNumber.trim()}`;
        }
      }

      const { data: transaction, error: transactionError } =
        await supabase
          .from("transactions")
          .insert({
            school_id: schoolId,
            transaction_date: receiptDate,
            transaction_type: "income",
            description,
            reference_type: "accounting_receipt",
            reference_id: null,
            created_by: userId,
          })
          .select(
            `
              id,
              transaction_number,
              transaction_date
            `
          )
          .single();

      if (transactionError) {
        throw new Error(
          `Unable to create accounting transaction: ${transactionError.message}`
        );
      }

      if (!transaction) {
        throw new Error(
          "Accounting transaction was not created."
        );
      }

      createdTransactionId = transaction.id;

      const entries = [
        {
          school_id: schoolId,
          transaction_id: transaction.id,
          account_id: receiveIntoAccountId,
          debit: numericAmount,
          credit: 0,
          description:
            `Receipt into ${receiveAccount.name}`,
        },
        {
          school_id: schoolId,
          transaction_id: transaction.id,
          account_id: incomeAccount!.id,
          debit: 0,
          credit: numericAmount,
          description: `Income - ${particulars.trim()}`,
        },
      ];

      const { error: entryError } = await supabase
        .from("transaction_entries")
        .insert(entries);

      if (entryError) {
        throw new Error(
          `Accounting entries could not be created: ${entryError.message}`
        );
      }

      /* Post canonical journal entry so reports read receipt from the same
       * unified ledger_entries source as payments. */
      const setup = await ensureSchoolAccountingSetup(supabase, schoolId!);
      await postReceiptJournal(supabase, {
        schoolId: schoolId!,
        fiscalYearId: setup.fiscalYearId,
        entryDate: receiptDate,
        sourceRecordId: transaction.id,
        receiveAccountId: receiveIntoAccountId,
        incomeAccountId: incomeAccount!.id,
        amount: numericAmount,
        createdBy: userId,
        referenceType: "accounting_receipt",
        referenceId: transaction.id,
        entryDescription: description,
      });

      const transactionNumber =
        transaction.transaction_number ||
        transaction.id.slice(0, 8);

      setSuccess(
        `Receipt saved successfully â€” ${transactionNumber}. ${money(
          numericAmount
        )} received into ${receiveAccount.name}.`
      );

      resetPaymentFields();

      if (!isCollectMode) await loadHistory(schoolId!);
    } catch (err: any) {
      if (createdReceiptId) {
        await supabase
          .from("receipts")
          .delete()
          .eq("id", createdReceiptId)
          .eq("school_id", schoolId);
      }

      if (createdTransactionId) {
        await supabase
          .from("transaction_entries")
          .delete()
          .eq("transaction_id", createdTransactionId)
          .eq("school_id", schoolId);

        await supabase
          .from("transactions")
          .delete()
          .eq("id", createdTransactionId)
          .eq("school_id", schoolId);
      }

      if (createdPaymentId) {
        await supabase
          .from("fee_payments")
          .delete()
          .eq("id", createdPaymentId)
          .eq("school_id", schoolId);
      }

      const errorMessage = [
        err?.message,
        err?.details,
        err?.hint,
        err?.code ? `Code: ${err.code}` : null,
      ].filter((part) => typeof part === "string" && part.trim()).join(" · ");
      setError(errorMessage || "Unable to save receipt.");
    } finally {
      setSaving(false);
    }
  }

  function resetPaymentFields() {
    setSelectedStudentId("");
    setIncludeInventory(false);
    setInventoryIssueLines([{ inventoryItemId: "", quantity: "1" }]);
    setSelectedBillId("");
    setFeeBills([]);
    setReceiptFeeItems([]);
    setReceiptPaymentLines([]);
    setConcessionsByBillId({});
    setAmount("");
    setManualBillNumber("");
    setManualReceiptNumber("");

    setReceivedFrom("");
    setParticulars("");
    setReferenceNumber("");
    setNotes("");

    setEditingId(null);
  }

  async function updateReceipt(event: FormEvent) {
    event.preventDefault();

    if (schoolRole !== "owner") {
      setError("Only the Principal can edit existing receipts.");
      return;
    }

    setError("");
    setSuccess("");

    if (!editingId || !schoolId) {
      setError("No receipt selected for editing.");
      return;
    }

    if (!validateCommon()) return;

    setSaving(true);

    try {
      /*
       * Student Fee = canonical fee_payments.
       * Use the dedicated RPC so payment, allocation, bill balance,
       * receipt and canonical journal stay synchronized.
       */
      const editingRow = history.find((item) => item.id === editingId);

      if (!editingRow) {
        throw new Error("Receipt could not be found in receipt history.");
      }

      if (editingRow.receipt_type === "student_fee") {
        if (!editingRow.reference_id) {
          throw new Error("Student fee receipt has no payment reference.");
        }

        if (!selectedStudentId) {
          throw new Error("Select Student.");
        }

        if (!manualBillNumber.trim()) {
          throw new Error("Enter the manual Bill Number.");
        }

        if (!manualReceiptNumber.trim()) {
          throw new Error("Enter the manual Receipt Number.");
        }

        if (receiptPaymentLines.length === 0) {
          throw new Error("Select at least one fee category and enter an amount.");
        }

        for (const line of receiptPaymentLines) {
          const value = Number(line.amount);
          const item = receiptFeeItems.find((candidate) => candidate.id === line.feeBillItemId);
          if (!item || !Number.isFinite(value) || value <= 0) {
            throw new Error("Every selected fee category must have a valid amount.");
          }
          if (value > item.balance + 0.005) {
            throw new Error(`Payment for ${item.description} exceeds its available balance of ${money(item.balance)}.`);
          }
        }

        const duplicateCategory = new Set(receiptPaymentLines.map((line) => line.feeBillItemId));
        if (duplicateCategory.size !== receiptPaymentLines.length) {
          throw new Error("Each fee category can be added only once to the same receipt.");
        }

        const payment = await getPayment(editingRow.reference_id);

        if (!payment) {
          throw new Error("Fee payment could not be found.");
        }

        if (!receiveIntoAccountId && collectionType === "single") {
          throw new Error("Select the Cash or Bank account receiving the money.");
        }

        const allocationPayload = receiptPaymentLines.map((line) => ({
          fee_bill_item_id: line.feeBillItemId,
          amount: Number(line.amount),
        }));

        if (collectionType === "split") {
          const { data, error: rpcError } = await supabase.rpc(
            "update_fee_payment_collection_split",
            {
              p_payment_id: payment.id,
              p_amount: receiptPaymentTotal,
              p_payment_date: receiptDate,
              p_receipt_number: manualReceiptNumber.trim(),
              p_reference_number: referenceNumber.trim() || null,
              p_remarks: notes.trim() || null,
              p_allocations: allocationPayload,
              p_splits: [
                { account_id: cashCollectionAccountId, payment_mode: "cash", amount: cashSplit },
                { account_id: bankCollectionAccountId, payment_mode: "bank_transfer", amount: bankSplit },
              ],
            }
          );

          if (rpcError) {
            throw new Error(rpcError.message);
          }

          if (data?.success === false) {
            throw new Error(
              data?.message || "Unable to update fee payment."
            );
          }
        } else {
          const { data, error: rpcError } = await supabase.rpc(
            "update_fee_payment_collection",
            {
              p_payment_id: payment.id,
              p_amount: receiptPaymentTotal,
              p_payment_mode: paymentMethod,
              p_account_id: receiveIntoAccountId,
              p_payment_date: receiptDate,
              p_receipt_number: manualReceiptNumber.trim(),
              p_reference_number: referenceNumber.trim() || null,
              p_remarks: notes.trim() || null,
              p_allocations: allocationPayload,
            }
          );

          if (rpcError) {
            throw new Error(rpcError.message);
          }

          if (data?.success === false) {
            throw new Error(
              data?.message || "Unable to update fee payment."
            );
          }
        }

        if (payment.bill_id) {
          const { error: billNumberError } = await supabase
            .from("fee_bills")
            .update({
              bill_number: manualBillNumber.trim(),
              updated_at: new Date().toISOString(),
            })
            .eq("id", payment.bill_id)
            .eq("school_id", schoolId);

          if (billNumberError) {
            throw new Error(
              `Unable to update bill number: ${billNumberError.message}`
            );
          }
        }

        setSuccess(
          `Receipt ${manualReceiptNumber.trim()} updated successfully.`
        );

        setEditingId(null);
        if (!isCollectMode) await loadHistory(schoolId);
        return;
      }

      /* Other Income keeps the existing transaction workflow. */
      const transaction = await getTransaction(editingId);
      const entries = await getTransactionEntries(editingId);

      const oldDebit = entries.find(
        (entry) => Number(entry.debit || 0) > 0
      );

      const oldCredit = entries.find(
        (entry) => Number(entry.credit || 0) > 0
      );

      if (!oldDebit || !oldCredit) {
        throw new Error("Receipt accounting entries are incomplete.");
      }

      if (!validateOtherIncome()) return;

      const description =
        `${particulars.trim()} - received from ${receivedFrom.trim()}${
          referenceNumber.trim()
            ? ` | Reference: ${referenceNumber.trim()}`
            : ""
        }`;

      await updateTransactionAndEntries(
        transaction.id,
        description,
        receiptDate,
        receiveIntoAccountId,
        incomeAccountId,
        numericAmount
      );

      setSuccess(
        `Receipt ${
          transaction.transaction_number ||
          transaction.id.slice(0, 8)
        } updated successfully.`
      );

      setEditingId(null);
      if (!isCollectMode) await loadHistory(schoolId);
    } catch (err: any) {
      console.error("UPDATE RECEIPT ERROR:", err);

      setError(
        err?.message || "Unable to update receipt."
      );
    } finally {
      setSaving(false);
    }
  }

  async function updateTransactionAndEntries(
    transactionId: string,
    description: string,
    transactionDate: string,
    debitAccountId: string,
    creditAccountId: string,
    newAmount: number
  ) {
    const { error: transactionError } =
      await supabase
        .from("transactions")
        .update({
          transaction_date: transactionDate,
          description,
        })
        .eq("id", transactionId)
        .eq("school_id", schoolId);

    if (transactionError) {
      throw new Error(
        `Unable to update transaction: ${transactionError.message}`
      );
    }

    const { error: deleteEntriesError } =
      await supabase
        .from("transaction_entries")
        .delete()
        .eq("transaction_id", transactionId)
        .eq("school_id", schoolId);

    if (deleteEntriesError) {
      throw new Error(
        `Unable to replace accounting entries: ${deleteEntriesError.message}`
      );
    }

    const { error: entryError } = await supabase
      .from("transaction_entries")
      .insert([
        {
          school_id: schoolId,
          transaction_id: transactionId,
          account_id: debitAccountId,
          debit: newAmount,
          credit: 0,
          description: "Receipt debit",
        },
        {
          school_id: schoolId,
          transaction_id: transactionId,
          account_id: creditAccountId,
          debit: 0,
          credit: newAmount,
          description: "Receipt credit",
        },
      ]);

    if (entryError) {
      throw new Error(
        `Unable to recreate accounting entries: ${entryError.message}`
      );
    }
  }

  async function deleteReceipt() {
    if (schoolRole !== "owner") {
      setError("Only the Principal can delete existing receipts.");
      return;
    }

    if (!deleteTarget || !schoolId) return;

    const row = deleteTarget;

    try {
      setSaving(true);
      setError("");
      setSuccess("");

      if (row.receipt_type === "student_fee") {
        if (!row.reference_id) {
          throw new Error("Student fee receipt has no payment reference.");
        }

        const { error: deleteError } = await supabase.rpc(
          "delete_fee_payment_receipt",
          {
            p_school_id: schoolId,
            p_payment_id: row.reference_id,
          }
        );

        if (deleteError) {
          throw new Error(deleteError.message);
        }

        setDeleteTarget(null);

        setSuccess(
          `Receipt ${
            row.transaction_number || row.id.slice(0, 8)
          } deleted successfully.`
        );

        if (!isCollectMode) await loadHistory(schoolId);
        return;
      }

      /* Other Income continues to use the existing delete RPC. */
      const { error: deleteError } = await supabase.rpc(
        "delete_receipt",
        {
          p_transaction_id: row.id,
          p_school_id: schoolId,
        }
      );

      if (deleteError) {
        throw new Error(deleteError.message);
      }

      setDeleteTarget(null);

      setSuccess(
        `Receipt ${
          row.transaction_number || row.id.slice(0, 8)
        } deleted successfully.`
      );

      if (!isCollectMode) await loadHistory(schoolId);
    } catch (err: any) {
      console.error("DELETE RECEIPT ERROR:", err);

      setError(
        err?.message || "Unable to delete receipt."
      );
    } finally {
      setSaving(false);
    }
  }

  function printReceipt() {
    window.print();
  }

  function cancelEdit() {
    setEditingId(null);
    setViewingId(null);
    resetPaymentFields();
  }

  return (
    <>
      <style>{`
        .collect-fee-form .input {
          min-height: 48px;
          border-radius: 14px;
          border-color: #dbe4f0;
          background-color: #fff;
          padding-left: 14px;
          padding-right: 14px;
          box-shadow: 0 1px 2px rgb(15 23 42 / 4%);
          transition: border-color 150ms ease, box-shadow 150ms ease;
        }

        .collect-fee-form .input:focus {
          border-color: #7c9cff;
          box-shadow: 0 0 0 4px rgb(99 130 255 / 13%);
          outline: none;
        }

        .collect-fee-form label {
          color: #475569;
          font-size: 13px;
          font-weight: 650;
        }

        @media print {
          body {
            background: white !important;
          }

          body * {
            visibility: hidden;
          }

          #receipt-print-area,
          #receipt-print-area * {
            visibility: visible;
          }

          #receipt-print-area {
            position: absolute;
            inset: 0;
            width: 100%;
            padding: 24px;
            background: white;
          }

          .no-print {
            display: none !important;
          }
        }
      `}</style>

      <main className="min-h-screen bg-[#f3f6fc]">
        <div className="border-b border-white/80 bg-white/90 shadow-sm backdrop-blur-xl no-print">
          <div className="mx-auto max-w-7xl px-6 py-6">
            <Link
              href="/dashboard"
              className="mb-3 inline-flex items-center gap-2 text-sm font-medium text-slate-500 hover:text-blue-600"
            >
              <ArrowLeft size={16} />
              Dashboard
            </Link>

            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="text-sm font-bold uppercase tracking-[0.16em] text-blue-600">
                  {isCollectMode ? "Fee desk" : "Accounting"}
                </div>

                <h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-900">
                  {isCollectMode ? "Collect Fee" : "Fee Receipts"}
                </h1>

                <p className="mt-1 max-w-2xl text-sm text-slate-500">
                  {isCollectMode
                    ? "Select a student, review the outstanding fees, and record a payment."
                    : "View, filter, export, and manage recorded school receipts."}
                </p>
              </div>
              <Link
                href={isCollectMode ? "/accounting/receipt" : "/accounting/collect-fee"}
                className="inline-flex items-center gap-2 rounded-xl border border-blue-100 bg-blue-50 px-4 py-2.5 text-sm font-semibold text-blue-700 shadow-sm transition hover:bg-blue-100"
              >
                {isCollectMode ? <Receipt size={16} /> : <Plus size={16} />}
                {isCollectMode ? "Fee Receipts" : "Collect Fee"}
              </Link>
            </div>
            {isCollectMode && (
              <Link
                href="/dashboard/accounting/inventory"
                className="mt-4 inline-flex items-center rounded-lg text-xs font-semibold text-slate-500 transition hover:text-blue-700"
              >
                Inventory sale / issue receipt
              </Link>
            )}
          </div>
        </div>

        <div className="mx-auto max-w-7xl px-6 py-6">
          {error && (
            <div className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 no-print">
              {error}
            </div>
          )}

          {success && (
            <div className="mb-6 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700 no-print">
              <CheckCircle2 size={18} />
              {success}
            </div>
          )}

          {loading ? (
            <section className="rounded-2xl border bg-white p-12 shadow-sm">
              <div className="flex items-center justify-center text-sm text-slate-500">
                <Loader2
                  size={18}
                  className="mr-2 animate-spin"
                />
                Loading school data...
              </div>
            </section>
          ) : (
            <>
              {(isCollectMode || editingId) && <section className="overflow-hidden rounded-3xl border border-white bg-white p-5 shadow-[0_18px_55px_-30px_rgba(37,99,235,0.35)] sm:p-7 no-print">
                <div className="mb-6 flex items-start justify-between gap-4">
                  <div>
                    <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-blue-700">
                      <IndianRupee size={14} /> Student payment
                    </div>
                    <h2 className="text-xl font-bold text-slate-900">
                      {editingId ? "Edit Receipt" : "Collect Student Fee"}
                    </h2>

                    <p className="mt-1 text-sm text-slate-500">
                      {editingId
                        ? "Update the receipt and its double-entry accounting."
                        : "Choose the student, review the fee balance, and enter the payment details."}
                    </p>
                  </div>

                  {editingId && (
                    <button
                      type="button"
                      onClick={cancelEdit}
                      className="inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold hover:bg-slate-50"
                    >
                      <X size={16} />
                      Cancel Edit
                    </button>
                  )}
                </div>

                <form
                  onSubmit={
                    editingId
                      ? updateReceipt
                      : createReceipt
                  }
                  className="collect-fee-form space-y-6"
                >
                  {isCollectMode && !editingId && (
                    <ol className="grid grid-cols-3 gap-2 rounded-2xl bg-slate-50 p-2 sm:gap-3 sm:p-3" aria-label="Fee collection steps">
                      {[
                        { number: "01", label: "Choose student", complete: Boolean(selectedStudent) },
                        { number: "02", label: "Enter payment", complete: receiptPaymentTotal > 0 },
                        { number: "03", label: "Save receipt", complete: false },
                      ].map((step, index) => (
                        <li key={step.number} className={`flex min-w-0 items-center gap-2 rounded-xl px-2 py-2.5 sm:gap-3 sm:px-3 ${step.complete ? "bg-white shadow-sm" : ""}`}>
                          <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold ${step.complete ? "bg-emerald-100 text-emerald-700" : "bg-blue-100 text-blue-700"}`}>
                            {step.complete ? <CheckCircle2 size={16} /> : step.number}
                          </span>
                          <span className="min-w-0">
                            <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-400">Step {index + 1}</span>
                            <span className={`block truncate text-xs font-bold sm:text-sm ${step.complete ? "text-emerald-800" : "text-slate-700"}`}>{step.label}</span>
                          </span>
                        </li>
                      ))}
                    </ol>
                  )}

                  <div>
                    <label className="mb-2 block text-sm font-semibold text-slate-700">
                      Receipt Type
                    </label>

                    <div className="grid gap-3 md:grid-cols-2">
                      <button
                        type="button"
                        disabled={!!editingId}
                        onClick={() =>
                          changeReceiptType("student_fee")
                        }
                        className={`rounded-2xl border p-4 text-left shadow-sm transition-all ${
                          receiptType === "student_fee"
                            ? "border-blue-400 bg-gradient-to-br from-blue-50 to-indigo-50 ring-2 ring-blue-100"
                            : "border-slate-200 bg-white hover:border-blue-200 hover:bg-blue-50/40"
                        } ${
                          editingId
                            ? "cursor-not-allowed opacity-70"
                            : ""
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <User
                            size={20}
                            className="text-blue-600"
                          />

                          <div>
                            <div className="font-semibold">
                              Student Fee
                            </div>

                            <div className="text-xs text-slate-500">
                              Collect against a student's fee bill
                            </div>
                          </div>
                        </div>
                      </button>

                      {schoolRole !== "admin" && (
                        <button
                          type="button"
                          disabled={!!editingId}
                          onClick={() => changeReceiptType("other_income")}
                          className={`rounded-2xl border p-4 text-left shadow-sm transition-all ${
                            receiptType === "other_income"
                              ? "border-emerald-400 bg-gradient-to-br from-emerald-50 to-teal-50 ring-2 ring-emerald-100"
                              : "border-slate-200 bg-white hover:border-emerald-200 hover:bg-emerald-50/40"
                          } ${
                            editingId ? "cursor-not-allowed opacity-70" : ""
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <Wallet
                              size={20}
                              className="text-emerald-600"
                            />
                            <div>
                              <div className="font-semibold">Other Income</div>
                              <div className="text-xs text-slate-500">
                                Donation, rent, interest, miscellaneous income
                              </div>
                            </div>
                          </div>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
                    <Field label="Receipt Date">
                      <input
                        type="date"
                        value={receiptDate}
                        onChange={(e) =>
                          setReceiptDate(e.target.value)
                        }
                        className="input"
                      />
                    </Field>

                    <Field label="Payment Method">
                      <select
                        value={paymentMethod}
                        onChange={(e) =>
                          changePaymentMethod(
                            e.target.value
                          )
                        }
                        className="input"
                      >
                        {PAYMENT_METHODS.map(
                          (method) => (
                            <option
                              key={method.value}
                              value={method.value}
                            >
                              {method.label}
                            </option>
                          )
                        )}
                      </select>
                    </Field>

                    {(receiptType !== "student_fee" || collectionType === "single") && (
                    <Field label="Receive Into">
                      <select
                        value={receiveIntoAccountId}
                        onChange={(e) =>
                          setReceiveIntoAccountId(
                            e.target.value
                          )
                        }
                        className="input"
                      >
                        <option value="">
                          Select Cash / Bank
                        </option>

                        {cashBankAccounts.map(
                          (account) => (
                            <option
                              key={account.id}
                              value={account.id}
                            >
                              {account.name}
                              {account.code
                                ? ` (${account.code})`
                                : ""}
                            </option>
                          )
                        )}
                      </select>
                    </Field>
                    )}

                    {receiptType !== "student_fee" && (
                    <Field label="Amount">
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">
                    
                        </span>

                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={amount}
                          onChange={(e) =>
                            setAmount(
                              e.target.value
                            )
                          }
                          placeholder="0.00"
                          className="input pl-8"
                        />
                      </div>
                    </Field>
                    )}
                  </div>

                  {receiptType === "student_fee" && (
                    <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h4 className="text-sm font-bold text-slate-900">Collection Type</h4>
                          <p className="mt-1 text-xs text-slate-500">One receipt can be paid partly in Cash and partly through Bank/Online.</p>
                        </div>
                        <div className="flex gap-2">
                          <button type="button" onClick={() => setCollectionType("single")} className={`rounded-lg border px-4 py-2 text-sm font-semibold ${collectionType === "single" ? "border-blue-500 bg-blue-50 text-blue-700" : "border-slate-200 text-slate-600"}`}>Single Payment</button>
                          <button type="button" onClick={() => setCollectionType("split")} className={`rounded-lg border px-4 py-2 text-sm font-semibold ${collectionType === "split" ? "border-blue-500 bg-blue-50 text-blue-700" : "border-slate-200 text-slate-600"}`}>Split — Cash + Bank</button>
                        </div>
                      </div>
                      {collectionType === "split" && (
                        <div className="mt-4 grid gap-4 md:grid-cols-2">
                          <Field label="Cash Amount *">
                            <input type="number" min="0" step="0.01" value={cashCollectionAmount} onChange={(e) => setCashCollectionAmount(e.target.value)} className="input" placeholder="0.00" />
                            <select value={cashCollectionAccountId} onChange={(e) => setCashCollectionAccountId(e.target.value)} className="input mt-2">
                              <option value="">Select Cash Account</option>
                              {cashAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}{account.code ? ` (${account.code})` : ""}</option>)}
                            </select>
                          </Field>
                          <Field label="Bank / Online Amount *">
                            <input type="number" min="0" step="0.01" value={bankCollectionAmount} onChange={(e) => setBankCollectionAmount(e.target.value)} className="input" placeholder="0.00" />
                            <select value={bankCollectionAccountId} onChange={(e) => setBankCollectionAccountId(e.target.value)} className="input mt-2">
                              <option value="">Select Bank Account</option>
                              {bankAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}{account.code ? ` (${account.code})` : ""}</option>)}
                            </select>
                          </Field>
                          <div className="md:col-span-2 rounded-lg bg-blue-50 px-4 py-3 text-sm">
                            <span className="font-semibold text-slate-700">Split Total: </span>
                            <span className={`font-bold ${Math.abs(splitCollectionTotal - receiptPaymentTotal) <= 0.005 ? "text-emerald-700" : "text-red-600"}`}>{money(splitCollectionTotal)}</span>
                            <span className="ml-2 text-slate-500">of {money(receiptPaymentTotal)}</span>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {receiptType === "student_fee" && (
                    <div className="rounded-3xl border border-blue-100 bg-gradient-to-br from-blue-50 via-indigo-50/70 to-white p-4 shadow-sm sm:p-6">
                      <div className="mb-5">
                        <h3 className="flex items-center gap-2 font-bold text-slate-900">
                          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-600 text-sm font-bold text-white shadow-sm">1</span>
                          Select student
                        </h3>

                        <p className="mt-2 text-sm text-slate-500">
                          Choose the class, section, and student to load their current fee balance.
                        </p>
                      </div>

                      <div className="grid gap-4 md:grid-cols-3">
                        <Field label="Class / Grade">
                          <select
                            value={selectedClassId}
                            onChange={(e) =>
                              handleClassChange(
                                e.target.value
                              )
                            }
                            className="input"
                          >
                            <option value="">
                              Select Class / Grade
                            </option>

                            {classes.map((item) => (
                              <option
                                key={item.id}
                                value={item.id}
                              >
                                {item.name}
                              </option>
                            ))}
                          </select>
                        </Field>

                        <Field label="Section">
                          <select
                            value={selectedSectionId}
                            onChange={(e) =>
                              handleSectionChange(
                                e.target.value
                              )
                            }
                            disabled={!selectedClassId}
                            className="input disabled:bg-slate-100"
                          >
                            <option value="">
                              {!selectedClassId
                                ? "Select Class first"
                                : "Select Section"}
                            </option>

                            {filteredSections.map(
                              (section) => (
                                <option
                                  key={section.id}
                                  value={section.id}
                                >
                                  {section.name}
                                </option>
                              )
                            )}
                          </select>
                        </Field>

                        <Field label="Student">
                          <select
                            value={selectedStudentId}
                            onChange={(e) =>
                              handleStudentChange(
                                e.target.value
                              )
                            }
                            disabled={
                              !selectedSectionId
                            }
                            className="input disabled:bg-slate-100"
                          >
                            <option value="">
                              {!selectedSectionId
                                ? "Select Section first"
                                : "Select Student"}
                            </option>

                            {filteredStudents.map(
                              (student) => (
                                <option
                                  key={student.id}
                                  value={student.id}
                                >
                                  {getStudentName(
                                    student
                                  )}{" "}
                                  -{" "}
                                  {
                                    student.admission_no
                                  }
                                </option>
                              )
                            )}
                          </select>
                        </Field>
                      </div>

                      {feeManagementName && (
                        <div className="mb-4 rounded-2xl border border-emerald-100 bg-gradient-to-r from-emerald-50 to-teal-50 p-4 shadow-sm">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-700">
                                Fee Management
                              </div>
                              <div className="mt-1 font-semibold text-slate-900">
                                {feeManagementName}
                              </div>
                              <div className="mt-1 text-xs text-slate-500">
                                Current academic year: {feeManagementAcademicYear}
                              </div>
                            </div>
                            <div className="text-right">
                              <div className="text-xs text-slate-500">
                                Current Fee
                              </div>
                              <div className="text-xl font-extrabold tracking-tight text-emerald-700">
                                {money(feeManagementAmount)}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      <div className="mt-4 grid gap-4 md:grid-cols-3">
                        <Field label="Manual Bill Number *">
                          <input
                            type="text"
                            value={manualBillNumber}
                            onChange={(e) =>
                              setManualBillNumber(e.target.value)
                            }
                            disabled={!selectedStudentId || saving}
                            placeholder="Enter physical bill number"
                            className="input disabled:bg-slate-100"
                            autoComplete="off"
                          />
                          <p className="mt-1 text-xs text-slate-500">
                            Enter the exact Bill Number printed on the physical/offline bill.
                          </p>
                        </Field>

                        <Field label="Manual Receipt Number *">
                          <input
                            type="text"
                            value={manualReceiptNumber}
                            onChange={(e) =>
                              setManualReceiptNumber(e.target.value)
                            }
                            disabled={saving}
                            placeholder="Enter physical receipt number"
                            className="input disabled:bg-slate-100"
                            autoComplete="off"
                          />
                          <p className="mt-1 text-xs text-slate-500">
                            Enter the exact Receipt Number printed on the physical/offline receipt.
                          </p>
                        </Field>

                        <Field label="Fee Bill Status">
                          <div className="input flex items-center bg-slate-50 text-slate-700">
                            {feeBills[0]
                              ? `Outstanding ${money(Number(feeBills[0].balance_amount || 0))}`
                              : loadingBills
                                ? "Checking current fee..."
                                : !selectedStudentId
                                  ? "Select Student first"
                                  : `Current Fee ${money(Number(feeManagementAmount || 0))}`}
                          </div>
                          <p className="mt-1 text-xs text-slate-500">
                            Bill number is manual; outstanding is read from Fee Management.
                          </p>
                        </Field>
                      </div>

                      <div className="mt-4 rounded-2xl border border-emerald-100 bg-white/80 p-4 shadow-sm">
                        <label className="flex cursor-pointer items-start gap-3">
                          <input type="checkbox" checked={includeInventory} disabled={!!editingId || !feeBills[0]} onChange={(event) => { setIncludeInventory(event.target.checked); if (event.target.checked) void loadInventoryForCollection(); }} className="mt-1 h-4 w-4 rounded border-slate-300 text-emerald-600 disabled:opacity-40" />
                          <span>
                            <span className="block text-sm font-bold text-slate-900">Add inventory items to this student’s bill</span>
                            <span className="mt-1 block text-xs text-slate-600">Issued quantities reduce stock and add the school’s sale price to the student’s outstanding balance.{selectedStudentId && !feeBills[0] ? " A current fee bill is required." : ""}</span>
                          </span>
                        </label>
                        {includeInventory && (loadingInventory ? <div className="mt-4 flex items-center gap-2 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> Loading inventory…</div> : <div className="mt-4 space-y-3">
                          {inventoryIssueLines.map((line, index) => {
                            const item = inventoryItems.find((candidate) => candidate.id === line.inventoryItemId);
                            return <div key={`inventory-${index}`} className="grid gap-3 md:grid-cols-[minmax(0,1fr)_150px_140px_auto] md:items-end">
                              <Field label="Inventory Item">
                                <select value={line.inventoryItemId} onChange={(event) => setInventoryIssueLines((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, inventoryItemId: event.target.value } : row))} className="input">
                                  <option value="">Select item</option>
                                  {inventoryItems.map((option) => <option key={option.id} value={option.id} disabled={inventoryIssueLines.some((row, rowIndex) => rowIndex !== index && row.inventoryItemId === option.id)}>{option.name}{option.size ? ` · ${option.size}` : ""} · stock {inventoryStock[option.id] || 0} {option.unit}</option>)}
                                </select>
                              </Field>
                              <Field label="Quantity">
                                <input type="number" min="0.001" step="0.001" max={item ? inventoryStock[item.id] || 0 : undefined} value={line.quantity} onChange={(event) => setInventoryIssueLines((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, quantity: event.target.value } : row))} className="input" />
                              </Field>
                              <Field label="Sale Price">
                                <div className="input flex items-center bg-slate-50">{item ? money(Number(item.selling_price)) : "—"}</div>
                              </Field>
                              <button type="button" onClick={() => setInventoryIssueLines((current) => current.filter((_, rowIndex) => rowIndex !== index))} disabled={inventoryIssueLines.length <= 1} className="rounded-lg border border-red-200 px-3 py-2.5 text-xs font-semibold text-red-600 disabled:opacity-40">Remove</button>
                            </div>;
                          })}
                          <button type="button" onClick={() => setInventoryIssueLines((current) => [...current, { inventoryItemId: "", quantity: "1" }])} className="rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs font-semibold text-emerald-700">+ Add inventory item</button>
                          <button type="button" onClick={addInventoryToStudentBill} disabled={saving || !feeBills[0]} className="ml-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{saving ? "Adding to bill…" : "Issue inventory & add optional fee"}</button>
                        </div>)}
                      </div>

                      {optionalFeeChoices.length > 0 && feeBills[0] && <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50/50 p-4">
                        <p className="text-sm font-bold text-slate-900">Optional Fees</p>
                        <p className="mt-1 text-xs text-slate-600">Select optional fees to add to this student’s bill and outstanding balance.</p>
                        <div className="mt-3 grid gap-2 sm:grid-cols-2">{optionalFeeChoices.map((item) => {
                          const alreadyAssigned = receiptFeeItems.some((fee) => fee.fee_category_id === item.categoryId);
                          const multiplier: Record<string, number> = { one_time: 1, annual: 1, monthly: 12, quarterly: 4, half_yearly: 2 };
                          return <label key={item.id} className="flex items-center gap-2 rounded-lg bg-white p-3 text-sm">
                          <input type="checkbox" checked={selectedOptionalFeeIds.includes(item.id)} disabled={alreadyAssigned} onChange={(event) => setSelectedOptionalFeeIds((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))} />
                          <span>{item.name}{alreadyAssigned ? " · Already assigned" : ""}</span><span className="ml-auto font-semibold">{money(item.amount * (multiplier[item.frequency] || 1))}</span>
                        </label>})}</div>
                        <button type="button" onClick={() => void addSelectedOptionalFees()} disabled={saving || !selectedOptionalFeeIds.length} className="mt-3 rounded-lg bg-blue-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{saving ? "Adding…" : "Add selected optional fees"}</button>
                      </div>}

                                            {/* Other Fee Option - Admin can add custom fee with comment */}
                                            {feeBills[0] && <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/50 p-4">
                                              <div className="flex items-center gap-2">
                                                <span className="text-sm font-bold text-slate-900">Other Fee</span>
                                                <span className="text-xs text-amber-700 bg-amber-100 px-2 py-0.5 rounded">Admin Entry</span>
                                              </div>
                                              <p className="mt-1 text-xs text-slate-600">Add a custom fee with comment. Amount entered by admin during collection increases student's outstanding.</p>
                                              <div className="mt-3 grid gap-3 md:grid-cols-2">
                                                <Field label="Fee Description / Comment *">
                                                  <input
                                                    type="text"
                                                    value={otherFeeDescription}
                                                    onChange={(e) => setOtherFeeDescription(e.target.value)}
                                                    placeholder="e.g., Late fee, Exam fee, Activity fee, etc."
                                                    className="input"
                                                    maxLength={200}
                                                  />
                                                </Field>
                                                <Field label="Amount *">
                                                  <div className="relative">
                                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">₹</span>
                                                    <input
                                                      type="number"
                                                      min="0.01"
                                                      step="0.01"
                                                      value={otherFeeAmount}
                                                      onChange={(e) => setOtherFeeAmount(e.target.value)}
                                                      placeholder="0.00"
                                                      className="input pl-8"
                                                    />
                                                  </div>
                                                </Field>
                                              </div>
                                              <button
                                                type="button"
                                                onClick={async () => {
                                                  if (!otherFeeDescription.trim() || !otherFeeAmount || Number(otherFeeAmount) <= 0) {
                                                    setError("Enter both description and amount for Other Fee.");
                                                    return;
                                                  }
                                                  if (!schoolId || !selectedStudentId || !feeBills[0]) {
                                                    setError("Select a student with a current fee bill first.");
                                                    return;
                                                  }
                                                  setSaving(true);
                                                  setError("");
                                                  try {
                                                    const userResult = await supabase.auth.getUser();
                                                    if (userResult.error || !userResult.data.user) throw new Error("No authenticated user found.");
                              
                                                    // Add the other fee as a new fee bill item
                                                    const newItem = {
                                                      school_id: schoolId,
                                                      bill_id: feeBills[0].id,
                                                      fee_structure_id: null,
                                                      fee_category_id: null,
                                                      description: `Other Fee: ${otherFeeDescription.trim()}`,
                                                      fee_type: "one_time",
                                                      amount: Number(otherFeeAmount),
                                                      discount: 0,
                                                      net_amount: Number(otherFeeAmount),
                                                    };
                              
                                                    const { data: insertedItem, error: insertError } = await supabase
                                                      .from("fee_bill_items")
                                                      .insert(newItem)
                                                      .select()
                                                      .single();
                              
                                                    if (insertError) throw new Error(insertError.message);
                              
                                                    // Recalculate bill totals
                                                    const { error: recalcError } = await supabase.rpc("recalculate_fee_bill", { p_bill_id: feeBills[0].id });
                                                    if (recalcError) throw new Error(recalcError.message);
                              
                                                    // Refresh the fee items
                                                    await loadReceiptFeeItems(feeBills[0].id);
                              
                                                    // Add to payment lines automatically
                                                    setReceiptPaymentLines((current) => [...current, { feeBillItemId: insertedItem.id, amount: otherFeeAmount }]);
                              
                                                    // Clear the form
                                                    setOtherFeeDescription("");
                                                    setOtherFeeAmount("");
                              
                                                    // Reload student bills to update outstanding
                                                    await loadStudentBills(selectedStudentId);
                              
                                                    setSuccess(`Other Fee "${otherFeeDescription.trim()}" of ${money(Number(otherFeeAmount))} added to bill. Outstanding increased.`);
                                                  } catch (err: any) {
                                                    setError(err?.message || "Unable to add Other Fee.");
                                                  } finally {
                                                    setSaving(false);
                                                  }
                                                }}
                                                disabled={saving || !otherFeeDescription.trim() || !otherFeeAmount}
                                                className="mt-3 rounded-lg bg-amber-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
                                              >
                                                {saving ? "Adding…" : "Add Other Fee to Bill"}
                                              </button>
                                            </div>}

                                            {receiptFeeItems.some(isEditableOtherFee) && (
                                              <div className="mt-3 space-y-2 rounded-xl border border-amber-200 bg-amber-50/40 p-3">
                                                <p className="text-xs font-semibold text-slate-700">Existing Other Fees — edit a description if it was entered incorrectly.</p>
                                                {receiptFeeItems.filter(isEditableOtherFee).map((item) => (
                                                  <div key={item.id} className="flex flex-col gap-2 rounded-lg bg-white p-3 sm:flex-row sm:items-center">
                                                    {editingOtherFeeItemId === item.id ? (
                                                      <>
                                                        <input
                                                          type="text"
                                                          value={editingOtherFeeText}
                                                          onChange={(event) => setEditingOtherFeeText(event.target.value)}
                                                          maxLength={200}
                                                          aria-label="Edit Other Fee description"
                                                          className="input min-w-0 flex-1"
                                                        />
                                                        <button type="button" onClick={() => void saveOtherFeeDescription(item)} disabled={saving || !editingOtherFeeText.trim()} className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">Save</button>
                                                        <button type="button" onClick={() => { setEditingOtherFeeItemId(null); setEditingOtherFeeText(""); }} disabled={saving} className="rounded-lg border px-3 py-2 text-xs font-semibold text-slate-600">Cancel</button>
                                                      </>
                                                    ) : (
                                                      <>
                                                        <span className="min-w-0 flex-1 break-words text-sm text-slate-800">{otherFeeDescriptionText(item)}</span>
                                                        <span className="text-xs font-semibold text-slate-600">{money(item.net_amount)}</span>
                                                        <button type="button" onClick={() => { setEditingOtherFeeItemId(item.id); setEditingOtherFeeText(otherFeeDescriptionText(item)); }} disabled={saving} className="rounded-lg border border-amber-300 px-3 py-2 text-xs font-semibold text-amber-800">Edit description</button>
                                                      </>
                                                    )}
                                                  </div>
                                                ))}
                                              </div>
                                            )}

                                            <div className="mt-4 rounded-2xl border border-blue-100 bg-white p-4 shadow-sm sm:p-5">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <h4 className="text-sm font-bold text-slate-900">Fee Categories & Payment Amounts</h4>
                            <p className="mt-1 text-xs text-slate-500">Select the categories actually being paid. One receipt can contain multiple categories.</p>
                          </div>
                          <div className="rounded-lg bg-blue-50 px-3 py-2 text-right">
                            <div className="text-[10px] font-semibold uppercase text-slate-500">This Collection</div>
                            <div className="text-sm font-bold text-blue-700">{money(receiptPaymentTotal)}</div>
                          </div>
                        </div>

                        <div className="mt-4 space-y-3">
                          {receiptPaymentLines.map((line, index) => {
                            const item = receiptFeeItems.find((candidate) => candidate.id === line.feeBillItemId);
                            return (
                              <div key={`${line.feeBillItemId}-${index}`} className="grid gap-3 rounded-2xl border border-slate-100 bg-slate-50/80 p-3 sm:p-4 md:grid-cols-[minmax(0,1fr)_180px_auto] md:items-end">
                                <Field label="Fee Category">
                                  <select
                                    value={line.feeBillItemId}
                                    onChange={(e) => setReceiptPaymentLines((current) => current.map((candidate, i) => i === index ? { ...candidate, feeBillItemId: e.target.value, amount: "" } : candidate))}
                                    className="input"
                                  >
                                    <option value="">Select Fee Category</option>
                                    {receiptFeeItems.map((feeItem) => (
                                      <option key={feeItem.id} value={feeItem.id} disabled={receiptPaymentLines.some((candidate, i) => i !== index && candidate.feeBillItemId === feeItem.id)}>
                                        {feeItem.description}{feeItem.inventory_sale_id ? " · Optional Inventory" : ""} — Due {money(feeItem.balance)}
                                      </option>
                                    ))}
                                  </select>
                                </Field>
                                <Field label="Amount">
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    max={item?.balance ?? undefined}
                                    value={line.amount}
                                    onChange={(e) => setReceiptPaymentLines((current) => current.map((candidate, i) => i === index ? { ...candidate, amount: e.target.value } : candidate))}
                                    placeholder="Enter amount"
                                    className="input"
                                  />
                                  {item && item.balance > 0 && (
                                    <div className="mt-1.5 flex gap-1.5">
                                      {[25, 50, 100].map((percent) => (
                                        <button
                                          key={percent}
                                          type="button"
                                          onClick={() => setReceiptPaymentLines((current) => current.map((candidate, i) => i === index ? { ...candidate, amount: (item.balance * percent / 100).toFixed(2) } : candidate))}
                                          className="rounded border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-600 hover:bg-slate-50"
                                        >
                                          {percent}%
                                        </button>
                                      ))}
                                      <button
                                        type="button"
                                        onClick={() => setReceiptPaymentLines((current) => current.map((candidate, i) => i === index ? { ...candidate, amount: item.balance.toFixed(2) } : candidate))}
                                        className="rounded border border-blue-200 bg-blue-50 px-2 py-1 text-[10px] font-semibold text-blue-700 hover:bg-blue-100"
                                      >
                                        Full
                                      </button>
                                    </div>
                                  )}
                                </Field>
                                <button
                                  type="button"
                                  onClick={() => setReceiptPaymentLines((current) => current.filter((_, i) => i !== index))}
                                  disabled={receiptPaymentLines.length <= 1}
                                  className="rounded-lg border border-red-200 px-3 py-2.5 text-xs font-semibold text-red-600 disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                  Remove
                                </button>
                              </div>
                            );
                          })}
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            const available = receiptFeeItems.find((item) => item.balance > 0 && !receiptPaymentLines.some((line) => line.feeBillItemId === item.id));
                            if (available) setReceiptPaymentLines((current) => [...current, { feeBillItemId: available.id, amount: "" }]);
                          }}
                          disabled={!receiptFeeItems.some((item) => item.balance > 0 && !receiptPaymentLines.some((line) => line.feeBillItemId === item.id))}
                          className="mt-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 disabled:opacity-40"
                        >
                          + Add Another Fee Category
                        </button>
                      </div>

                      {selectedStudent && (
                        <div className="mt-4 rounded-xl bg-white p-4">
                          <div className="grid gap-4 md:grid-cols-4">
                            <Detail
                              label="Student"
                              value={getStudentName(
                                selectedStudent
                              )}
                            />

                            <Detail
                              label="Admission No."
                              value={
                                selectedStudent.admission_no
                              }
                            />

                            <Detail
                              label="Class / Grade"
                              value={
                                selectedClass?.name || "-"
                              }
                            />

                            <Detail
                              label="Section"
                              value={
                                selectedSection?.name || "-"
                              }
                            />
                          </div>

                          <div className="mt-4 border-t pt-4">
                            {selectedBill ? (
                              <div className="grid gap-3 sm:grid-cols-4">
                                <Detail
                                  label="Gross Fee"
                                  value={money(Number(selectedBill.subtotal || 0))}
                                />
                                <Detail
                                  label="Concession"
                                  value={money(selectedBillConcession)}
                                />
                                <Detail
                                  label="Net Fee"
                                  value={money(selectedBillNetFee)}
                                />
                                <Detail
                                  label="Paid"
                                  value={money(Number(selectedBill.paid_amount || 0))}
                                />
                              </div>
                            ) : null}

                            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-100 bg-gradient-to-r from-rose-50 to-orange-50 p-4">
                              <div>
                                <div className="text-xs font-bold uppercase tracking-[0.12em] text-rose-600">
                                  Outstanding balance
                                </div>
                                <div className="mt-1 text-2xl font-extrabold tracking-tight text-rose-700">
                                {money(
                                  selectedBill
                                    ? Number(selectedBill.balance_amount)
                                    : feeBills.reduce(
                                        (total, bill) =>
                                          total + Number(bill.balance_amount || 0),
                                        0
                                      )
                                )}
                                </div>
                              </div>
                              <div className="rounded-xl bg-white/80 px-3 py-2 text-right shadow-sm">
                                <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Paying now</div>
                                <div className="text-lg font-extrabold text-blue-700">{money(receiptPaymentTotal)}</div>
                              </div>
                              {selectedBillConcession > 0 && (
                                <div className="mt-1 text-xs text-red-600">
                                  Concession has already been applied to this bill.
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {receiptType === "other_income" && (
                    <div className="rounded-xl border border-emerald-100 bg-emerald-50/50 p-5">
                      <h3 className="mb-4 font-semibold">
                        Other Income
                      </h3>

                      <div className="grid gap-4 md:grid-cols-2">
                        <Field label="Received From">
                          <input
                            type="text"
                            value={receivedFrom}
                            onChange={(e) =>
                              setReceivedFrom(
                                e.target.value
                              )
                            }
                            placeholder="Person / company / foundation"
                            className="input"
                          />
                        </Field>

                        <Field label="Income Category">
                          <select
                            value={incomeAccountId}
                            onChange={(e) =>
                              setIncomeAccountId(
                                e.target.value
                              )
                            }
                            className="input"
                          >
                            <option value="">
                              Select Income Category
                            </option>

                            {incomeAccountOptions.map(
                              (account) => (
                                <option
                                  key={account.id}
                                  value={account.id}
                                >
                                  {account.name}
                                </option>
                              )
                            )}
                          </select>
                        </Field>

                        <div className="md:col-span-2">
                          <Field label="Particulars">
                            <input
                              type="text"
                              value={particulars}
                              onChange={(e) =>
                                setParticulars(
                                  e.target.value
                                )
                              }
                              placeholder="Donation, rent, interest, miscellaneous income..."
                              className="input"
                            />
                          </Field>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="grid gap-4 md:grid-cols-2">
                    <Field label="Reference / Cheque / UTR">
                      <input
                        type="text"
                        value={referenceNumber}
                        onChange={(e) =>
                          setReferenceNumber(
                            e.target.value
                          )
                        }
                        placeholder="Optional reference"
                        className="input"
                      />
                    </Field>

                    <Field label="Notes">
                      <input
                        type="text"
                        value={notes}
                        onChange={(e) =>
                          setNotes(e.target.value)
                        }
                        placeholder="Optional notes"
                        className="input"
                      />
                    </Field>
                  </div>

                  <div className="rounded-xl border border-blue-100 bg-blue-50 p-5">
                    <div className="mb-4 flex items-center gap-2">
                      <CheckCircle2
                        size={18}
                        className="text-blue-600"
                      />

                      <h3 className="font-semibold">
                        Accounting Entry
                      </h3>
                    </div>

                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="rounded-lg bg-white p-4">
                        <div className="text-xs text-slate-500">
                          DEBIT
                        </div>

                        <div className="mt-1 font-semibold">
                          {selectedReceiveAccount?.name ||
                            "Cash / Bank"}
                        </div>

                        <div className="mt-2 text-lg font-bold text-emerald-600">
                          {money(numericAmount)}
                        </div>
                      </div>

                      <div className="rounded-lg bg-white p-4">
                        <div className="text-xs text-slate-500">
                          CREDIT
                        </div>

                        <div className="mt-1 font-semibold">
                          {selectedIncomeAccount?.name ||
                            (receiptType ===
                            "student_fee"
                              ? "Fee Income"
                              : "Income Account")}
                        </div>

                        <div className="mt-2 text-lg font-bold text-blue-600">
                          {money(numericAmount)}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-end gap-3">
                    <button
                      type="button"
                      onClick={
                        editingId
                          ? cancelEdit
                          : resetForm
                      }
                      disabled={saving}
                      className="inline-flex items-center gap-2 rounded-lg border px-5 py-2.5 font-semibold hover:bg-slate-50 disabled:opacity-50"
                    >
                      <RefreshCw size={16} />
                      {editingId
                        ? "Cancel"
                        : "Clear"}
                    </button>

                    <button
                      type="submit"
                      disabled={saving || loadingInventory}
                      className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {saving ? (
                        <>
                          <Loader2
                            size={17}
                            className="animate-spin"
                          />
                          Saving...
                        </>
                      ) : editingId ? (
                        <>
                          <Pencil size={17} />
                          Update Receipt
                        </>
                      ) : (
                        <>
                          <Plus size={17} />
                          Collect Fee & Generate Receipt
                        </>
                      )}
                    </button>
                  </div>
                </form>
              </section>}

              {!isCollectMode && !editingId && <section className="mt-6 overflow-hidden rounded-3xl border border-white bg-white shadow-[0_18px_55px_-30px_rgba(37,99,235,0.3)] no-print">
                <div className="flex flex-col gap-4 border-b px-4 py-4 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <h2 className="font-semibold">
                      Receipt History
                    </h2>

                    <p className="text-xs text-slate-500">
                      {filteredHistory.length} of {history.length} receipts
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                      <span className="text-slate-500">
                        Date range: <span className="font-semibold text-slate-700">{historyDateRangeLabel}</span>
                      </span>
                      <span className="font-bold text-emerald-700">
                        Total Collected: {money(filteredHistoryTotal)}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:flex lg:flex-wrap lg:items-center">
                    <select
                      value={historyTypeFilter}
                      onChange={(event) => {
                        setHistoryTypeFilter(event.target.value as ReceiptType | "all");
                        setHistoryCategoryFilter("all");
                      }}
                      className="min-w-0 w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm outline-none focus:border-blue-500 lg:w-auto lg:px-3"
                    >
                      <option value="all">All receipt types</option>
                      <option value="student_fee">Student Fee</option>
                      <option value="other_income">Other Income</option>
                    </select>

                    <select
                      value={historyCategoryFilter}
                      onChange={(event) => setHistoryCategoryFilter(event.target.value)}
                      className="min-w-0 w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm outline-none focus:border-blue-500 lg:w-auto lg:px-3"
                    >
                      <option value="all">
                        {historyTypeFilter === "other_income"
                          ? "All income categories"
                          : historyTypeFilter === "student_fee"
                            ? "All fee categories"
                            : "All categories"}
                      </option>
                      {historyCategories.map((category) => (
                        <option key={category} value={category}>{category}</option>
                      ))}
                    </select>

                    <select value={historyClassFilter} onChange={(event) => { setHistoryClassFilter(event.target.value); setHistorySectionFilter("all"); }} className="min-w-0 w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm outline-none focus:border-blue-500 lg:w-auto lg:px-3">
                      <option value="all">All classes</option>
                      {classes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>

                    <select value={historySectionFilter} onChange={(event) => setHistorySectionFilter(event.target.value)} className="min-w-0 w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm outline-none focus:border-blue-500 lg:w-auto lg:px-3">
                      <option value="all">All sections</option>
                      {historySections.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>

                    <input
                      type="date"
                      value={historyFromDate}
                      onChange={(event) => setHistoryFromDate(event.target.value)}
                      title="From date"
                      className="min-w-0 w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm outline-none focus:border-blue-500 lg:w-auto lg:px-3"
                    />

                    <input
                      type="date"
                      value={historyToDate}
                      onChange={(event) => setHistoryToDate(event.target.value)}
                      title="To date"
                      className="min-w-0 w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm outline-none focus:border-blue-500 lg:w-auto lg:px-3"
                    />

                    <button
                      type="button"
                      onClick={exportHistoryPDF}
                      className="inline-flex items-center gap-2 rounded-lg border border-red-200 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50"
                    >
                      PDF
                    </button>

                    <button
                      type="button"
                      onClick={exportHistoryExcel}
                      className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 px-3 py-2 text-sm font-semibold text-emerald-700 hover:bg-emerald-50"
                    >
                      Excel
                    </button>

                  <button
                    type="button"
                    onClick={async () => {
                      if (!schoolId) return;
                      setLoadingHistory(true);
                      try {
                        await loadHistory(schoolId);
                      } finally {
                        setLoadingHistory(false);
                      }
                    }}
                    disabled={loadingHistory}
                    className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm"
                  >
                    {loadingHistory ? (
                      <Loader2 size={15} className="animate-spin" />
                    ) : (
                      <RefreshCw size={15} />
                    )}
                    {loadingHistory ? "Loading..." : "Load dates"}
                  </button>
                  </div>
                </div>

                {filteredHistory.length === 0 ? (
                  <div className="p-10 text-center text-sm text-slate-500">
                    No receipts found.
                  </div>
                ) : (
                  <div className="max-w-full overflow-x-auto overscroll-x-contain touch-pan-x">
                    <table className="w-full min-w-[1150px]">
                      <thead className="bg-slate-50">
                        <tr>
                          <th className="whitespace-nowrap px-3 py-3 text-left text-xs text-slate-500">
                            Date
                          </th>

                          <th className="px-5 py-3 text-left text-xs text-slate-500">
                            Receipt No.
                          </th>

                          <th className="px-5 py-3 text-left text-xs text-slate-500">
                            Bill No.
                          </th>

                          <th className="px-5 py-3 text-left text-xs text-slate-500">
                            {historyCategoryColumnLabel}
                          </th>

                          <th className="px-5 py-3 text-left text-xs text-slate-500">
                            Debit
                          </th>

                          <th className="px-5 py-3 text-left text-xs text-slate-500">
                            Credit
                          </th>

                          <th className="px-5 py-3 text-left text-xs text-slate-500">
                            Particulars
                          </th>

                          <th className="px-5 py-3 text-right text-xs text-slate-500">
                            Amount
                          </th>

                          <th className="px-5 py-3 text-right text-xs text-slate-500">
                            Actions
                          </th>
                        </tr>
                      </thead>

                      <tbody className="divide-y">
                        {filteredHistory.map((row) => (
                          <tr key={row.id}>
                            <td className="whitespace-nowrap px-3 py-4 text-xs">
                              {dateDDMMYYYY(row.transaction_date)}
                            </td>

                            <td className="px-5 py-4 font-mono text-xs font-semibold text-slate-700">
                              {row.transaction_number ||
                                row.id.slice(0, 8)}
                            </td>

                            <td className="px-5 py-4 text-sm font-semibold text-slate-700">
                              {row.manual_bill_number || "—"}
                            </td>

                            <td className="max-w-[240px] px-5 py-4 text-xs font-semibold text-blue-700">
                              {getDisplayedHistoryCategories(row, historyCategoryFilter, accounts).join(", ") || "—"}
                            </td>

                            <td className="px-5 py-4 text-sm text-emerald-700">
                              {row.debit_account}
                            </td>

                            <td className="px-5 py-4 text-sm text-blue-700">
                              {row.credit_account}
                            </td>

                            <td className="max-w-[360px] px-5 py-4 text-sm font-medium text-slate-700">
                              {row.description}
                            </td>

                            <td className="px-5 py-4 text-right font-semibold text-emerald-600">
                              {money(getDisplayedHistoryAmount(row, historyCategoryFilter, accounts))}
                            </td>

                            <td className="px-5 py-4">
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    openView(row)
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold hover:bg-slate-50"
                                >
                                  <Eye size={14} />
                                  View
                                </button>

                                {schoolRole === "owner" && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => openEdit(row)}
                                      className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50"
                                    >
                                      <Pencil size={14} />
                                      Edit
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setDeleteTarget(row)}
                                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"
                                    >
                                      <Trash2 size={14} />
                                      Delete
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>

                      <tfoot>
                        <tr className="border-t-2 bg-slate-50">
                          <td
                            colSpan={8}
                            className="px-5 py-3 text-right text-sm font-bold text-slate-700"
                          >
                            Filtered Total
                          </td>
                          <td className="px-5 py-3 text-right text-base font-bold text-emerald-700">
                            {money(filteredHistoryTotal)}
                          </td>
                          <td className="px-5 py-3"></td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </section>}
            </>
          )}

          <div className="mt-6 grid gap-4 md:grid-cols-3 no-print">
            <InfoCard
              icon={<User size={20} />}
              title="Student Fee"
              text="Select Class, Section and Student, then enter the physical Bill Number manually before recording the payment."
            />

            <InfoCard
              icon={<Wallet size={20} />}
              title="Other Income"
              text="Record donations, rent, interest and other school income with the payer."
            />

            <InfoCard
              icon={<Landmark size={20} />}
              title="Double Entry"
              text="Cash/Bank is debited and Fee Income or the selected income account is credited."
            />
          </div>
        </div>

        {viewingId && (
          <ReceiptViewModal
            transactionId={viewingId}
            history={history}
            onClose={() => setViewingId(null)}
            onPrint={printReceipt}
            getTransaction={getTransaction}
            getTransactionEntries={getTransactionEntries}
            getPayment={getPayment}
            getBill={getBill}
            students={students}
            classes={classes}
            sections={sections}
            accounts={accounts}
            schoolName={schoolName}
            schoolLogoUrl={schoolLogoUrl}
          />
        )}

        {deleteTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 no-print">
            <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-red-100 text-red-600">
                  <Trash2 size={20} />
                </div>

                <div>
                  <h3 className="font-bold text-slate-900">
                    Delete Receipt?
                  </h3>

                  <p className="mt-1 text-sm leading-6 text-slate-500">
                    This will delete the receipt accounting transaction.
                    Student fee payments will also be removed and the
                    fee bill balance will be restored.
                  </p>
                </div>
              </div>

              <div className="mt-5 rounded-xl bg-slate-50 p-4 text-sm">
                <div className="font-semibold">
                  {deleteTarget.transaction_number ||
                    deleteTarget.id.slice(0, 8)}
                </div>

                <div className="mt-1 text-slate-500">
                  {deleteTarget.description}
                </div>

                <div className="mt-2 font-bold text-red-600">
                  {money(deleteTarget.amount)}
                </div>
              </div>

              <div className="mt-6 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() =>
                    setDeleteTarget(null)
                  }
                  disabled={saving}
                  className="rounded-lg border px-4 py-2.5 font-semibold"
                >
                  Cancel
                </button>

                <button
                  type="button"
                  onClick={deleteReceipt}
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2.5 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {saving ? (
                    <Loader2
                      size={16}
                      className="animate-spin"
                    />
                  ) : (
                    <Trash2 size={16} />
                  )}
                  Delete Receipt
                </button>
              </div>
            </div>
          </div>
        )}

        {viewingId && (
          <div
            id="receipt-print-area"
            className="hidden print:block"
          />
        )}
      </main>
    </>
  );
}

/* -------------------------------------------------------
 * View modal
 * ----------------------------------------------------- */

function ReceiptViewModal({
  transactionId,
  history,
  onClose,
  onPrint,
  getTransaction,
  getTransactionEntries,
  getPayment,
  getBill,
  students,
  classes,
  sections,
  accounts,
  schoolName,
  schoolLogoUrl,
}: {
  transactionId: string;
  history: ReceiptHistoryRow[];
  onClose: () => void;
  onPrint: () => void;
  getTransaction: (
    id: string
  ) => Promise<TransactionRow>;
  getTransactionEntries: (
    id: string
  ) => Promise<TransactionEntry[]>;
  getPayment: (
    id: string
  ) => Promise<FeePayment | null>;
  getBill: (
    id: string
  ) => Promise<FeeBill>;
  students: Student[];
  classes: ClassRow[];
  sections: SectionRow[];
  accounts: Account[];
  schoolName: string;
  schoolLogoUrl: string | null;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [transaction, setTransaction] =
    useState<TransactionRow | null>(null);

  const [entries, setEntries] =
    useState<TransactionEntry[]>([]);

  const [payment, setPayment] =
    useState<FeePayment | null>(null);

  const [bill, setBill] =
    useState<FeeBill | null>(null);

  const [concession, setConcession] =
    useState<number>(0);

  const [feeCategories, setFeeCategories] = useState<Array<{ description: string; amount: number }>>([]);

  const row = history.find(
    (item) => item.id === transactionId
  );

  useEffect(() => {
    let active = true;

    async function load() {
      try {
        setLoading(true);
        setError("");
        setFeeCategories([]);

        let transaction: TransactionRow;
        let entries: TransactionEntry[] = [];
        let payment: FeePayment | null = null;
        let bill: FeeBill | null = null;
        let concession = 0;

        if (row?.receipt_type === "student_fee" && row.reference_id) {
          payment = await getPayment(row.reference_id);
          if (!payment) throw new Error("Fee payment could not be found.");

          transaction = {
            id: payment.id,
            school_id: payment.school_id,
            transaction_number: payment.receipt_number,
            transaction_date: payment.payment_date,
            transaction_type: "receipt",
            description: row.description || `Fee collection - ${payment.receipt_number}`,
            reference_type: "fee_payment",
            reference_id: payment.id,
            created_by: payment.received_by,
          };

          if (payment.bill_id) {
            bill = await getBill(payment.bill_id);

            const client = createClient();
            const { data: concessions, error: concessionError } = await client
              .from("fee_concessions")
              .select("amount")
              .eq("school_id", payment.school_id)
              .eq("bill_id", payment.bill_id);

            if (concessionError) throw new Error(concessionError.message);

            concession = (concessions || []).reduce(
              (sum, item) => sum + Number(item.amount || 0),
              0
            );
          }

          // Load the exact categories paid by THIS payment. A bill may contain
          // many categories, but the receipt must only show its allocations.
          const client = createClient();
          const { data: allocationRows, error: allocationError } = await client
            .from("fee_payment_allocations")
            .select("amount, fee_bill_item_id")
            .eq("school_id", payment.school_id)
            .eq("payment_id", payment.id);

          if (allocationError) throw new Error(allocationError.message);

          const itemIds = Array.from(new Set(
            (allocationRows || [])
              .map((item) => item.fee_bill_item_id)
              .filter(Boolean) as string[]
          ));

          if (itemIds.length) {
            const { data: itemRows, error: itemError } = await client
              .from("fee_bill_items")
              .select("id, description")
              .eq("school_id", payment.school_id)
              .in("id", itemIds);
            if (itemError) throw new Error(itemError.message);

            const itemMap = new Map((itemRows || []).map((item) => [item.id, item.description]));
            setFeeCategories((allocationRows || []).map((allocation) => ({
              description: itemMap.get(allocation.fee_bill_item_id) || "Fee",
              amount: Number(allocation.amount || 0),
            })));
          } else {
            setFeeCategories([]);
          }

          const client2 = createClient();
          const { data: journal, error: journalError } = await client2
            .from("journal_entries")
            .select("id")
            .eq("school_id", payment.school_id)
            .eq("reference_type", "fee_payment")
            .eq("reference_id", payment.id)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();

          if (journalError) throw new Error(journalError.message);

          if (journal?.id) {
            const { data: lines, error: linesError } = await client2
              .from("journal_lines")
              .select("id, account_id, debit, credit, description")
              .eq("school_id", payment.school_id)
              .eq("journal_entry_id", journal.id);

            if (linesError) throw new Error(linesError.message);

            entries = (lines || []).map((line) => ({
              id: line.id,
              transaction_id: payment!.id,
              account_id: line.account_id,
              debit: Number(line.debit || 0),
              credit: Number(line.credit || 0),
              description: line.description || null,
            }));
          }
        } else {
          transaction = await getTransaction(transactionId);
          entries = await getTransactionEntries(transactionId);
        }

        if (!active) return;

        setTransaction(transaction);
        setEntries(entries);
        setPayment(payment);
        setBill(bill);
        setConcession(concession);
      } catch (err: any) {
        if (!active) return;

        setError(
          err?.message ||
            "Unable to load receipt."
        );
      } finally {
        if (active) setLoading(false);
      }
    }

    load();

    return () => {
      active = false;
    };
  }, [
    transactionId,
    getTransaction,
    getTransactionEntries,
    getPayment,
    getBill,
  ]);

  const debitEntry = entries.find(
    (entry) => Number(entry.debit || 0) > 0
  );

  const creditEntry = entries.find(
    (entry) => Number(entry.credit || 0) > 0
  );

  const debitAccount = accounts.find(
    (account) =>
      account.id === debitEntry?.account_id
  );

  const creditAccount = accounts.find(
    (account) =>
      account.id === creditEntry?.account_id
  );

  const student = students.find(
    (item) => item.id === payment?.student_id
  );

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/40 p-4 no-print">
      <div className="mx-auto max-w-3xl">
        <div className="rounded-2xl bg-white shadow-xl">
          <div className="flex items-center justify-between border-b px-6 py-4">
            <div>
              <h2 className="font-bold">
                Receipt Details
              </h2>

              <p className="text-xs text-slate-500">
                {transaction?.transaction_number ||
                  row?.transaction_number ||
                  transactionId.slice(0, 8)}
              </p>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={onPrint}
                disabled={loading}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white"
              >
                <Printer size={15} />
                PDF / Print
              </button>

              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border p-2"
              >
                <X size={17} />
              </button>
            </div>
          </div>

          <div
            id="receipt-print-area"
            className="p-6"
          >
            {loading ? (
              <div className="flex items-center justify-center p-12 text-sm text-slate-500">
                <Loader2
                  size={18}
                  className="mr-2 animate-spin"
                />
                Loading receipt...
              </div>
            ) : error ? (
              <div className="rounded-xl bg-red-50 p-4 text-sm text-red-700">
                {error}
              </div>
            ) : transaction ? (
              <>
                <div className="border-b pb-5 text-center">
                  {schoolLogoUrl && (
                    <img
                      src={schoolLogoUrl}
                      alt={`${schoolName} logo`}
                      className="mx-auto mb-3 max-h-16 max-w-40 object-contain print:max-h-20"
                    />
                  )}
                  <p className="mb-1 text-sm font-semibold text-slate-700">{schoolName}</p>
                  <div className="text-sm font-semibold text-blue-600">
                    ACCOUNTING RECEIPT
                  </div>

                  <h1 className="mt-1 text-2xl font-bold">
                    Receipt
                  </h1>

                  <p className="mt-1 text-sm text-slate-500">
                    {transaction.transaction_number ||
                      transaction.id.slice(0, 8)}
                  </p>
                </div>

                <div className="mt-6 grid gap-4 md:grid-cols-3">
                  <PrintDetail
                    label="Date"
                    value={
                      transaction.transaction_date
                    }
                  />

                  <PrintDetail
                    label="Type"
                    value={
                      transaction.reference_type ===
                      "fee_payment"
                        ? "Student Fee"
                        : "Other Income"
                    }
                  />

                  <PrintDetail
                    label="Amount"
                    value={money(
                      Number(
                        debitEntry?.debit ||
                          creditEntry?.credit ||
                          0
                      )
                    )}
                  />
                </div>

                {payment && (
                  <div className="mt-6 rounded-xl border p-5">
                    <h3 className="font-semibold">
                      Student Payment
                    </h3>

                    <div className="mt-4 grid gap-4 md:grid-cols-2">
                      <PrintDetail
                        label="Student"
                        value={
                          student
                            ? getStudentName(student)
                            : payment.student_id
                        }
                      />

                      <PrintDetail
                        label="Class"
                        value={
                          student?.class_id
                            ? classes.find((item) => item.id === student.class_id)?.name || "—"
                            : "—"
                        }
                      />

                      <PrintDetail
                        label="Section"
                        value={
                          student?.section_id
                            ? sections.find((item) => item.id === student.section_id)?.name || "—"
                            : "—"
                        }
                      />

                      <PrintDetail
                        label="Receipt Number"
                        value={payment.receipt_number}
                      />

                      <PrintDetail
                        label="Bill Number"
                        value={payment.manual_bill_number || bill?.bill_number || "—"}
                      />

                      <PrintDetail
                        label="Payment Method"
                        value={paymentMethodLabel(
                          payment.payment_method
                        )}
                      />

                      <PrintDetail
                        label="Reference"
                        value={
                          payment.reference_number ||
                          "-"
                        }
                      />

                      <PrintDetail
                        label="Notes"
                        value={
                          payment.notes || "-"
                        }
                      />


                    </div>

                    <div className="mt-5 rounded-xl border bg-slate-50 p-4">
                      <h4 className="font-semibold">Particulars</h4>
                      <div className="mt-2 text-sm font-semibold text-slate-700">
                        {student ? getStudentName(student) : "Student"}
                        {student?.class_id ? ` • ${classes.find((item) => item.id === student.class_id)?.name || "Class"}` : ""}
                      </div>
                    </div>

                    <div className="mt-4 rounded-xl border bg-slate-50 p-4">
                      <h4 className="font-semibold">Fee Categories Paid</h4>
                      <div className="mt-3 space-y-2">
                        {feeCategories.length ? feeCategories.map((item) => (
                          <div key={`${item.description}-${item.amount}`} className="flex items-center justify-between rounded-lg bg-white px-3 py-2 text-sm font-semibold text-slate-700">
                            <span>{item.description}</span>
                            <span>{money(item.amount)}</span>
                          </div>
                        )) : <div className="text-sm text-slate-500">—</div>}
                      </div>
                    </div>

                    {bill && (
                      <div className="mt-5 rounded-xl border bg-slate-50 p-4">
                        <h4 className="font-semibold">Fee Summary</h4>
                        <div className="mt-4 grid gap-3 sm:grid-cols-2">
                          <PrintDetail label="Gross Fee" value={money(bill.subtotal)} />
                          <PrintDetail label="Concession" value={money(concession)} />
                          <PrintDetail
                            label="Net Fee"
                            value={money(Math.max(Number(bill.subtotal || 0) - concession + Number(bill.late_fee || 0), 0))}
                          />
                          <PrintDetail label="Payment Received" value={money(payment.amount)} />
                          <PrintDetail label="Remaining Outstanding" value={money(bill.balance_amount)} />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {!payment && (
                  <div className="mt-6 rounded-xl border p-5">
                    <h3 className="font-semibold">
                      Other Income
                    </h3>

                    <p className="mt-3 text-sm leading-6 text-slate-600">
                      {transaction.description ||
                        "-"}
                    </p>
                  </div>
                )}

                <div className="mt-6 rounded-xl border p-5">
                  <h3 className="font-semibold">
                    Double Entry
                  </h3>

                  <div className="mt-4 grid gap-4 md:grid-cols-2">
                    <div className="rounded-lg bg-slate-50 p-4">
                      <div className="text-xs text-slate-500">
                        DEBIT
                      </div>

                      <div className="mt-1 font-semibold">
                        {debitAccount?.name ||
                          "Unknown"}
                      </div>

                      <div className="mt-2 font-bold text-emerald-600">
                        {money(
                          Number(
                            debitEntry?.debit || 0
                          )
                        )}
                      </div>
                    </div>

                    <div className="rounded-lg bg-slate-50 p-4">
                      <div className="text-xs text-slate-500">
                        CREDIT
                      </div>

                      <div className="mt-1 font-semibold">
                        {creditAccount?.name ||
                          "Unknown"}
                      </div>

                      <div className="mt-2 font-bold text-blue-600">
                        {money(
                          Number(
                            creditEntry?.credit || 0
                          )
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-8 border-t pt-5 text-center text-xs text-slate-400">
                  This receipt was generated from the school accounting system.
                </div>
              </>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------
 * Small UI components
 * ----------------------------------------------------- */

function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label className="mb-1 block text-sm font-medium text-slate-700">
        {label}
      </label>

      {children}
    </div>
  );
}

function Detail({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div>
      <div className="text-xs text-slate-500">
        {label}
      </div>

      <div className="mt-1 font-semibold">
        {value}
      </div>
    </div>
  );
}

function PrintDetail({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div>
      <div className="text-xs uppercase tracking-wide text-slate-500">
        {label}
      </div>

      <div className="mt-1 font-semibold text-slate-900">
        {value}
      </div>
    </div>
  );
}

function InfoCard({
  icon,
  title,
  text,
}: {
  icon: ReactNode;
  title: string;
  text: string;
}) {
  return (
    <div className="rounded-2xl border bg-white p-5">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
        {icon}
      </div>

      <h3 className="mt-4 font-semibold">
        {title}
      </h3>

      <p className="mt-1 text-sm leading-6 text-slate-500">
        {text}
      </p>
    </div>
  );
}
