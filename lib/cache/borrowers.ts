import { createClient } from "@supabase/supabase-js";
import { unstable_cache } from "next/cache";
import { computeBorrowerNextCollectionById } from "@/lib/compute-borrower-next-collection";
import type { Borrower } from "@/components/borrower/borrower-list";
import { installmentDots } from "@/lib/payment-schedule/installment-dots";
import {
  amountPaidOnInstallment,
  isInstallmentFullyPaid,
  nextCollectionsForDisplay,
  nextFutureScheduleForCollection,
  remainingOnInstallment,
} from "@/lib/payment-schedule/schedule-balances";
import type {
  AccountRow,
  AccountComputedMetrics,
} from "@/components/borrower/borrower-accounts-section";

const ACCOUNT_ID_IN_CHUNK = 120;

function createSupabaseAdmin() {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) {
    return createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    );
  }
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceRoleKey);
}

async function enrichBorrowerBatch(
  supabase: ReturnType<typeof createSupabaseAdmin>,
  rawBorrowers: Borrower[],
): Promise<Borrower[]> {
  const borrowerIds = rawBorrowers.map((b) => b.id);
  if (borrowerIds.length === 0) return rawBorrowers;

  const { data: accountRows } = await supabase
    .from("accounts")
    .select(
      "id, borrower_id, principal_amount, schedule_mode, interest_rate, status, type, interest_type",
    )
    .in("borrower_id", borrowerIds)
    .is("deleted_at", null);

  const accounts = (accountRows ?? []) as Array<{
    id: string;
    borrower_id: string;
    principal_amount: number | null;
    schedule_mode: string | null;
    interest_rate: number | null;
    status: string | null;
    type: string | null;
    interest_type: string | null;
  }>;
  const accountsByBorrower = new Map<string, typeof accounts>();
  for (const a of accounts) {
    const list = accountsByBorrower.get(a.borrower_id) ?? [];
    list.push(a);
    accountsByBorrower.set(a.borrower_id, list);
  }
  const allAccountIds = accounts.map((a) => a.id);
  const accountIdsByBorrower = new Map<string, string[]>();
  for (const a of accounts) {
    const list = accountIdsByBorrower.get(a.borrower_id) ?? [];
    list.push(a.id);
    accountIdsByBorrower.set(a.borrower_id, list);
  }

  if (allAccountIds.length === 0) {
    return rawBorrowers.map((b) => ({
      ...b,
      has_accounts: false,
      all_accounts_pending: false,
      pending_principal_total: 0,
      next_collection_date: null,
      next_collection_amount: 0,
      accounts_count: 0,
    }));
  }

  // Chunk the account ids (PostgREST echoes the query in a response header,
  // which overflows Node's fetch past ~350 ids) and paginate each chunk so no
  // borrower is truncated by a single-query limit.
  const batchSize = 1000;
  type ScheduleRow = {
    id: string;
    account_id: string;
    due_date: string;
    amount_due: number | null;
    amount_paid: number | null;
    remaining_amount: number | null;
    status: string;
  };
  const loadChunk = async (chunk: string[]) => {
    const out: ScheduleRow[] = [];
    let from = 0;
    while (true) {
      const { data: batch, error } = await supabase
        .from("payment_schedules")
        .select(
          "id, account_id, due_date, amount_due, amount_paid, remaining_amount, status",
        )
        .in("account_id", chunk)
        .order("due_date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + batchSize - 1);
      if (error) {
        console.error(error);
        break;
      }
      if (!batch || batch.length === 0) break;
      out.push(...(batch as ScheduleRow[]));
      if (batch.length < batchSize) break;
      from += batchSize;
    }
    return out;
  };
  const chunks: string[][] = [];
  for (let c = 0; c < allAccountIds.length; c += ACCOUNT_ID_IN_CHUNK) {
    chunks.push(allAccountIds.slice(c, c + ACCOUNT_ID_IN_CHUNK));
  }
  // The chunks are independent, so they load side by side.
  const scheduleRows = (await Promise.all(chunks.map(loadChunk))).flat();
  // Chunks are each sorted; restore the global due_date order across them.
  scheduleRows.sort(
    (a, b) => a.due_date.localeCompare(b.due_date) || a.id.localeCompare(b.id),
  );

  const schedules = scheduleRows;
  const overdueByBorrower = new Map<string, { total: number; count: number }>();

  const scheduleStatsByAccount = new Map<
    string,
    {
      total_schedules: number;
      paid_schedules_count: number;
    }
  >();
  const accountToBorrower = new Map<string, string>();

  type BorrowerScheduleItem = {
    due_date: string;
    amount: number;
    amount_paid: number;
    remaining: number;
    status: string;
  };
  const allSchedulesByBorrower = new Map<string, BorrowerScheduleItem[]>();
  const totalPaidByBorrower = new Map<string, number>();
  const totalRemainingByBorrower = new Map<string, number>();

  for (const a of accounts) {
    accountToBorrower.set(a.id, a.borrower_id);
  }
  for (const s of schedules) {
    const borrowerId = accountToBorrower.get(s.account_id);
    if (!borrowerId) continue;
    const stats = scheduleStatsByAccount.get(s.account_id) ?? {
      total_schedules: 0,
      paid_schedules_count: 0,
    };
    scheduleStatsByAccount.set(s.account_id, {
      total_schedules: stats.total_schedules + 1,
      paid_schedules_count:
        stats.paid_schedules_count + (s.status === "paid" ? 1 : 0),
    });

    const paid = amountPaidOnInstallment(s);
    const remaining = remainingOnInstallment(s);
    totalPaidByBorrower.set(
      borrowerId,
      (totalPaidByBorrower.get(borrowerId) ?? 0) + paid,
    );
    totalRemainingByBorrower.set(
      borrowerId,
      (totalRemainingByBorrower.get(borrowerId) ?? 0) + remaining,
    );
    const list = allSchedulesByBorrower.get(borrowerId) ?? [];
    list.push({
      due_date: s.due_date,
      amount: remaining,
      amount_paid: paid,
      remaining,
      status: s.status,
    });
    allSchedulesByBorrower.set(borrowerId, list);

    if (s.status !== "overdue") continue;

    const prev = overdueByBorrower.get(borrowerId) ?? {
      total: 0,
      count: 0,
    };

    overdueByBorrower.set(borrowerId, {
      total: prev.total + (s.amount_due ?? 0),
      count: prev.count + 1,
    });
  }
  const nextById = computeBorrowerNextCollectionById(
    borrowerIds,
    accounts,
    schedules,
  );

  return rawBorrowers.map((b) => {
    const accIds = accountIdsByBorrower.get(b.id) ?? [];
    const borrowerAccounts = accountsByBorrower.get(b.id) ?? [];
    const allPending =
      borrowerAccounts.length > 0 &&
      borrowerAccounts.every((a) => a.status === "pending");
    const pendingPrincipal = allPending
      ? borrowerAccounts.reduce(
          (sum, a) => sum + Number(a.principal_amount ?? 0),
          0,
        )
      : 0;
    const overdue = overdueByBorrower.get(b.id) ?? {
      total: 0,
      count: 0,
    };
    const n = nextById[b.id] ?? {
      next_collection_date: null,
      next_collection_amount: 0,
    };
    const totalPaid = totalPaidByBorrower.get(b.id) ?? 0;
    const totalRemaining = totalRemainingByBorrower.get(b.id) ?? 0;
    return {
      ...b,
      has_accounts: accIds.length > 0,
      all_accounts_pending: allPending,
      pending_principal_total: pendingPrincipal,
      next_collection_date: n.next_collection_date,
      next_collection_amount: n.next_collection_amount,
      next_collection_amounts: n.next_collection_amounts,
      next_collection_status: n.next_collection_status,
      overdue_total: overdue.total,
      overdue_count: overdue.count,
      accounts_count: n.accounts_count,
      account_schedules: n.account_schedules,
      overdue_schedules: n.overdue_schedules,
      manual_total_principal: n.manual_total_principal,
      manual_total_paid: n.manual_total_paid,
      manual_total_remaining: n.manual_total_remaining,
      manual_accounts_count: n.manual_accounts_count,
      total_paid: totalPaid,
      total_remaining: totalRemaining,
      total_expected: totalPaid + totalRemaining,
      all_schedules: allSchedulesByBorrower.get(b.id) ?? [],
    };
  });
}

async function fetchAllBorrowersData() {
  const supabase = createSupabaseAdmin();

  const { data: borrowerRows, error: borrowerError } = await supabase
    .from("borrowers")
    // Named columns: `*` would also drag along the notes canvas JSON.
    .select(
      `id, first_name, last_name, contact, created_at, borrower_categories ( category:categories ( id, name, color ) ), borrower_notes ( count )`,
    )
    .is("deleted_at", null)
    .order("created_at", { ascending: false });

  if (borrowerError) {
    throw borrowerError;
  }

  const rawBorrowers = (borrowerRows ?? []) as unknown as Borrower[];
  return enrichBorrowerBatch(supabase, rawBorrowers);
}

export const getAllBorrowersData = unstable_cache(
  fetchAllBorrowersData,
  ["borrowers-all"],
  { revalidate: 60, tags: ["borrowers"] },
);

async function fetchBorrowerById(id: string) {
  const supabase = createSupabaseAdmin();

  const { data: borrower, error } = await supabase
    .from("borrowers")
    .select(
      `
      *,
      category:categories(*)
    `,
    )
    .eq("id", id)
    .is("deleted_at", null)
    .single();

  if (error) {
    throw error;
  }

  return borrower;
}

export function getBorrowerById(id: string) {
  return unstable_cache(fetchBorrowerById, ["borrower-by-id"], {
    revalidate: 60,
    tags: ["borrowers", `borrower-${id}`],
  })(id);
}

/**
 * A borrower's notes, newest arrangement first. Uncached: notes are edited and
 * reordered in place, and the page keeps them fresh through its own query.
 */
export async function getBorrowerNotes(
  borrowerId: string,
): Promise<Record<string, unknown>[] | null> {
  const supabase = createSupabaseAdmin();
  const { data, error } = await supabase
    .from("borrower_notes")
    .select("*")
    .eq("borrower_id", borrowerId)
    .order("sort_order", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: false });
  if (!error) return data ?? [];

  // Older databases don't have sort_order yet.
  if (error.message.includes("sort_order")) {
    const fallback = await supabase
      .from("borrower_notes")
      .select("*")
      .eq("borrower_id", borrowerId)
      .order("created_at", { ascending: false });
    return fallback.error ? null : (fallback.data ?? []);
  }
  return null;
}

