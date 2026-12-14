type Account = {
  id: string;
  name: string;
  account_type: string;
};

type Journal = {
  id: string;
  entry_date: string;
  reference_id: string | null;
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

export type IncomePosting = {
  kind: "income";
  accountName: string;
  entryId: string;
  date: string;
  amount: number;
};

function toAmount(value: number | string | null) {
  return Number(value || 0) || 0;
}

export function buildIncomePostings(
  accounts: Account[],
  journals: Journal[],
  journalLines: JournalLine[],
  transactions: Transaction[],
  transactionEntries: TransactionEntry[],
  supersededTransactionIds: ReadonlySet<string>,
): IncomePosting[] {
  const postings: IncomePosting[] = [];
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const journalById = new Map(journals.map((journal) => [journal.id, journal]));
  const journalReferenceIds = new Set(
    journals
      .map((journal) => journal.reference_id)
      .filter((id): id is string => Boolean(id)),
  );

  for (const line of journalLines) {
    const journal = journalById.get(line.journal_entry_id);
    const account = accountById.get(line.account_id);
    if (
      !journal ||
      !account ||
      account.account_type.toLowerCase() !== "income"
    ) {
      continue;
    }

    const amount = toAmount(line.credit) - toAmount(line.debit);
    if (!journal.entry_date || amount === 0) continue;
    postings.push({
      kind: "income",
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
      accountName: account.name,
      entryId: entry.transaction_id,
      date: transaction.transaction_date,
      amount,
    });
  }

  return postings;
}
