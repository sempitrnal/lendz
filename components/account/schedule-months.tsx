"use client";

import { useState } from "react";
import { Clock } from "lucide-react";
import { AnimatePresence, m } from "motion/react";

import { cn } from "@/lib/utils";
import { TABLET_PX, useMinWidth } from "@/lib/hooks/use-min-width";
import { useScheduleSelection } from "@/components/schedule-selection-provider";
import { ScheduleCheckbox } from "@/components/schedule-checkbox";
import { todayDateValue } from "@/lib/checklist/dates";
import type { LedgerRow } from "./schedule-ledger";

/**
 * The payment schedule for a tablet or a laptop, by month: each month is a
 * card of compact installment lines, and the installment you pick opens in a
 * panel beside them (below them on a tablet) with the same actions, payment
 * form and history the phone's rail shows. `ScheduleTimeline` builds the
 * rows, so every view runs on the same optimistic state.
 */

const WIDE_PX = 1024;
const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];
const MONTH_NAMES = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

type Kind = LedgerRow["state"] | "next";
const kindOf = (r: LedgerRow): Kind =>
  r.isNext && r.state === "pending" ? "next" : r.state;

const DOT: Record<Kind, string> = {
  paid: "bg-money-500",
  partial: "bg-violet-500",
  overdue: "bg-rose-500",
  next: "bg-amber-500",
  pending: "bg-muted-foreground/30",
};
const PILL: Record<Kind, string> = {
  paid: "bg-money-100 text-money-800 dark:bg-money-500/15 dark:text-money-300",
  partial:
    "bg-violet-100 text-violet-800 dark:bg-violet-500/15 dark:text-violet-300",
  overdue: "bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300",
  next: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  pending: "bg-muted text-muted-foreground",
};
const SUB: Record<LedgerRow["subTone"], string> = {
  slate: "text-muted-foreground",
  emerald: "text-money-700 dark:text-money-300",
  amber: "text-amber-700 dark:text-amber-300",
  rose: "text-rose-600 dark:text-rose-300",
};

const money = (n: number) => `₱${n.toLocaleString()}`;
const monthKey = (date: string) => date.slice(0, 7);

function monthTitle(key: string, thisYear: string) {
  const [y, mo] = key.split("-");
  const name = MONTH_NAMES[Number(mo) - 1];
  return y === thisYear ? name : `${name} ${y}`;
}

/** The paid part of an installment as a thin bar. */
function PaidBar({ row, thick }: { row: LedgerRow; thick?: boolean }) {
  const pct = row.due > 0 ? Math.min(100, (row.paid / row.due) * 100) : 0;
  return (
    <span
      className={cn(
        "block overflow-hidden rounded-full bg-muted",
        thick ? "h-2" : "h-1",
      )}
    >
      <span
        className={cn(
          "block h-full rounded-full transition-[width] duration-500",
          row.state === "partial"
            ? "bg-[#b9a8d8] dark:bg-[#6b5a8c]"
            : "bg-money-500",
        )}
        style={{ width: `${pct}%` }}
      />
    </span>
  );
}