async function fetchBorrowerAccountsWithSchedules(borrowerId: string) {
  const supabase = createSupabaseAdmin();

  const { data: accounts } = await supabase
    .from("accounts")
    .select("*")
    .eq("borrower_id", borrowerId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });

  const accountList = (accounts ?? []) as AccountRow[];
  const initialMetrics: Record<string, AccountComputedMetrics> = {};

  if (accountList.length > 0) {
    const accountIds = accountList.map((a) => a.id);
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const monthStart = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
    const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const nextMonthStart = `${nextMonth.getFullYear()}-${pad(nextMonth.getMonth() + 1)}-01`;

    // Independent of each other, and the payments are cut to this month in the
    // database instead of loading every payment ever recorded.
    const [{ data: schedulesData }, { data: paymentsData }] = await Promise.all(
      [
        supabase
          .from("payment_schedules")
          .select(
            "id, account_id, due_date, amount_due, amount_paid, remaining_amount, status",
          )
          .in("account_id", accountIds)
          .order("due_date", { ascending: true }),
        supabase
          .from("schedule_payments")
          .select("amount, payment_schedules!inner(account_id)")
          .in("payment_schedules.account_id", accountIds)
          .gte("payment_date", monthStart)
          .lt("payment_date", nextMonthStart),
      ],
    );

    const scheduleRows = schedulesData ?? [];
    const byAccount = new Map<string, typeof scheduleRows>();
    scheduleRows.forEach((row) => {
      const prev = byAccount.get(row.account_id) ?? [];
      prev.push(row);
      byAccount.set(row.account_id, prev);
    });

    const paymentsByAccount = new Map<string, number>();
    for (const payment of (paymentsData ?? []) as unknown as {
      amount: number | null;
      payment_schedules:
        | { account_id: string }
        | { account_id: string }[]
        | null;
    }[]) {
      if (payment.amount == null) continue;
      const schedule = Array.isArray(payment.payment_schedules)
        ? payment.payment_schedules[0]
        : payment.payment_schedules;
      if (!schedule) continue;
      paymentsByAccount.set(
        schedule.account_id,
        (paymentsByAccount.get(schedule.account_id) ?? 0) +
          Number(payment.amount),
      );
    }

    accountList.forEach((account) => {
      const rows = byAccount.get(account.id) ?? [];
      const totalPayment = rows.reduce(
        (sum, row) => sum + Number(row.amount_due ?? 0),
        0,
      );
      const amountPaid = rows.reduce(
        (sum, row) => sum + amountPaidOnInstallment(row),
        0,
      );
      const amountLeftToPayRaw = rows.reduce(
        (sum, row) => sum + remainingOnInstallment(row),
        0,
      );
      const amountLeftToPayRolling = rows
        .filter((row) => row.status !== "partial")
        .reduce((sum, row) => sum + remainingOnInstallment(row), 0);
      const principal = Number(account.principal_amount ?? 0);
      const interestRate = Number(account.interest_rate ?? 0);
      const isManual = account.schedule_mode === "manual";
      const isRolling = isManual && account.interest_type === "rolling";
      const isFlatManual = isManual && !isRolling;
      const manualFlatTotal = isFlatManual
        ? principal * (1 + interestRate / 100)
        : 0;
      const amountLeftToPay = isFlatManual
        ? Math.max(0, manualFlatTotal - amountPaid)
        : isRolling
          ? amountLeftToPayRolling
          : amountLeftToPayRaw;
      const rollingContract = isRolling ? amountPaid + amountLeftToPay : 0;
      const profitToMake = isFlatManual
        ? manualFlatTotal - principal
        : isRolling
          ? Math.max(0, rollingContract - principal)
          : Math.max(0, totalPayment - principal);
      const nextUnpaid = nextFutureScheduleForCollection(rows);
      const nextCollections = nextCollectionsForDisplay(rows).map((r) => ({
        due_date: r.due_date,
        amount: remainingOnInstallment(r),
        amount_due: Math.max(0, Number(r.amount_due ?? 0)),
        status: r.status,
      }));
      const overdueRows = rows.filter(
        (row) => row.status === "overdue" && !isInstallmentFullyPaid(row),
      );
      const daysSinceRelease = account.release_date
        ? Math.max(
            0,
            Math.floor(
              (Date.now() - new Date(account.release_date).getTime()) /
                86400000,
            ),
          )
        : 0;
      const termMonths = Number(account.term_months) || 0;
      const freq = account.payment_frequency;
      const installments = isManual
        ? Number(account.term_installments) || termMonths || 1
        : freq === "custom"
          ? Number(account.term_installments) || 1
          : freq === "bimonthly"
            ? termMonths * 2 || 1
            : freq === "weekly"
              ? termMonths * 4 || 1
              : termMonths || 1;
      const profitPerSchedule = profitToMake / installments;

      initialMetrics[account.id] = {
        amountLeftToPay,
        profitToMake,
        daysSinceRelease,
        profitPerSchedule,
        nextCollectionDate: nextUnpaid?.due_date ?? null,
        nextCollectionAmount: nextUnpaid
          ? remainingOnInstallment(nextUnpaid)
          : 0,
        nextCollectionAmountDue: nextUnpaid
          ? Math.max(0, Number(nextUnpaid.amount_due ?? 0))
          : 0,
        nextCollectionStatus: nextUnpaid?.status ?? null,
        nextUnpaidScheduleId: nextUnpaid?.id ?? null,
        nextCollections,
        installments: installmentDots(rows),
        overdueCount: overdueRows.length,
        overdueTotal: overdueRows.reduce(
          (sum, row) => sum + remainingOnInstallment(row),
          0,
        ),
        overdueSchedules: [...overdueRows]
          .sort((a, b) => a.due_date.localeCompare(b.due_date))
          .map((row) => ({
            due_date: row.due_date,
            amount: remainingOnInstallment(row),
          })),
        totalDue: isFlatManual ? manualFlatTotal : totalPayment,
        totalPaid: amountPaid,
        amountPaidThisMonth: paymentsByAccount.get(account.id) ?? 0,
        term_months: account.term_months,
        term_installments: account.term_installments,
        schedule_mode: account.schedule_mode,
      };
    });
  }

  return { accountList, initialMetrics };
}

