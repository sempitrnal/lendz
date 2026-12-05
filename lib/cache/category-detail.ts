import { createClient } from "@supabase/supabase-js";
import {
  isInstallmentFullyPaid,
  remainingOnInstallment,
} from "@/lib/payment-schedule/schedule-balances";
import { computeBorrowerNextCollectionById } from "@/lib/compute-borrower-next-collection";
import {
  auditAccount,
  isHiddenCategory,
  type AuditAccountInput,
} from "@/lib/principal-audit";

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

export type CategoryDetailData = {
  category: {
    id: string;
    name: string;
    color: string | null;
  } | null;
  borrowers: Array<{
    id: string;
    first_name: string;
    last_name: string;
    contact: string | null;
    created_at: string;
  }>;
  borrowersWithAccountsCount: number;
  moneyToCollect: number;
  nextCollectionDate: string | null;
  nextCollectionTotal: number;
  overdueCount: number;
  overdueTotal: number;
  borrowerAccountCountById: Record<string, number>;
  borrowerNextCollectionById: Record<
    string,
    ReturnType<typeof computeBorrowerNextCollectionById>[string]
  >;
};

export async function getCategoryDetailPageData(
  categoryId: string,
): Promise<CategoryDetailData> {
  const supabase = createSupabaseAdmin();

  const { data: categoryRow } = await supabase
    .from("categories")
    .select("*")
    .eq("id", categoryId)
    .single();

  const category = categoryRow
    ? {
        id: String(categoryRow.id),
        name: String(categoryRow.name),
        color: (categoryRow.color as string | null) ?? null,
      }
    : null;

  const { data: assigned } = await supabase
    .from("borrower_categories")
    .select(
      `
      borrower:borrowers (
        id,
        first_name,
        last_name,
        contact,
        created_at,
        deleted_at
      )
    `,
    )
    .eq("category_id", categoryId);

  const borrowers = (assigned ?? [])
    .map((row: any) => row.borrower)
    .filter(Boolean)
    .map((b: any) => ({
      id: String(b.id),
      first_name: String(b.first_name),
      last_name: String(b.last_name),
      contact: (b.contact as string | null) ?? null,
      created_at: String(b.created_at),
      borrower_categories: b.borrower_categories ?? [],
    })) as Array<{
    id: string;
    first_name: string;
    last_name: string;
    contact: string | null;
    created_at: string;
    borrower_categories: any[];
  }>;
  const borrowerIds = borrowers.map((b) => b.id);
  // Left out of "left to collect", as on the principal audit: deleted
  // borrowers, and those in inactive palautang (unless that's this category).
  const skipped = new Set<string>(
    (
      (assigned ?? []) as unknown as Array<{
        borrower: { id: string; deleted_at: string | null } | null;
      }>
    )
      .filter((row) => row.borrower?.deleted_at)
      .map((row) => String(row.borrower!.id)),
  );

  let accountRows: Array<{
    id: string;
    borrower_id: string;
    principal_amount: number | null;
    schedule_mode?: string | null;
  }> = [];
  let scheduleRows: Array<{
    account_id: string;
    due_date: string;
    amount_due: number | null;
    amount_paid: number | null;
    remaining_amount: number | null;
    status: string;
  }> = [];

  if (borrowerIds.length > 0) {
    const { data: accountsData } = await supabase
      .from("accounts")
      .select(
        "id, borrower_id, principal_amount, schedule_mode, type, status, payment_frequency, term_months, term_installments, release_date",
      )
      .in("borrower_id", borrowerIds)
      .is("deleted_at", null);
    accountRows = (accountsData ?? []) as Array<{
      id: string;
      borrower_id: string;
      principal_amount: number | null;
      schedule_mode?: string | null;
    }>;

    if (!category || !isHiddenCategory(category.name)) {
      const { data: hiddenRows } = await supabase
        .from("borrower_categories")
        .select("borrower_id, category:categories!inner(name)")
        .in("borrower_id", borrowerIds);
      type Named = { name: string } | null;
      const rows = (hiddenRows ?? []) as unknown as Array<{
        borrower_id: string;
        category: Named | Named[];
      }>;
      for (const row of rows) {
        const cat = Array.isArray(row.category)
          ? row.category[0]
          : row.category;
        if (cat?.name && isHiddenCategory(cat.name))
          skipped.add(String(row.borrower_id));
      }
    }

    const accountIds = accountRows.map((account) => account.id);
    if (accountIds.length > 0) {
      const { data: schedulesData } = await supabase
        .from("payment_schedules")
        .select(
          "account_id, due_date, amount_due, amount_paid, remaining_amount, status",
        )
        .in("account_id", accountIds)
        .order("due_date", { ascending: true });
      scheduleRows = (schedulesData ?? []) as Array<{
        account_id: string;
        due_date: string;
        amount_due: number | null;
        amount_paid: number | null;
        remaining_amount: number | null;
        status: string;
      }>;
    }
  }

  const borrowerAccountCountById = accountRows.reduce<Record<string, number>>(
    (acc, row) => {
      acc[row.borrower_id] = (acc[row.borrower_id] ?? 0) + 1;
      return acc;
    },
    {},
  );
  const borrowersWithAccountsCount = Object.values(
    borrowerAccountCountById,
  ).filter((count) => count > 0).length;

  const unpaidSchedules = scheduleRows
    .filter((schedule) => !isInstallmentFullyPaid(schedule))
    .sort((a, b) => a.due_date.localeCompare(b.due_date));

  // Principal left, worked out the same way as the principal audit: the
  // principal in each payment times those still open, less what's already
  // been paid on part-paid ones.
  const schedulesByAccount = new Map<string, typeof scheduleRows>();
  for (const row of scheduleRows) {
    const list = schedulesByAccount.get(row.account_id) ?? [];
    list.push(row);
    schedulesByAccount.set(row.account_id, list);
  }
  const moneyToCollect =
    Math.round(
      accountRows.reduce(
        (sum, a) =>
          skipped.has(a.borrower_id)
            ? sum
            : sum +
              auditAccount(
                a as AuditAccountInput,
                schedulesByAccount.get(a.id) ?? [],
              ).left,
        0,
      ) * 100,
    ) / 100;

  const nextCollectionCandidates = unpaidSchedules.sort((a, b) =>
    a.due_date.localeCompare(b.due_date),
  );
  const nextCollectionDate = nextCollectionCandidates[0]?.due_date ?? null;
  const nextCollectionTotal = nextCollectionDate
    ? nextCollectionCandidates
        .filter((schedule) => schedule.due_date === nextCollectionDate)
        .reduce((sum, schedule) => sum + remainingOnInstallment(schedule), 0)
    : 0;

  const overdueSchedules = scheduleRows.filter(
    (s) => s.status === "overdue" && !isInstallmentFullyPaid(s),
  );
  const overdueCount = overdueSchedules.length;
  const overdueTotal = overdueSchedules.reduce(
    (sum, s) => sum + remainingOnInstallment(s),
    0,
  );

  const borrowerNextCollectionById = computeBorrowerNextCollectionById(
    borrowerIds,
    accountRows,
    scheduleRows,
  );

  return {
    category,
    borrowers,
    borrowersWithAccountsCount,
    moneyToCollect,
    nextCollectionDate,
    nextCollectionTotal,
    overdueCount,
    overdueTotal,
    borrowerAccountCountById,
    borrowerNextCollectionById,
  };
}
