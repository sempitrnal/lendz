import {
  amountPaidOnInstallment,
  isInstallmentFullyPaid,
} from "@/lib/payment-schedule/schedule-balances";
import { principalShare } from "@/lib/checklist/profit";

/**
 * The principal audit: every account's principal (the money lent, no
 * interest), added up per borrower and per category. Borrowers in the
 * "inactive palautang" category are left out.
 *
 * "Still out" is the principal not yet paid back: each installment carries an
 * even share of the principal, and what is paid on it counts toward that share
 * first (the way the app counts profit), so profit only starts once the share
 * is covered.
 */

/** Borrowers in a category with this name (any case) are left out. */
export const HIDDEN_CATEGORY = "inactive palautang";

export type AuditAccountInput = {
  id: string;
  borrower_id: string;
  principal_amount: number | null;
  type: string | null;
  status: string | null;
  payment_frequency: string | null;
  term_months: number | null;
  term_installments?: number | null;
  schedule_mode?: string | null;
  release_date?: string | null;
};

export type AuditSchedule = {
  account_id: string;
  amount_due: number | null;
  amount_paid: number | null;
  remaining_amount: number | null;
  status: string;
};

export type AuditCategory = {
  name: string;
  color: string | null;
  order: number;
};

export type AuditBorrowerInput = {
  id: string;
  name: string;
  categories: AuditCategory[];
};

export type AuditAccountState = "active" | "pending" | "completed";

export type AuditAccount = {
  id: string;
  type: string | null;
  state: AuditAccountState;
  releaseDate: string | null;
  principal: number;
  /** Principal not paid back yet. */
  left: number;
  /** The working behind `left`, to show it. */
  calc: AuditCalc;
};

/**
 * How `left` is worked out: each payment less its interest is the principal
 * in it, times the payments not made yet, less what was already paid on
 * part-paid ones.
 */
export type AuditCalc = {
  /** One payment ("schedule"). */
  payment: number;
  /** The interest in one payment. */
  interest: number;
  /** The principal in one payment: payment − interest. */
  share: number;
  /** Payments in all, and those not paid in full yet. */
  total: number;
  open: number;
  /** Paid already on the part-paid ones, counted toward their principal. */
  partial: number;
};

export type AuditBorrower = {
  id: string;
  name: string;
  /** Their other categories: they're counted once, under the first. */
  alsoIn: string[];
  accounts: AuditAccount[];
  principal: number;
  left: number;
};

export type AuditGroup = {
  name: string;
  color: string | null;
  borrowers: AuditBorrower[];
  principal: number;
  left: number;
  accounts: number;
};

export type AuditTotals = {
  principal: number;
  left: number;
  borrowers: number;
  accounts: number;
  hiddenBorrowers: number;
};

/** A borrower left out (inactive palautang), with what they'd add. */
export type AuditHidden = {
  id: string;
  name: string;
  /** Their other categories, besides inactive palautang. */
  categories: string[];
  principal: number;
  left: number;
};

const cents = (n: number) => Math.round(n * 100) / 100;

export const isHiddenCategory = (name: string) =>
  name.trim().toLowerCase() === HIDDEN_CATEGORY;