export function getBorrowerAccountsWithSchedules(borrowerId: string) {
  return unstable_cache(
    fetchBorrowerAccountsWithSchedules,
    ["borrower-accounts"],
    {
      revalidate: 60,
      tags: ["borrower-accounts", `borrower-accounts-${borrowerId}`],
    },
  )(borrowerId);
}

async function fetchDeletedBorrowers() {
  const supabase = createSupabaseAdmin();

  const { data: borrowers } = await supabase
    .from("borrowers")
    .select("*")
    .not("deleted_at", "is", null)
    .order("deleted_at", { ascending: false });

  return (borrowers ?? []) as Borrower[];
}

export const getDeletedBorrowers = unstable_cache(
  fetchDeletedBorrowers,
  ["deleted-borrowers"],
  { revalidate: 60, tags: ["deleted-borrowers"] },
);

/**
 * Uncached on purpose: the client keeps this in React Query and refetches on
 * realtime borrower/category changes, which can land before any server-side
 * tag invalidation would.
 */
export async function getBorrowerSearchList() {
  const supabase = createSupabaseAdmin();

  const { data, error } = await supabase
    .from("borrowers")
    .select(
      `id, first_name, last_name, contact,
       borrower_categories ( category:categories ( id, name, color, sort_order ) )`,
    )
    .is("deleted_at", null)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return data ?? [];
}

