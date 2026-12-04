import { describe, expect, it } from "vitest";
import {
  auditAccount,
  buildAudit,
  type AuditAccountInput,
  type AuditSchedule,
} from "@/lib/principal-audit";

const account = (over: Partial<AuditAccountInput> = {}): AuditAccountInput => ({
  id: "a1",
  borrower_id: "b1",
  principal_amount: 35000,
  type: "loan",
  status: "active",
  payment_frequency: "monthly",
  term_months: 6,
  release_date: "2026-06-01",
  ...over,
});

/** Six monthly installments of 6,883.33 (35k at 3%), `paid` of them paid. */
const sixMonths = (paid: number, accountId = "a1"): AuditSchedule[] =>
  Array.from({ length: 6 }, (_, i) => ({
    account_id: accountId,
    amount_due: 6883.33,
    amount_paid: i < paid ? 6883.33 : 0,
    remaining_amount: null,
    status: i < paid ? "paid" : "pending",
  }));

describe("auditAccount", () => {
  it("is the principal, without interest", () => {
    const a = auditAccount(account(), sixMonths(0));
    expect(a.principal).toBe(35000);
    expect(a.left).toBe(35000);
    expect(a.state).toBe("active");
  });
  it("takes each paid installment's share of the principal off what is out", () => {
    // Each installment carries 35,000 / 6 = 5,833.33 of principal: 4 left.
    expect(auditAccount(account(), sixMonths(2)).left).toBe(23333.32);
  });
  it("counts a partial toward the principal share first", () => {
    const rows = sixMonths(0);
    rows[0] = { ...rows[0], amount_paid: 3000, status: "partial" };
    // 6 × 5,833.33 − 3,000 already paid on the first.
    expect(auditAccount(account(), rows).left).toBe(31999.98);
  });
  it("keeps the working: payment, interest, principal per payment, left", () => {
    const { calc } = auditAccount(account(), sixMonths(2));
    expect(calc).toEqual({
      payment: 6883.33,
      interest: 1050,
      share: 5833.33,
      total: 6,
      open: 4,
      partial: 0,
    });
  });
  it("is completed once everything is paid", () => {
    const a = auditAccount(account(), sixMonths(6));
    expect(a.left).toBe(0);
    expect(a.state).toBe("completed");
  });
  it("keeps a pending account's whole principal out", () => {
    const a = auditAccount(account({ status: "pending" }), []);
    expect(a.state).toBe("pending");
    expect(a.left).toBe(35000);
  });
});

describe("buildAudit", () => {
  const cat = (name: string, order: number) => ({ name, color: null, order });

  it("groups by category with borrower and category totals", () => {
    const { groups, totals } = buildAudit({
      borrowers: [
        { id: "b1", name: "ana", categories: [cat("rose", 1)] },
        { id: "b2", name: "ben", categories: [cat("rose", 1)] },
        { id: "b3", name: "cy", categories: [] },
      ],
      accounts: [
        account({ id: "a1", borrower_id: "b1" }),
        account({ id: "a2", borrower_id: "b1", principal_amount: 5000 }),
        account({ id: "a3", borrower_id: "b2", principal_amount: 10000 }),
        account({ id: "a4", borrower_id: "b3", principal_amount: 2000 }),
      ],
      schedules: [],
    });
    expect(groups.map((g) => g.name)).toEqual(["rose", "uncategorized"]);
    expect(groups[0].borrowers[0].principal).toBe(40000);
    expect(groups[0].principal).toBe(50000);
    expect(totals.principal).toBe(52000);
    expect(totals.accounts).toBe(4);
  });

  it("leaves out borrowers in inactive palautang, whatever the case", () => {
    const { groups, totals } = buildAudit({
      borrowers: [
        { id: "b1", name: "ana", categories: [cat("INACTIVE PALAUTANG", 9)] },
        { id: "b2", name: "ben", categories: [cat("rose", 1)] },
      ],
      accounts: [
        account({ id: "a1", borrower_id: "b1" }),
        account({ id: "a2", borrower_id: "b2" }),
      ],
      schedules: [],
    });
    expect(groups.map((g) => g.name)).toEqual(["rose"]);
    expect(totals.borrowers).toBe(1);
    expect(totals.hiddenBorrowers).toBe(1);
    expect(totals.principal).toBe(35000);
  });
});