function Line({
  row,
  selected,
  editing,
  checked,
  onSelect,
  mask,
}: {
  row: LedgerRow;
  selected: boolean;
  editing: boolean;
  checked: boolean;
  onSelect(): void;
  mask(text: string): string;
}) {
  const kind = kindOf(row);
  const [, mo, day] = row.dueDate.slice(0, 10).split("-");
  return (
    <button
      type="button"
      id={row.isNext ? "next-schedule" : undefined}
      onClick={onSelect}
      aria-pressed={editing ? checked : selected}
      className={cn(
        `group flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left
        transition`,
        checked
          ? "bg-sky-500/10 ring-2 ring-sky-500/40"
          : selected
            ? "bg-primary/10 ring-2 ring-primary/40"
            : "hover:bg-muted/60",
        kind === "next" &&
          !selected &&
          !checked &&
          "bg-amber-50/70 dark:bg-amber-500/5",
        kind === "paid" && !selected && !checked && "opacity-70",
      )}
    >
      {editing && (
        <span onClick={(e) => e.stopPropagation()}>
          <ScheduleCheckbox scheduleId={row.id} />
        </span>
      )}
      <span
        className="flex w-11 shrink-0 flex-col items-center rounded-xl
          bg-muted/70 py-1"
      >
        <span className="text-[10px] font-bold text-muted-foreground">
          {MONTHS[Number(mo) - 1]}
        </span>
        <span className="text-base leading-none font-black tabular-nums">
          {Number(day)}
        </span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className={cn("size-2 shrink-0 rounded-full", DOT[kind])} />
          <span className="text-sm font-black tabular-nums">
            {row.state === "partial"
              ? `${mask(money(row.paid))} of ${mask(money(row.due))}`
              : mask(money(row.due))}
          </span>
          <span className="text-[11px] font-bold text-muted-foreground">
            #{row.number}
          </span>
        </span>
        <span
          className={cn(
            "block truncate text-[11px] font-semibold",
            SUB[row.subTone],
          )}
        >
          {row.subLabel}
          {row.note ? ` · ${row.note}` : ""}
        </span>
        <span className="mt-1 block">
          <PaidBar row={row} />
        </span>
      </span>
      {row.remaining > 0 && (
        <span className="shrink-0 text-right">
          <span className="block text-sm font-black tabular-nums">
            {mask(money(row.remaining))}
          </span>
          <span className="text-[10px] font-bold text-muted-foreground">
            left
          </span>
        </span>
      )}
    </button>
  );
}

/** The picked installment: what's left, its actions and its history. */
function Detail({ row, mask }: { row: LedgerRow; mask(text: string): string }) {
  const kind = kindOf(row);
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] font-bold text-muted-foreground">
            installment #{row.number} · due{" "}
            {MONTHS[Number(row.dueDate.slice(5, 7)) - 1]}{" "}
            {Number(row.dueDate.slice(8, 10))}
          </p>
          <p className="text-3xl font-black tracking-tight tabular-nums">
            {mask(money(row.remaining > 0 ? row.remaining : row.due))}
          </p>
          <p className={cn("text-xs font-bold", SUB[row.subTone])}>
            {row.remaining > 0
              ? `left of ${mask(money(row.due))} · `
              : "paid in full · "}
            {row.subLabel}
          </p>
          {row.rollingInterestLabel && (
            <p className="text-[11px] font-semibold text-muted-foreground">
              {row.rollingInterestLabel}
            </p>
          )}
        </div>
        <span
          className={cn(
            "shrink-0 rounded-full px-2.5 py-1 text-[11px] font-black",
            PILL[kind],
          )}
        >
          {kind}
        </span>
      </div>
      <PaidBar row={row} thick />
      {row.note && (
        <p
          className="rounded-2xl bg-amber-50 px-3 py-2 text-xs font-semibold
            text-amber-800 dark:bg-amber-500/10 dark:text-amber-200"
        >
          note · {row.note}
        </p>
      )}
      {/* The phone's own controls, so paying works the same everywhere. */}
      <div className="space-y-3">
        {row.actions}
        {row.history}
      </div>
    </div>
  );
}

