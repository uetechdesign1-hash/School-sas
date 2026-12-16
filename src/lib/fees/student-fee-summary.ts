type FeeBill = {
  id: string;
  student_id: string;
  status?: string | null;
  total_amount: number | null;
  paid_amount: number | null;
  balance_amount: number | null;
};

type FeePayment = {
  bill_id: string | null;
  amount: number | null;
};

type CarryForward = {
  source_bill_id: string | null;
  amount: number | null;
  paid_amount?: number | null;
  status: string | null;
};

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

export function calculateCarriedForwardAmount(
  carryForwards: CarryForward[],
  bills: FeeBill[],
  payments: FeePayment[],
) {
  const billById = new Map(bills.map((bill) => [bill.id, bill]));
  const paidByBill = new Map<string, number>();
  const paymentCountByBill = new Map<string, number>();

  for (const payment of payments) {
    if (!payment.bill_id) continue;
    paidByBill.set(
      payment.bill_id,
      (paidByBill.get(payment.bill_id) || 0) + Number(payment.amount || 0),
    );
    paymentCountByBill.set(
      payment.bill_id,
      (paymentCountByBill.get(payment.bill_id) || 0) + 1,
    );
  }

  const carryBySourceBill = new Map<string, number>();
  let unlinkedCarry = 0;
  for (const carry of carryForwards) {
    const status = String(carry.status || "").toLowerCase();
    if (["cancelled", "void", "settled"].includes(status)) continue;

    const amount = Math.max(Number(carry.amount || 0), 0);
    if (carry.source_bill_id) {
      carryBySourceBill.set(
        carry.source_bill_id,
        (carryBySourceBill.get(carry.source_bill_id) || 0) + amount,
      );
    } else {
      unlinkedCarry += Math.max(amount - Number(carry.paid_amount || 0), 0);
    }
  }

  let total = unlinkedCarry;
  for (const [sourceBillId, carriedAmount] of carryBySourceBill) {
    const sourceBill = billById.get(sourceBillId);
    if (!sourceBill || sourceBill.status?.toLowerCase() === "cancelled") {
      total += carriedAmount;
      continue;
    }

    // Receipt rows are authoritative when an old bill balance is stale.
    const paidAmount = paymentCountByBill.has(sourceBillId)
      ? paidByBill.get(sourceBillId) || 0
      : Number(sourceBill.paid_amount || 0);
    const outstanding = Math.max(Number(sourceBill.total_amount || 0) - paidAmount, 0);
    total += Math.min(carriedAmount, outstanding);
  }

  return round2(total);
}

export function summarizeStudentFees(
  bills: FeeBill[],
  payments: FeePayment[],
  activeStudentIds: ReadonlySet<string>,
) {
  const eligibleBills = bills.filter(
    (bill) => (bill.status || "").toLowerCase() !== "cancelled",
  );
  const billIds = new Set(eligibleBills.map((bill) => bill.id));
  const studentByBill = new Map(
    eligibleBills.map((bill) => [bill.id, bill.student_id]),
  );
  const paidByStudent = new Map<string, number>();
  const receiptPaidByStudent = new Map<string, number>();

  let assigned = 0;
  let pending = 0;

  for (const bill of eligibleBills) {
    assigned = round2(assigned + Number(bill.total_amount || 0));
    paidByStudent.set(
      bill.student_id,
      round2(
        (paidByStudent.get(bill.student_id) || 0) +
          Number(bill.paid_amount || 0),
      ),
    );

    if (
      activeStudentIds.has(bill.student_id) &&
      (bill.status || "").toLowerCase() !== "carried_forward"
    ) {
      pending = round2(
        pending + Math.max(Number(bill.balance_amount || 0), 0),
      );
    }
  }

  for (const payment of payments) {
    if (!payment.bill_id) continue;
    const studentId = studentByBill.get(payment.bill_id);
    if (!studentId) continue;
    receiptPaidByStudent.set(
      studentId,
      round2(
        (receiptPaidByStudent.get(studentId) || 0) +
          Number(payment.amount || 0),
      ),
    );
  }

  for (const [studentId, amount] of receiptPaidByStudent) {
    paidByStudent.set(studentId, amount);
  }

  return {
    assigned,
    collected: round2(
      [...paidByStudent.values()].reduce((total, amount) => total + amount, 0),
    ),
    pending,
    billIds,
  };
}