async function fetchAllDeletedAccounts() {
  const supabase = createSupabaseAdmin();

  const { data: accounts } = await supabase
    .from("accounts")
    .select(
      `*, borrower:borrowers(id, first_name, last_name), ${PROGRESS_SCHEDULES}`,
    )
    .not("deleted_at", "is", null)
    .order("deleted_at", { ascending: false });

  return withProgress(accounts ?? []) as unknown as Array<
    AccountRow & {
      borrower: { id: string; first_name: string; last_name: string } | null;
      progress: DeletedAccountProgress;
    }
  >;
}

const PROGRESS_SCHEDULES =
  "payment_schedules(amount_due, amount_paid, remaining_amount, status)";

/**
 * How far each deleted account had got before it was deleted, from its
 * embedded schedules (which are then dropped from the row).
 */
function withProgress(rows: unknown[]) {
  return rows.map((row) => {
    const { payment_schedules: schedules, ...account } = row as Record<
      string,
      unknown
    > & {
      payment_schedules?: Array<{
        amount_due: number | null;
        amount_paid: number | null;
        remaining_amount: number | null;
        status: string;
      }> | null;
    };
    const list = schedules ?? [];
    return {
      ...account,
      progress: {
        paidCount: list.filter((s) => isInstallmentFullyPaid(s)).length,
        total: list.length,
        paid: list.reduce((sum, s) => sum + amountPaidOnInstallment(s), 0),
        due: list.reduce(
          (sum, s) => sum + Math.max(0, Number(s.amount_due ?? 0)),
          0,
        ),
      } satisfies DeletedAccountProgress,
    };
  });
}

