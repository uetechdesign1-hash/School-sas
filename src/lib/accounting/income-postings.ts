type Account = {
  id: string;
  code?: string | null;
  name: string;
  account_type: string;
};

type Journal = {
  id: string;
  entry_date: string;
  reference_id: string | null;
  source_table?: string | null;
  source_record_id?: string | null;
  reference_type?: string | null;
};

type JournalLine = {
  journal_entry_id: string;
  account_id: string;
  debit: number | string | null;
  credit: number | string | null;
};

type Transaction = {
  id: string;
  transaction_date: string;
};

type TransactionEntry = {
  transaction_id: string;
  account_id: string;
  debit: number | string | null;
  credit: number | string | null;
};

type FeePayment = {
  id: string;
  payment_date: string;
  amount: number | string | null;
};

export type IncomePosting = {
  kind: "income";
  accountCode: string | null;
  accountName: string;
  entryId: string;
  date: string;
  amount: number;
};

const STUDENT_FEE_ACCOUNT_NAMES = new Set([
  "fees",
  "fee income",
  "fees income",
  "student fees",
  "student fee income",
]);

export function isStudentFeeIncome(
  account: Pick<Account, "code" | "name">,
) {
  const code = account.code?.trim().toLowerCase();
  if (code) return code === "student_fees";

  const name = account.name.trim().toLowerCase();
  return (
    STUDENT_FEE_ACCOUNT_NAMES.has(name) ||
    name.startsWith("student fee ")
  );
}

function toAmount(value: number | string | null) {
  return Number(value || 0) || 0;
}

export function buildIncomePostings(
  accounts: Account[],
  journals: Journal[],
  journalLines: JournalLine[],
  feePayments: FeePayment[],
  transactions: Transaction[],
  transactionEntries: TransactionEntry[],
  supersededTransactionIds: ReadonlySet<string>,
): IncomePosting[] {
  const postings: IncomePosting[] = [];
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const journalById = new Map(journals.map((journal) => [journal.id, journal]));
  const feePaymentIds = new Set(feePayments.map((payment) => payment.id));
  const feePaymentJournalIds = new Set(
    journals
      .filter(
        (journal) =>
          journal.reference_type?.toLowerCase() === "fee_payment" ||
          journal.source_table?.toLowerCase() === "fee_payments" ||
          (journal.reference_id !== null &&
            feePaymentIds.has(journal.reference_id)) ||
          (journal.source_record_id !== null &&
            journal.source_record_id !== undefined &&
            feePaymentIds.has(journal.source_record_id)),
      )
      .map((journal) => journal.id),
  );
  const journalReferenceIds = new Set(
    journals
      .map((journal) => journal.reference_id)
      .filter((id): id is string => Boolean(id)),
  );

  // Receipt records keep fee income accurate even when an accounting journal is stale.
  for (const payment of feePayments) {
    const amount = toAmount(payment.amount);
    if (!payment.payment_date || amount === 0) continue;
    postings.push({
      kind: "income",
      accountCode: "STUDENT_FEES",
      accountName: "Student Fees",
      entryId: payment.id,
      date: payment.payment_date,
      amount,
    });
  }

  for (const line of journalLines) {
    const journal = journalById.get(line.journal_entry_id);
    const account = accountById.get(line.account_id);
    if (
      !journal ||
      feePaymentJournalIds.has(journal.id) ||
      !account ||
      account.account_type.toLowerCase() !== "income"
    ) {
      continue;
    }

    const amount = toAmount(line.credit) - toAmount(line.debit);
    if (!journal.entry_date || amount === 0) continue;
    postings.push({
      kind: "income",
      accountCode: account.code ?? null,
      accountName: account.name,
      entryId: journal.id,
      date: journal.entry_date,
      amount,
    });
  }

  const transactionById = new Map(
    transactions.map((transaction) => [transaction.id, transaction]),
  );
  for (const entry of transactionEntries) {
    if (
      feePaymentIds.has(entry.transaction_id) ||
      journalReferenceIds.has(entry.transaction_id) ||
      supersededTransactionIds.has(entry.transaction_id)
    ) {
      continue;
    }
    const transaction = transactionById.get(entry.transaction_id);
    const account = accountById.get(entry.account_id);
    if (
      !transaction ||
      !account ||
      account.account_type.toLowerCase() !== "income"
    ) {
      continue;
    }

    const amount = toAmount(entry.credit) - toAmount(entry.debit);
    if (!transaction.transaction_date || amount === 0) continue;
    postings.push({
      kind: "income",
      accountCode: account.code ?? null,
      accountName: account.name,
      entryId: entry.transaction_id,
      date: transaction.transaction_date,
      amount,
    });
  }

  return postings;
}
