import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildAudit,
  type AuditAccountInput,
  type AuditBorrowerInput,
  type AuditCategory,
  type AuditSchedule,
} from "@/lib/principal-audit";

type Db = Pick<SupabaseClient, "from">;
type Embedded<T> = T | T[] | null;
const one = <T>(value: Embedded<T>): T | null =>
  Array.isArray(value) ? (value[0] ?? null) : value;

const PAGE = 1000;
const ID_CHUNK = 150;

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** Every row of a query, a page at a time. */
async function allRows<T>(
  fetchPage: (
    from: number,
    to: number,
  ) => PromiseLike<{
    data: unknown[] | null;
    error: { message: string } | null;
  }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await fetchPage(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

type AccountRow = AuditAccountInput & {
  borrowers: Embedded<{
    id: string;
    first_name: string | null;
    last_name: string | null;
    deleted_at: string | null;
    borrower_categories: Array<{
      category: Embedded<{
        name: string;
        color: string | null;
        sort_order: number | null;
      }>;
    }> | null;
  }>;
};

/**
 * The principal audit's data: every account that isn't deleted, of a
 * borrower that isn't deleted, with their categories and installments.
 */
export async function loadPrincipalAudit(supabase: Db) {
  const rows = await allRows<AccountRow>((from, to) =>
    supabase
      .from("accounts")
      .select(
        "id, borrower_id, principal_amount, type, status, payment_frequency, term_months, term_installments, schedule_mode, release_date, borrowers!inner(id, first_name, last_name, deleted_at, borrower_categories(category:categories(name, color, sort_order)))",
      )
      .is("deleted_at", null)
      .order("id")
      .range(from, to),
  );
  const accounts = rows.filter((a) => !one(a.borrowers)?.deleted_at);

  const schedules: AuditSchedule[] = [];
  for (const ids of chunks(
    accounts.map((a) => a.id),
    ID_CHUNK,
  )) {
    schedules.push(
      ...(await allRows<AuditSchedule>((from, to) =>
        supabase
          .from("payment_schedules")
          .select(
            "account_id, amount_due, amount_paid, remaining_amount, status",
          )
          .in("account_id", ids)
          .order("id")
          .range(from, to),
      )),
    );
  }

  const borrowers = new Map<string, AuditBorrowerInput>();
  for (const a of accounts) {
    const b = one(a.borrowers);
    if (!b || borrowers.has(b.id)) continue;
    const categories: AuditCategory[] = (b.borrower_categories ?? [])
      .map((row) => one(row.category))
      .filter((c): c is NonNullable<typeof c> => c !== null)
      .map((c) => ({
        name: c.name,
        color: c.color,
        order: c.sort_order ?? Number.POSITIVE_INFINITY,
      }));
    borrowers.set(b.id, {
      id: b.id,
      name: `${b.first_name ?? ""} ${b.last_name ?? ""}`.trim() || "unnamed",
      categories,
    });
  }

  return buildAudit({
    borrowers: [...borrowers.values()],
    accounts,
    schedules,
  });
}