/** How much of a deleted account had been paid. */
export type DeletedAccountProgress = {
  paidCount: number;
  total: number;
  paid: number;
  due: number;
};

export const getAllDeletedAccounts = unstable_cache(
  fetchAllDeletedAccounts,
  ["deleted-accounts-with-progress"],
  { revalidate: 60, tags: ["deleted-accounts"] },
);

async function fetchDeletedAccountsForBorrower(borrowerId: string) {
  const supabase = createSupabaseAdmin();

  const { data: accounts } = await supabase
    .from("accounts")
    .select(`*, ${PROGRESS_SCHEDULES}`)
    .eq("borrower_id", borrowerId)
    .not("deleted_at", "is", null)
    .order("deleted_at", { ascending: false });

  return withProgress(accounts ?? []) as unknown as Array<
    AccountRow & { progress: DeletedAccountProgress }
  >;
}

export const getDeletedAccountsForBorrower = unstable_cache(
  fetchDeletedAccountsForBorrower,
  ["deleted-accounts-for-borrower-with-progress"],
  { revalidate: 60, tags: ["deleted-accounts"] },
);

type UpcomingAccountRow = {
  id: string;
  borrower_id: string;
  principal_amount: number | null;
  schedule_mode: string | null;
  interest_rate: number | null;
  status: string | null;
  type: string | null;
  interest_type: string | null;
};

