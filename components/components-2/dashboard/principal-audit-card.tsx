"use client";

import Link from "next/link";
import { ChevronRight, Scale } from "lucide-react";
import { cn } from "@/lib/utils";
import { card } from "@/components/components-2/dashboard/dashboard-cards";
import type { AuditSummary } from "@/lib/principal-audit";

const peso = (n: number) =>
  `₱${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

/**
 * The principal audit in short: principal still left to collect (no
 * interest), what was lent, and the categories holding the most, with a link
 * to the full page.
 */
export function PrincipalAuditCard({
  audit,
  mask,
}: {
  audit: AuditSummary;
  mask(text: string): string;
}) {
  const max = Math.max(1, ...audit.categories.map((c) => c.left));
  const pct = audit.lent > 0 ? Math.round((audit.left / audit.lent) * 100) : 0;
  return (
    <div className={cn(card, "lowercase")}>
      <div className="flex items-center gap-2">
        <span
          className="flex size-8 shrink-0 items-center justify-center
            rounded-full bg-primary/15 text-primary"
        >
          <Scale className="size-4" aria-hidden="true" />
        </span>
        <h2 className="text-sm font-black text-card-foreground/80">
          principal audit
        </h2>
        <Link
          href="/principal-audit"
          className="ml-auto flex items-center text-xs font-semibold
            text-primary"
        >
          see all <ChevronRight className="size-3" />
        </Link>
      </div>

      <p className="mt-3 text-xs font-semibold text-muted-foreground">
        principal left to collect, no interest
      </p>
      <p className="text-2xl font-black tracking-tight tabular-nums">
        {mask(peso(audit.left))}
      </p>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-primary"
          style={{ width: `${pct}%` }}
        />
      </div>
      <p
        className="mt-1 text-[11px] font-semibold text-muted-foreground
          tabular-nums"
      >
        {pct}% of {mask(peso(audit.lent))} lent · {audit.borrowers} borrowers ·{" "}
        {audit.accounts} accounts
      </p>

      {audit.categories.length > 0 && (
        <ul className="mt-3 space-y-2 border-t pt-3">
          {audit.categories.map((c) => (
            <li key={c.name}>
              <div
                className="flex items-center justify-between gap-2 text-xs
                  font-bold"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: c.color ?? "#94a3b8" }}
                  />
                  <span className="truncate">{c.name}</span>
                </span>
                <span className="shrink-0 tabular-nums">
                  {mask(peso(c.left))}
                </span>
              </div>
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${(c.left / max) * 100}%`,
                    backgroundColor: c.color ?? "#94a3b8",
                  }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      {audit.hiddenBorrowers > 0 && (
        <p className="mt-3 text-[10px] font-semibold text-muted-foreground">
          {audit.hiddenBorrowers} inactive palautang borrowers not counted
        </p>
      )}
    </div>
  );
}
