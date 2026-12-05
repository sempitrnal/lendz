"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { AnimatePresence, m } from "motion/react";
import { ChevronDown, Eye, EyeOff, Info, Scale } from "lucide-react";

import { NameChip } from "@/components/name-chip";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";
import { HIDDEN_AMOUNT, useHideAmounts } from "@/lib/hide-amounts";
import { releaseDateLabel } from "@/lib/account-card/summary";
import type {
  AuditAccount,
  AuditBorrower,
  AuditGroup,
  AuditHidden,
} from "@/lib/principal-audit";

/**
 * The principal audit: the money lent (principal only, no interest), per
 * account, per borrower and per category, with how much of it is still out.
 * Tap a borrower to see their accounts.
 */

const peso = (n: number) =>
  `₱${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

type Filter = "all" | "out";

const STATE_PILL: Record<AuditAccount["state"], string> = {
  active: "bg-muted text-muted-foreground",
  pending:
    "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  completed:
    "bg-money-100 text-money-800 dark:bg-money-500/15 dark:text-money-300",
};

function BorrowerBlock({
  borrower,
  color,
  open,
  onToggle,
  mask,
}: {
  borrower: AuditBorrower;
  color: string | null;
  open: boolean;
  onToggle(): void;
  mask(text: string): string;
}) {
  const year = new Date().getFullYear();
  return (
    <li className="py-1">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-2 rounded-2xl px-2 py-2
          text-left lowercase transition-colors hover:bg-muted/50"
      >
        <span className="min-w-0 flex-1">
          <NameChip name={borrower.name} color={color} />
          <span
            className="mt-0.5 block text-[11px] font-semibold
              text-muted-foreground"
          >
            {borrower.accounts.length} account
            {borrower.accounts.length === 1 ? "" : "s"} ·{" "}
            {mask(peso(borrower.principal))} lent
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block text-base font-black tabular-nums">
            {mask(peso(borrower.left))}
          </span>
          <span className="text-[10px] font-bold text-muted-foreground">
            principal left
          </span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180",
          )}
        />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <m.ul
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="mx-2 overflow-hidden"
          >
            <li className="mb-1.5 overflow-hidden rounded-xl bg-muted/40">
              <ul className="divide-y divide-border/60">
                {borrower.accounts.map((a) => (
                  <li key={a.id}>
                    <Link
                      href={`/accounts/${a.id}`}
                      className="flex items-center gap-2 px-3 py-2 lowercase
                        transition-colors hover:bg-muted/60"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={cn(
                              "rounded-full px-1.5 py-px text-[10px] font-black",
                              a.type === "cash_advance"
                                ? `bg-amber-100 text-amber-800
                                  dark:bg-amber-500/15 dark:text-amber-300`
                                : `bg-violet-100 text-violet-800
                                  dark:bg-violet-500/15 dark:text-violet-300`,
                            )}
                          >
                            {a.type === "cash_advance"
                              ? "cash advance"
                              : "loan"}
                          </span>
                          {a.state !== "active" && (
                            <span
                              className={cn(
                                `rounded-full px-1.5 py-px text-[10px]
                                font-black`,
                                STATE_PILL[a.state],
                              )}
                            >
                              {a.state}
                            </span>
                          )}
                        </span>
                        <span
                          className="mt-0.5 block text-[11px] font-semibold
                            text-muted-foreground"
                        >
                          {mask(peso(a.principal))} lent ·{" "}
                          {a.releaseDate
                            ? `released ${releaseDateLabel(a.releaseDate, year)}`
                            : "not released"}
                        </span>
                        <Working account={a} mask={mask} />
                      </span>
                      <span className="shrink-0 text-sm font-black tabular-nums">
                        {mask(peso(a.left))}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </li>
          </m.ul>
        )}
      </AnimatePresence>
    </li>
  );
}

/** The working behind an account's principal left, as plain sums. */
function Working({
  account: a,
  mask,
}: {
  account: AuditAccount;
  mask(text: string): string;
}) {
  const c = a.calc;
  const box =
    "mt-1 block rounded-lg bg-card/80 px-2 py-1 text-[11px] font-semibold text-muted-foreground tabular-nums";
  if (a.state === "pending") {
    return (
      <span className={box}>
        not released yet: the whole {mask(peso(a.principal))} is left
      </span>
    );
  }
  if (c.total === 0) {
    return <span className={box}>no schedules: the whole amount is left</span>;
  }
  if (c.open === 0) {
    return (
      <span className={box}>all {c.total} payments made: nothing left</span>
    );
  }
  const gross = c.share * c.open;
  return (
    <span className={box}>
      <span className="block">
        {mask(peso(c.payment))} payment − {mask(peso(c.interest))} interest ={" "}
        <span className="font-bold text-card-foreground/80">
          {mask(peso(c.share))}
        </span>{" "}
        principal each
      </span>
      <span className="block">
        {mask(peso(c.share))} × {c.open} of {c.total} payments left ={" "}
        {c.partial > 0 ? (
          <>
            {mask(peso(gross))} − {mask(peso(c.partial))} already part-paid
            ={" "}
          </>
        ) : null}
        <span className="font-black text-card-foreground/85">
          {mask(peso(a.left))}
        </span>
      </span>
    </span>
  );
}

/** A line in the "what's counted" box, with an optional list to open. */
function InfoLine({
  children,
  items,
  defaultOpen = false,
}: {
  children: React.ReactNode;
  items?: { key: string; name: string; detail: string; amount?: string }[];
  /** Whether the "see who" list starts open. */
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const more = items && items.length > 0;
  return (
    <li>
      <div className="flex items-start gap-2">
        <span
          aria-hidden="true"
          className="mt-1.5 size-1 shrink-0 rounded-full bg-muted-foreground/60"
        />
        <span className="min-w-0 flex-1">{children}</span>
        {more && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="flex shrink-0 items-center gap-0.5 font-bold
              text-primary"
          >
            {open ? "hide" : "see who"}
            <ChevronDown
              aria-hidden="true"
              className={cn(
                "size-3 transition-transform",
                open && "rotate-180",
              )}
            />
          </button>
        )}
      </div>
      <AnimatePresence initial={false}>
        {more && open && (
          <m.ul
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="ml-3 overflow-hidden"
          >
            {items.map((item) => (
              <li
                key={item.key}
                className="mt-1 flex items-baseline justify-between gap-2
                  rounded-lg bg-card/80 px-2 py-1"
              >
                <span className="min-w-0">
                  <span className="font-bold text-card-foreground/85">
                    {item.name}
                  </span>
                  {item.detail && (
                    <span className="block text-[10px]">{item.detail}</span>
                  )}
                </span>
                {item.amount && (
                  <span className="shrink-0 font-bold tabular-nums">
                    {item.amount}
                  </span>
                )}
              </li>
            ))}
          </m.ul>
        )}
      </AnimatePresence>
    </li>
  );
}

export function PrincipalAuditView({
  groups,
  hidden,
}: {
  groups: AuditGroup[];
  hidden: AuditHidden[];
}) {
  const [hide, toggleHide] = useHideAmounts();
  const mask = (text: string) => (hide ? HIDDEN_AMOUNT : text);
  const [filter, setFilter] = useState<Filter>("out");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [category, setCategory] = useState<string | null>(null);

  // "still out": only accounts with principal not paid back yet.
  const shown = useMemo(() => {
    const list = groups
      .map((g) => {
        const borrowers = g.borrowers
          .map((b) => {
            const accounts =
              filter === "out"
                ? b.accounts.filter((a) => a.left > 0)
                : b.accounts;
            return {
              ...b,
              accounts,
              principal: accounts.reduce((s, a) => s + a.principal, 0),
              left: accounts.reduce((s, a) => s + a.left, 0),
            };
          })
          .filter((b) => b.accounts.length > 0);
        return {
          ...g,
          borrowers,
          principal: borrowers.reduce((s, b) => s + b.principal, 0),
          left: borrowers.reduce((s, b) => s + b.left, 0),
          accounts: borrowers.reduce((s, b) => s + b.accounts.length, 0),
        };
      })
      .filter((g) => g.borrowers.length > 0);
    return list;
  }, [groups, filter]);

  const visible = category ? shown.filter((g) => g.name === category) : shown;
  const sum = {
    principal: visible.reduce((s, g) => s + g.principal, 0),
    left: visible.reduce((s, g) => s + g.left, 0),
    borrowers: visible.reduce((s, g) => s + g.borrowers.length, 0),
    accounts: visible.reduce((s, g) => s + g.accounts, 0),
  };
  // What the totals leave out, for the "what's counted" box. With a category
  // picked, only what touches that category.
  const hiddenHere = category
    ? hidden.filter((h) => h.categories.includes(category))
    : hidden;
  const hiddenLeft = hiddenHere.reduce((s, h) => s + h.left, 0);
  const elsewhere = groups.flatMap((g) =>
    g.borrowers
      .filter((b) =>
        category
          ? g.name !== category && b.alsoIn.includes(category)
          : b.alsoIn.length > 0,
      )
      .map((b) => ({ borrower: b, group: g.name })),
  );
  const finishedHidden =
    filter === "out"
      ? groups
          .filter((g) => !category || g.name === category)
          .reduce(
            (n, g) =>
              n +
              g.borrowers.reduce(
                (m, b) => m + b.accounts.filter((a) => a.left <= 0).length,
                0,
              ),
            0,
          )
      : 0;

  const allIds = visible.flatMap((g) => g.borrowers.map((b) => b.id));
  const allOpen = allIds.length > 0 && allIds.every((id) => open.has(id));

  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="pb-16 lowercase">
      <div
        data-settle-group="band"
        className="relative -mt-16 px-4 pt-[4.75rem] pb-14 text-white sm:mt-0
          sm:px-6 sm:pt-6"
      >
        <div
          aria-hidden="true"
          data-nav-band
          className="band-bg absolute inset-0 rounded-b-3xl"
        />
        <div className="relative z-20 mx-auto max-w-3xl">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold tracking-wider">principal audit</p>
            <button
              type="button"
              onClick={toggleHide}
              aria-label={hide ? "Show amounts" : "Hide amounts"}
              className="flex size-9 shrink-0 items-center justify-center
                rounded-full bg-white/15 transition-transform active:scale-90"
            >
              {hide ? (
                <EyeOff className="size-4" />
              ) : (
                <Eye className="size-4" />
              )}
            </button>
          </div>
          <p className="mt-3 text-xs font-semibold opacity-80">
            principal left to collect{category ? ` · ${category}` : ""}, no
            interest
          </p>
          <p
            className="truncate text-[40px] leading-tight font-black
              tracking-tight tabular-nums"
          >
            {mask(peso(sum.left))}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <span
              className="rounded-full bg-white/15 px-2.5 py-1 text-xs font-bold
                tabular-nums"
            >
              {mask(peso(sum.principal))} lent
            </span>
            <span
              className="rounded-full bg-white/15 px-2.5 py-1 text-xs font-bold
                tabular-nums"
            >
              {sum.borrowers} borrowers · {sum.accounts} accounts
            </span>
            {hiddenHere.length > 0 && (
              <span
                className="rounded-full bg-white/15 px-2.5 py-1 text-xs
                  font-bold tabular-nums"
              >
                {hiddenHere.length} inactive palautang hidden
              </span>
            )}
          </div>
        </div>
      </div>

      <div
        data-settle
        className="relative z-10 mx-auto -mt-8 max-w-3xl space-y-3 px-3 sm:px-6"
      >
        <div
          className="flex flex-wrap items-center gap-1.5 rounded-2xl bg-card p-2
            shadow-sm ring-1 ring-black/5 dark:ring-white/10"
        >
          {(
            [
              ["out", "still unpaid"],
              ["all", "include finished"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
              className={cn(
                `rounded-full px-3 py-1.5 text-xs font-bold lowercase transition
                active:scale-95`,
                filter === id
                  ? "bg-primary text-primary-foreground"
                  : "border border-border text-muted-foreground hover:bg-muted",
              )}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setOpen(allOpen ? new Set() : new Set(allIds))}
            className="ml-auto rounded-full border border-border px-3 py-1.5
              text-xs font-bold text-muted-foreground lowercase hover:bg-muted"
          >
            {allOpen ? "collapse all" : "expand all"}
          </button>
        </div>

        {shown.length > 1 && (
          <div
            className="-mx-3 flex gap-1.5 overflow-x-auto px-3 pb-0.5
              [scrollbar-width:none] sm:-mx-6 sm:px-6"
          >
            <button
              type="button"
              onClick={() => setCategory(null)}
              className={cn(
                `shrink-0 rounded-full border px-3 py-1.5 text-xs font-bold
                lowercase`,
                category === null
                  ? "border-transparent bg-foreground text-background"
                  : "border-border bg-card text-muted-foreground",
              )}
            >
              all categories
            </button>
            {shown.map((g) => (
              <button
                key={g.name}
                type="button"
                onClick={() => setCategory(category === g.name ? null : g.name)}
                className={cn(
                  `flex shrink-0 items-center gap-1.5 rounded-full border px-3
                  py-1.5 text-xs font-bold lowercase`,
                  category === g.name
                    ? "border-foreground/40 bg-card text-card-foreground"
                    : "border-border bg-card text-muted-foreground",
                )}
              >
                <span
                  aria-hidden="true"
                  className="size-2 rounded-full"
                  style={{ backgroundColor: g.color ?? "#94a3b8" }}
                />
                {g.name}
              </button>
            ))}
          </div>
        )}

        <div
          className="rounded-2xl bg-muted/60 p-3 text-[11px] font-semibold
            text-muted-foreground"
        >
          <p
            className="mb-1.5 flex items-center gap-1.5 text-xs font-black
              text-card-foreground/80"
          >
            <Info className="size-3.5" aria-hidden="true" />
            what&apos;s counted{category ? ` in ${category}` : ""}
          </p>
          <ul className="space-y-1.5">
            <InfoLine>
              principal only, no interest: each payment less its interest, times
              the payments not made yet
            </InfoLine>
            {hiddenHere.length > 0 && (
              <InfoLine
                // Lists start open for one category, closed for all.
                key={category ?? ""}
                defaultOpen={category !== null}
                items={hiddenHere.map((h) => ({
                  key: h.id,
                  name: h.name,
                  detail: (() => {
                    const others = h.categories.filter((c) => c !== category);
                    return others.length ? `also in ${others.join(", ")}` : "";
                  })(),
                  amount: mask(peso(h.left)),
                }))}
              >
                {hiddenHere.length} inactive palautang borrower
                {hiddenHere.length === 1 ? "" : "s"} left out ·{" "}
                {mask(peso(hiddenLeft))} principal left not counted
              </InfoLine>
            )}
            {elsewhere.length > 0 && (
              <InfoLine
                // Lists start open for one category, closed for all.
                key={category ?? ""}
                defaultOpen={category !== null}
                items={elsewhere.map(({ borrower: b, group }) => ({
                  key: b.id,
                  name: b.name,
                  detail: `counted in ${group}${
                    category ? "" : ` · also in ${b.alsoIn.join(", ")}`
                  }`,
                  amount: mask(peso(b.left)),
                }))}
              >
                {category
                  ? `${elsewhere.length} borrower${elsewhere.length === 1 ? " is" : "s are"} also in ${category} but counted in another category`
                  : `${elsewhere.length} borrower${elsewhere.length === 1 ? " is" : "s are"} in more than one category: each is counted once, in their first`}
              </InfoLine>
            )}
            {finishedHidden > 0 && (
              <InfoLine>
                {`${finishedHidden} finished account${finishedHidden === 1 ? "" : "s"} hidden while "still unpaid" is on`}
              </InfoLine>
            )}
            <InfoLine>
              deleted borrowers and accounts aren&apos;t counted
            </InfoLine>
          </ul>
        </div>

        {visible.length === 0 ? (
          <EmptyState
            icon={Scale}
            title="nothing to audit"
            description="no accounts match."
          />
        ) : (
          visible.map((g) => (
            <section
              key={g.name}
              className="rounded-3xl bg-card p-2 shadow-sm ring-1 ring-black/5
                dark:ring-white/10"
            >
              <div
                className="flex items-start justify-between gap-2 px-2 pt-1.5
                  pb-1"
              >
                <p
                  className="flex min-w-0 items-center gap-2 text-base
                    font-black"
                >
                  <span
                    aria-hidden="true"
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: g.color ?? "#94a3b8" }}
                  />
                  <span className="truncate">{g.name}</span>
                  <span
                    className="text-xs font-bold text-muted-foreground
                      tabular-nums"
                  >
                    {g.borrowers.length}
                  </span>
                </p>
                <p className="shrink-0 text-right">
                  <span className="block text-base font-black tabular-nums">
                    {mask(peso(g.left))}
                  </span>
                  <span
                    className="text-[11px] font-bold text-muted-foreground
                      tabular-nums"
                  >
                    of {mask(peso(g.principal))} lent
                  </span>
                </p>
              </div>
              <ul className="divide-y divide-border/70">
                {g.borrowers.map((b) => (
                  <BorrowerBlock
                    key={b.id}
                    borrower={b}
                    color={g.color}
                    open={open.has(b.id)}
                    onToggle={() => toggle(b.id)}
                    mask={mask}
                  />
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </div>
  );
}