type UpcomingScheduleRow = {
  id: string;
  account_id: string;
  due_date: string;
  amount_due: number | null;
  amount_paid: number | null;
  remaining_amount: number | null;
  status: string;
};

async function fetchUpcomingBorrowersData(
  todayIso: string,
): Promise<Borrower[]> {
  const supabase = createSupabaseAdmin();

  const [y, m, d] = todayIso.split("-").map(Number);
  const plusDate = new Date(y, m - 1, d);
  plusDate.setDate(plusDate.getDate() + 14);
  const todayPlus14 = [
    plusDate.getFullYear(),
    String(plusDate.getMonth() + 1).padStart(2, "0"),
    String(plusDate.getDate()).padStart(2, "0"),
  ].join("-");

  // Fetch account_ids with pending/partial schedules due in the next 14 days
  const { data: pendingData } = await supabase
    .from("payment_schedules")
    .select("account_id")
    .in("status", ["pending", "partial"])
    .gte("due_date", todayIso)
    .lte("due_date", todayPlus14);

  const relevantAccountIds = [
    ...new Set(
      (pendingData ?? []).map((r: { account_id: string }) => r.account_id),
    ),
  ];
  if (relevantAccountIds.length === 0) return [];

  const { data: accountRows } = await supabase
    .from("accounts")
    .select(
      "id, borrower_id, principal_amount, schedule_mode, interest_rate, status, type, interest_type",
    )
    .in("id", relevantAccountIds)
    .is("deleted_at", null);

  const accounts = (accountRows ?? []) as UpcomingAccountRow[];
  const borrowerIds = [...new Set(accounts.map((a) => a.borrower_id))];
  if (borrowerIds.length === 0) return [];

  const [borrowerResult, scheduleResult] = await Promise.all([
    supabase
      .from("borrowers")
      .select(
        "*, borrower_categories(category:categories(id, name, color)), borrower_notes(count)",
      )
      .in("id", borrowerIds)
      .is("deleted_at", null),
    supabase
      .from("payment_schedules")
      .select(
        "id, account_id, due_date, amount_due, amount_paid, remaining_amount, status",
      )
      .in(
        "account_id",
        accounts.map((a) => a.id),
      )
      .gte("due_date", todayIso)
      .order("due_date", { ascending: true })
      .order("id", { ascending: true }),
  ]);

  const rawBorrowers = (borrowerResult.data ?? []) as Borrower[];
  const schedules = (scheduleResult.data ?? []) as UpcomingScheduleRow[];

  const accountsByBorrower = new Map<string, UpcomingAccountRow[]>();
  const accountIdsByBorrower = new Map<string, string[]>();
  const accountToBorrower = new Map<string, string>();
  for (const a of accounts) {
    const l1 = accountsByBorrower.get(a.borrower_id) ?? [];
    l1.push(a);
    accountsByBorrower.set(a.borrower_id, l1);
    const l2 = accountIdsByBorrower.get(a.borrower_id) ?? [];
    l2.push(a.id);
    accountIdsByBorrower.set(a.borrower_id, l2);
    accountToBorrower.set(a.id, a.borrower_id);
  }

  const nextById = computeBorrowerNextCollectionById(
    borrowerIds,
    accounts,
    schedules,
  );

  // Pre-compute: earliest future pending/partial due date per account,
  // sourced directly from the raw schedules (not the pre-computed next-due
  // which may already be a past-due date).
  const futureNextByAccount = new Map<
    string,
    { due_date: string; amount: number }
  >();
  for (const s of schedules) {
    if (s.status !== "pending" && s.status !== "partial") continue;
    const existing = futureNextByAccount.get(s.account_id);
    if (!existing || s.due_date < existing.due_date) {
      futureNextByAccount.set(s.account_id, {
        due_date: s.due_date,
        amount: remainingOnInstallment(s),
      });
    }
  }

  const enriched: Borrower[] = rawBorrowers.map((b) => {
    const accIds = accountIdsByBorrower.get(b.id) ?? [];
    const borrowerAccounts = accountsByBorrower.get(b.id) ?? [];
    const allPending =
      borrowerAccounts.length > 0 &&
      borrowerAccounts.every((a) => a.status === "pending");
    const pendingPrincipal = allPending
      ? borrowerAccounts.reduce(
          (sum, a) => sum + Number(a.principal_amount ?? 0),
          0,
        )
      : 0;
    const n = nextById[b.id] ?? {
      next_collection_date: null,
      next_collection_amount: 0,
    };
    // Pick the earliest future schedule across all borrower accounts
    let upcomingDate: string | null = null;
    let upcomingAmount = 0;
    for (const accId of accIds) {
      const f = futureNextByAccount.get(accId);
      if (f && (!upcomingDate || f.due_date < upcomingDate)) {
        upcomingDate = f.due_date;
        upcomingAmount = f.amount;
      }
    }
    return {
      ...b,
      has_accounts: accIds.length > 0,
      all_accounts_pending: allPending,
      pending_principal_total: pendingPrincipal,
      next_collection_date: upcomingDate,
      next_collection_amount: upcomingAmount || n.next_collection_amount,
      next_collection_amounts: n.next_collection_amounts,
      next_collection_status: n.next_collection_status,
      overdue_total: n.overdue_total,
      overdue_count: n.overdue_count,
      accounts_count: n.accounts_count,
      account_schedules: n.account_schedules,
      overdue_schedules: n.overdue_schedules,
      manual_total_principal: n.manual_total_principal,
      manual_total_paid: n.manual_total_paid,
      manual_total_remaining: n.manual_total_remaining,
      manual_accounts_count: n.manual_accounts_count,
    };
  });

  const filtered = enriched.filter(
    (b) =>
      b.next_collection_date != null &&
      b.next_collection_date >= todayIso &&
      b.next_collection_date <= todayPlus14,
  );

  filtered.sort((a, b) => {
    const da = a.next_collection_date ?? "0000-01-01";
    const db = b.next_collection_date ?? "0000-01-01";
    return da.localeCompare(db);
  });

  return filtered;
}

export const getUpcomingBorrowersData = fetchUpcomingBorrowersData;
