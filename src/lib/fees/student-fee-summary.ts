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
  target_bill_id?: string | null;
  amount: number | null;
  paid_amount?: number | null;
  status: string | null;
};

type CarryForwardBillItem = {
  id: string;
  bill_id: string;
  description: string | null;
  net_amount: number | null;
  amount?: number | null;
  discount?: number | null;
};

type FeePaymentAllocation = {
  fee_bill_item_id: string | null;
  amount: number | null;
};

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

export function calculateCarriedForwardAmount(
  carryForwards: CarryForward[],
  bills: FeeBill[],
  payments: FeePayment[],
  billItems: CarryForwardBillItem[] = [],
  allocations: FeePaymentAllocation[] = [],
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
  const carryByTargetBill = new Map<
    string,
    { amount: number; sourceCarries: Map<string, number>; unlinkedAmount: number }
  >();
  const sourceOutstanding = (sourceBillId: string | null, amount: number) => {
    if (!sourceBillId) return amount;
    const sourceBill = billById.get(sourceBillId);
    if (!sourceBill || sourceBill.status?.toLowerCase() === "cancelled") {
      return amount;
    }

    // Receipt rows are authoritative when an old bill balance is stale.
    const paidAmount = paymentCountByBill.has(sourceBillId)
      ? paidByBill.get(sourceBillId) || 0
      : Number(sourceBill.paid_amount || 0);
    return Math.min(
      amount,
      Math.max(Number(sourceBill.total_amount || 0) - paidAmount, 0),
    );
  };

  for (const carry of carryForwards) {
    const status = String(carry.status || "").toLowerCase();
    if (["cancelled", "void", "settled"].includes(status)) continue;

    const amount = Math.max(Number(carry.amount || 0), 0);
    if (status === "applied" && carry.target_bill_id) {
      const target = carryByTargetBill.get(carry.target_bill_id) || {
        amount: 0,
        sourceCarries: new Map<string, number>(),
        unlinkedAmount: 0,
      };
      target.amount += amount;
      if (carry.source_bill_id) {
        target.sourceCarries.set(
          carry.source_bill_id,
          (target.sourceCarries.get(carry.source_bill_id) || 0) + amount,
        );
      } else {
        target.unlinkedAmount += amount;
      }
      carryByTargetBill.set(carry.target_bill_id, target);
      continue;
    }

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
    total += sourceOutstanding(sourceBillId, carriedAmount);
  }

  const paidByItem = new Map<string, number>();
  for (const allocation of allocations) {
    if (!allocation.fee_bill_item_id) continue;
    paidByItem.set(
      allocation.fee_bill_item_id,
      (paidByItem.get(allocation.fee_bill_item_id) || 0) +
        Number(allocation.amount || 0),
    );
  }
  for (const [targetBillId, carry] of carryByTargetBill) {
    const sourceAmount = [...carry.sourceCarries].reduce(
      (sum, [sourceBillId, amount]) =>
        sum + sourceOutstanding(sourceBillId, amount),
      carry.unlinkedAmount,
    );
    const targetBillItems = billItems.filter(
      (item) => item.bill_id === targetBillId,
    );
    const carriedItems = targetBillItems.filter((item) =>
      /\s-\s\d{4}\s*[-–/]\s*\d{2,4}\s*$/.test(item.description || ""),
    );
    if (carriedItems.length === 0) {
      total += Math.min(carry.amount, sourceAmount);
      continue;
    }

    const targetAmount = carriedItems.reduce(
      (sum, item) =>
        sum +
        Math.max(
          Number(
            item.net_amount ??
              Number(item.amount || 0) - Number(item.discount || 0),
          ),
          0,
        ),
      0,
    );
    const paidOnTargetBill = carriedItems.reduce(
      (sum, item) => sum + (paidByItem.get(item.id) || 0),
      0,
    );
    const allocatedOnTargetBill = targetBillItems.reduce(
      (sum, item) => sum + (paidByItem.get(item.id) || 0),
      0,
    );
    const unallocatedTargetPayments = Math.max(
      (paidByBill.get(targetBillId) || 0) - allocatedOnTargetBill,
      0,
    );
    const carriedAmount = Math.min(
      carry.amount,
      sourceAmount,
      targetAmount,
    );
    total += Math.max(
      carriedAmount - paidOnTargetBill - unallocatedTargetPayments,
      0,
    );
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