/** One account's principal and how much of it is still out. */
export function auditAccount(
  account: AuditAccountInput,
  schedules: AuditSchedule[],
): AuditAccount {
  const principal = Math.max(0, Number(account.principal_amount ?? 0));
  const pending = account.status === "pending";
  // The principal in one payment, to the centavo, as it's worked out by hand.
  const share = cents(principalShare(account));
  // The usual payment: the most common amount due (a last odd one aside).
  const counts = new Map<number, number>();
  for (const s of schedules) {
    const due = cents(Number(s.amount_due ?? 0));
    counts.set(due, (counts.get(due) ?? 0) + 1);
  }
  const payment =
    [...counts.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 0;
  const openRows = schedules.filter((s) => !isInstallmentFullyPaid(s));
  const partial = cents(
    openRows.reduce(
      (sum, s) => sum + Math.min(amountPaidOnInstallment(s), share),
      0,
    ),
  );
  // Payment − interest = the principal in each; times those not paid yet,
  // less what was already paid on part-paid ones. Never more than was lent.
  let left = pending
    ? principal
    : schedules.length === 0
      ? principal
      : openRows.length === schedules.length && partial === 0
        ? principal // nothing paid yet: the whole loan
        : Math.min(principal, Math.max(0, share * openRows.length - partial));
  left = cents(left);
  return {
    id: account.id,
    type: account.type,
    state: pending
      ? "pending"
      : schedules.length > 0 && left < 1
        ? "completed"
        : "active",
    releaseDate: account.release_date?.slice(0, 10) ?? null,
    principal: cents(principal),
    left: left < 1 && !pending ? 0 : left,
    calc: {
      payment,
      interest: cents(Math.max(0, payment - share)),
      share: cents(share),
      total: schedules.length,
      open: openRows.length,
      partial,
    },
  };
}

/**
 * Every borrower with an account, grouped by their first category (by the
 * category's own order, uncategorized last), A to Z within a group, each with
 * their accounts and totals. Borrowers in the hidden category are counted in
 * `hiddenBorrowers` and left out of everything else.
 */
export function buildAudit({
  borrowers,
  accounts,
  schedules,
}: {
  borrowers: AuditBorrowerInput[];
  accounts: AuditAccountInput[];
  schedules: AuditSchedule[];
}): {
  groups: AuditGroup[];
  totals: AuditTotals;
  hidden: AuditHidden[];
} {
  const schedulesByAccount = new Map<string, AuditSchedule[]>();
  for (const s of schedules) {
    const list = schedulesByAccount.get(s.account_id) ?? [];
    list.push(s);
    schedulesByAccount.set(s.account_id, list);
  }
  const accountsByBorrower = new Map<string, AuditAccountInput[]>();
  for (const a of accounts) {
    const list = accountsByBorrower.get(a.borrower_id) ?? [];
    list.push(a);
    accountsByBorrower.set(a.borrower_id, list);
  }

  let hiddenBorrowers = 0;
  const hidden: AuditHidden[] = [];
  const groups = new Map<string, AuditGroup & { order: number }>();
  for (const borrower of borrowers) {
    const own = accountsByBorrower.get(borrower.id);
    if (!own || own.length === 0) continue;
    const list = own
      .map((a) => auditAccount(a, schedulesByAccount.get(a.id) ?? []))
      .sort((a, b) =>
        String(a.releaseDate ?? "").localeCompare(String(b.releaseDate ?? "")),
      );
    const hiddenCat = borrower.categories.find((c) => isHiddenCategory(c.name));
    if (hiddenCat) {
      hiddenBorrowers += 1;
      hidden.push({
        id: borrower.id,
        name: borrower.name,
        categories: borrower.categories
          .filter((c) => !isHiddenCategory(c.name))
          .map((c) => c.name),
        principal: cents(list.reduce((s, a) => s + a.principal, 0)),
        left: cents(list.reduce((s, a) => s + a.left, 0)),
      });
      continue;
    }
    const sortedCats = [...borrower.categories].sort(
      (a, b) => a.order - b.order || a.name.localeCompare(b.name),
    );
    const entry: AuditBorrower = {
      id: borrower.id,
      name: borrower.name,
      alsoIn: sortedCats.slice(1).map((c) => c.name),
      accounts: list,
      principal: cents(list.reduce((s, a) => s + a.principal, 0)),
      left: cents(list.reduce((s, a) => s + a.left, 0)),
    };
    const category = sortedCats[0];
    const key = category?.name ?? "uncategorized";
    const group = groups.get(key) ?? {
      name: key,
      color: category?.color ?? null,
      order: category ? category.order : Number.POSITIVE_INFINITY,
      borrowers: [],
      principal: 0,
      left: 0,
      accounts: 0,
    };
    group.borrowers.push(entry);
    group.principal = cents(group.principal + entry.principal);
    group.left = cents(group.left + entry.left);
    group.accounts += list.length;
    groups.set(key, group);
  }

  const sorted = [...groups.values()]
    .sort(
      (a, b) =>
        (a.order === b.order ? 0 : a.order - b.order) ||
        a.name.localeCompare(b.name),
    )
    .map(({ name, color, borrowers: list, principal, left, accounts: n }) => ({
      name,
      color,
      principal,
      left,
      accounts: n,
      borrowers: list.sort((a, b) => a.name.localeCompare(b.name)),
    }));

  return {
    hidden: hidden.sort(
      (a, b) => b.left - a.left || a.name.localeCompare(b.name),
    ),
    groups: sorted,
    totals: {
      principal: cents(sorted.reduce((s, g) => s + g.principal, 0)),
      left: cents(sorted.reduce((s, g) => s + g.left, 0)),
      borrowers: sorted.reduce((s, g) => s + g.borrowers.length, 0),
      accounts: sorted.reduce((s, g) => s + g.accounts, 0),
      hiddenBorrowers,
    },
  };
}

/** The dashboard's short version of the audit. */
export type AuditSummary = {
  left: number;
  lent: number;
  borrowers: number;
  accounts: number;
  hiddenBorrowers: number;
  /** The categories with the most principal left, most first. */
  categories: { name: string; color: string | null; left: number }[];
};

/**
 * Totals for the dashboard card, counting only accounts with principal still
 * left (finished ones are left out, as on the page by default).
 */
export function auditSummary(
  groups: AuditGroup[],
  totals: AuditTotals,
  top = 4,
): AuditSummary {
  let lent = 0;
  let accounts = 0;
  let borrowers = 0;
  const categories: AuditSummary["categories"] = [];
  for (const g of groups) {
    let left = 0;
    for (const b of g.borrowers) {
      const open = b.accounts.filter((a) => a.left > 0);
      if (open.length === 0) continue;
      borrowers += 1;
      accounts += open.length;
      for (const a of open) {
        lent += a.principal;
        left += a.left;
      }
    }
    if (left > 0)
      categories.push({ name: g.name, color: g.color, left: cents(left) });
  }
  categories.sort((a, b) => b.left - a.left);
  return {
    left: cents(categories.reduce((s, c) => s + c.left, 0)),
    lent: cents(lent),
    borrowers,
    accounts,
    hiddenBorrowers: totals.hiddenBorrowers,
    categories: categories.slice(0, top),
  };
}