export function ScheduleMonths({
  rows,
  openId,
  mask,
}: {
  rows: LedgerRow[];
  /** The installment that starts picked: the first that needs attention. */
  openId?: string;
  mask(text: string): string;
}) {
  const { isEditing, isSelected, toggleId } = useScheduleSelection();
  const wide = useMinWidth(WIDE_PX);
  const tablet = useMinWidth(TABLET_PX);
  const [picked, setPicked] = useState<string | null>(
    openId ?? rows.find((r) => r.state !== "paid")?.id ?? rows[0]?.id ?? null,
  );

  const today = todayDateValue();
  const thisYear = today.slice(0, 4);
  const pickedRow = rows.find((r) => r.id === picked) ?? null;

  const months: { key: string; list: LedgerRow[] }[] = [];
  for (const r of rows) {
    const key = monthKey(r.dueDate);
    const last = months[months.length - 1];
    if (last?.key === key) last.list.push(r);
    else months.push({ key, list: [r] });
  }

  const select = (r: LedgerRow) => {
    if (isEditing) toggleId(r.id);
    else setPicked(r.id);
  };

  const panel = pickedRow && !isEditing && (
    <AnimatePresence mode="wait" initial={false}>
      <m.div
        key={pickedRow.id}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -6 }}
        transition={{ duration: 0.18 }}
        className="rounded-3xl bg-card p-4 shadow-sm ring-1 ring-black/5
          dark:ring-white/10 [&_button]:lowercase"
      >
        <Detail row={pickedRow} mask={mask} />
      </m.div>
    </AnimatePresence>
  );

  return (
    <div className="space-y-3 lowercase">
      <div
        className={cn(
          "grid gap-3",
          wide && !isEditing && "grid-cols-[minmax(0,1fr)_360px] items-start",
        )}
      >
        <div className="space-y-3">
          {months.length === 0 && (
            <p
              className="rounded-3xl bg-card px-4 py-10 text-center text-sm
                font-semibold text-muted-foreground shadow-sm ring-1
                ring-black/5 dark:ring-white/10"
            >
              nothing here
            </p>
          )}
          {months.map(({ key, list }) => {
            const due = list.reduce((s, r) => s + r.due, 0);
            const paid = list.reduce((s, r) => s + r.paid, 0);
            const left = list.reduce((s, r) => s + r.remaining, 0);
            const late = list.some((r) => r.state === "overdue");
            const isNow = key === monthKey(today);
            // Today sits after the last line due on or before it.
            const todayAfter = isNow
              ? list.filter((r) => r.dueDate.slice(0, 10) <= today).length
              : -1;
            return (
              <section
                key={key}
                className={cn(
                  `rounded-3xl bg-card p-2 shadow-sm ring-1 ring-black/5
                  dark:ring-white/10`,
                  isNow && "ring-2 ring-primary/40",
                )}
              >
                <div
                  className="flex flex-wrap items-center justify-between gap-2
                    px-3 pt-1.5 pb-1"
                >
                  <p className="text-sm font-black">
                    {monthTitle(key, thisYear)}
                    {isNow && (
                      <span
                        className="ml-2 rounded-full bg-primary px-2 py-0.5
                          align-middle text-[10px] font-black
                          text-primary-foreground"
                      >
                        this month
                      </span>
                    )}
                  </p>
                  <p
                    className="text-[11px] font-bold text-muted-foreground
                      tabular-nums"
                  >
                    {left > 0 ? (
                      <span
                        className={
                          late ? "text-rose-600 dark:text-rose-300" : ""
                        }
                      >
                        {mask(money(left))} left
                      </span>
                    ) : (
                      <span className="text-money-700 dark:text-money-300">
                        all paid
                      </span>
                    )}{" "}
                    · {mask(money(paid))} of {mask(money(due))}
                  </p>
                </div>
                <div
                  className={cn(
                    "grid gap-1",
                    tablet && list.length > 1 && "xl:grid-cols-2",
                  )}
                >
                  {list.map((r, i) => (
                    <div key={r.id} className="contents">
                      {i === todayAfter && i > 0 && (
                        <p
                          className="col-span-full mx-3 flex items-center gap-2
                            text-[10px] font-black text-primary"
                        >
                          <span className="h-px flex-1 bg-primary/30" />
                          <Clock className="size-3" aria-hidden="true" />
                          today
                          <span className="h-px flex-1 bg-primary/30" />
                        </p>
                      )}
                      <Line
                        row={r}
                        selected={!isEditing && picked === r.id}
                        editing={isEditing}
                        checked={isSelected(r.id)}
                        onSelect={() => select(r)}
                        mask={mask}
                      />
                      {/* On a tablet the picked one opens right under it. */}
                      {!wide && !isEditing && picked === r.id && (
                        <div className="col-span-full px-1 pb-1">{panel}</div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
        {wide && !isEditing && <div className="sticky top-20">{panel}</div>}
      </div>
    </div>
  );
}
