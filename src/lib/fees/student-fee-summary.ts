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

function round2(value: number) {
  return Math.round(value * 100) / 100;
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
