"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AnimatePresence, m } from "motion/react";
import {
  Check,
  CheckSquare,
  RotateCcw,
  Trash2,
  UserRound,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";

import { supabase } from "@/lib/supabase/client";
import {
  revalidateBorrowersPage,
  revalidateDeletedPage,
} from "@/lib/actions/borrowers";
import { Borrower } from "@/components/borrower/borrower-list";
import { AccountRow } from "@/components/borrower/borrower-accounts-section";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { DeletedAccountProgress } from "@/lib/cache/borrowers";

type DeletedBorrower = Borrower & {
  deleted_at?: string | null;
};

type DeletedAccount = AccountRow & {
  deleted_at?: string | null;
  created_at?: string | null;
  borrower: { id: string; first_name: string; last_name: string } | null;
  progress?: DeletedAccountProgress;
};

type DeletedPageClientProps = {
  initialBorrowers: DeletedBorrower[];
  initialAccounts: DeletedAccount[];
};

type Kind = "borrowers" | "accounts";
type Ids = { borrowers: string[]; accounts: string[] };

const DAY_MS = 86_400_000;
const noSubscribe = () => () => {};

/** "today", "yesterday", "3 days ago", "nov 2". */
function deletedWhen(date: string | null | undefined): string {
  if (!date) return "deleted";
  const then = new Date(date);
  const days = Math.floor((Date.now() - then.getTime()) / DAY_MS);
  if (days <= 0) return "deleted today";
  if (days === 1) return "deleted yesterday";
  if (days < 7) return `deleted ${days} days ago`;
  return `deleted ${then
    .toLocaleDateString("en-US", { month: "short", day: "numeric" })
    .toLowerCase()}`;
}

const initials = (first?: string | null, last?: string | null) =>
  `${(first ?? "").trim().charAt(0)}${(last ?? "").trim().charAt(0)}`.toUpperCase() ||
  "?";

const peso = (n: number) => `₱${n.toLocaleString()}`;

/**
 * The trash: deleted borrowers and accounts, kept until you restore them or
 * delete them for good. Tap a row (or its circle) to select it; a bar at the
 * bottom then restores or deletes everything picked. Each row also restores
 * on its own with one tap. Deleting for good always asks first.
 */
export default function DeletedPageClient({
  initialBorrowers,
  initialAccounts,
}: DeletedPageClientProps) {
  const router = useRouter();
  const [borrowers, setBorrowers] = useState(initialBorrowers);
  const [accounts, setAccounts] = useState(initialAccounts);
  const [picked, setPicked] = useState<{
    borrowers: Set<string>;
    accounts: Set<string>;
  }>({ borrowers: new Set(), accounts: new Set() });
  const [busy, setBusy] = useState<"restore" | "delete" | null>(null);
  /** What the "delete forever" dialog is about to remove. */
  const [confirm, setConfirm] = useState<{ ids: Ids; label: string } | null>(
    null,
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fresh server data replaces the list
    setBorrowers(initialBorrowers);
    setAccounts(initialAccounts);
    setPicked({ borrowers: new Set(), accounts: new Set() });
  }, [initialBorrowers, initialAccounts]);

  const pickedCount = picked.borrowers.size + picked.accounts.size;
  const inBrowser = useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
  const total = borrowers.length + accounts.length;

  /** Select mode: every row shows a checkbox circle. */
  const [selecting, setSelecting] = useState(false);
  /** The row tapped last, for shift-click ranges. */
  const [anchor, setAnchor] = useState<{ kind: Kind; index: number } | null>(
    null,
  );

  /**
   * Tapping a row picks it (or lets it go). With shift held, every row from
   * the one tapped before to this one takes this row's new state.
   */
  const toggle = (kind: Kind, index: number, shift = false) => {
    const list = kind === "borrowers" ? borrowers : accounts;
    const id = list[index]?.id;
    if (!id) return;
    setPicked((prev) => {
      const next = new Set(prev[kind]);
      const on = !next.has(id);
      if (shift && anchor?.kind === kind) {
        const [from, to] = [anchor.index, index].sort((a, b) => a - b);
        for (const row of list.slice(from, to + 1)) {
          if (on) next.add(row.id);
          else next.delete(row.id);
        }
      } else if (on) next.add(id);
      else next.delete(id);
      return { ...prev, [kind]: next };
    });
    setAnchor({ kind, index });
  };

  const selectEverything = () =>
    setPicked({
      borrowers: new Set(borrowers.map((b) => b.id)),
      accounts: new Set(accounts.map((a) => a.id)),
    });

  const selectAll = (kind: Kind) =>
    setPicked((prev) => ({
      ...prev,
      [kind]: new Set(
        (kind === "borrowers" ? borrowers : accounts).map((x) => x.id),
      ),
    }));

  const clearPicked = () => {
    setPicked({ borrowers: new Set(), accounts: new Set() });
    setSelecting(false);
    setAnchor(null);
  };

  const pickedIds = (): Ids => ({
    borrowers: [...picked.borrowers],
    accounts: [...picked.accounts],
  });

  const refresh = async () => {
    await revalidateBorrowersPage();
    await revalidateDeletedPage();
    router.refresh();
  };

  /** Takes items out of the lists on screen right away. */
  const drop = (ids: Ids) => {
    setBorrowers((list) => list.filter((b) => !ids.borrowers.includes(b.id)));
    setAccounts((list) => list.filter((a) => !ids.accounts.includes(a.id)));
    setPicked((prev) => ({
      borrowers: new Set(
        [...prev.borrowers].filter((id) => !ids.borrowers.includes(id)),
      ),
      accounts: new Set(
        [...prev.accounts].filter((id) => !ids.accounts.includes(id)),
      ),
    }));
  };

  const count = (ids: Ids) => ids.borrowers.length + ids.accounts.length;
  const plural = (n: number) => `${n} item${n === 1 ? "" : "s"}`;

  const restore = async (ids: Ids) => {
    if (count(ids) === 0) return;
    setBusy("restore");
    try {
      if (ids.borrowers.length > 0) {
        const { error } = await supabase
          .from("borrowers")
          .update({ deleted_at: null })
          .in("id", ids.borrowers);
        if (error) return void toast.error(error.message);
      }
      if (ids.accounts.length > 0) {
        const { error } = await supabase
          .from("accounts")
          .update({ deleted_at: null })
          .in("id", ids.accounts);
        if (error) return void toast.error(error.message);
      }
      drop(ids);
      toast.success(`Restored ${plural(count(ids))}`);
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  const deleteForever = async (ids: Ids) => {
    if (count(ids) === 0) return;
    setBusy("delete");
    try {
      if (ids.borrowers.length > 0) {
        const { error } = await supabase
          .from("borrowers")
          .delete()
          .in("id", ids.borrowers);
        if (error) return void toast.error(error.message);
      }
      if (ids.accounts.length > 0) {
        const { error } = await supabase
          .from("accounts")
          .delete()
          .in("id", ids.accounts);
        if (error) return void toast.error(error.message);
      }
      drop(ids);
      toast.success(`Deleted ${plural(count(ids))} for good`);
      await refresh();
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  };

  return (
    <div className="pb-40 lowercase">
      {/* The band; the search above it is the phone's top bar. */}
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
          <p className="text-xs font-bold tracking-wider">trash</p>
          <p
            className="mt-3 text-[40px] leading-tight font-black tracking-tight
              tabular-nums"
          >
            {total} {total === 1 ? "item" : "items"}
          </p>
          <p className="text-sm font-semibold opacity-80">
            restore anything here, or delete it for good
          </p>
          {total > 0 && (
            <button
              type="button"
              onClick={() => (selecting ? clearPicked() : setSelecting(true))}
              aria-pressed={selecting}
              className="mt-3 mr-2 inline-flex items-center gap-1.5 rounded-full
                bg-white px-3 py-1 text-xs font-black text-primary shadow-sm
                transition active:scale-95"
            >
              <CheckSquare className="size-3.5" aria-hidden="true" />
              {selecting ? "done" : "select"}
            </button>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <span
              className="rounded-full bg-white/15 px-2.5 py-1 text-xs font-bold
                tabular-nums"
            >
              {borrowers.length} borrower{borrowers.length === 1 ? "" : "s"}
            </span>
            <span
              className="rounded-full bg-white/15 px-2.5 py-1 text-xs font-bold
                tabular-nums"
            >
              {accounts.length} account{accounts.length === 1 ? "" : "s"}
            </span>
          </div>
        </div>
      </div>

      <div
        data-settle
        className="relative z-10 mx-auto -mt-8 max-w-3xl space-y-3 px-3 sm:px-6"
      >
        <Section
          title="borrowers"
          icon={UserRound}
          count={borrowers.length}
          allPicked={
            borrowers.length > 0 && picked.borrowers.size === borrowers.length
          }
          onSelectAll={() => selectAll("borrowers")}
          onEmpty={() =>
            setConfirm({
              ids: { borrowers: borrowers.map((b) => b.id), accounts: [] },
              label: `all ${borrowers.length} deleted borrower${borrowers.length === 1 ? "" : "s"}`,
            })
          }
          empty="no deleted borrowers"
        >
          {borrowers.map((b, i) => (
            <ItemRow
              key={b.id}
              picked={picked.borrowers.has(b.id)}
              selecting={selecting || pickedCount > 0}
              busy={busy !== null}
              onToggle={(shift) => toggle("borrowers", i, shift)}
              onRestore={() => restore({ borrowers: [b.id], accounts: [] })}
              badge={initials(b.first_name, b.last_name)}
              title={`${b.first_name} ${b.last_name}`.trim()}
              detail={[deletedWhen(b.deleted_at ?? b.created_at), b.contact]
                .filter(Boolean)
                .join(" · ")}
            />
          ))}
        </Section>

        <Section
          title="accounts"
          icon={Wallet}
          count={accounts.length}
          allPicked={
            accounts.length > 0 && picked.accounts.size === accounts.length
          }
          onSelectAll={() => selectAll("accounts")}
          onEmpty={() =>
            setConfirm({
              ids: { borrowers: [], accounts: accounts.map((a) => a.id) },
              label: `all ${accounts.length} deleted account${accounts.length === 1 ? "" : "s"}`,
            })
          }
          empty="no deleted accounts"
        >
          {accounts.map((a, i) => (
            <ItemRow
              key={a.id}
              picked={picked.accounts.has(a.id)}
              selecting={selecting || pickedCount > 0}
              busy={busy !== null}
              onToggle={(shift) => toggle("accounts", i, shift)}
              onRestore={() => restore({ borrowers: [], accounts: [a.id] })}
              badge={<Wallet className="size-4" aria-hidden="true" />}
              title={
                a.borrower
                  ? `${a.borrower.first_name} ${a.borrower.last_name}`
                  : "unknown borrower"
              }
              amount={peso(Number(a.principal_amount ?? 0))}
              tag={
                a.type === "cash_advance"
                  ? { text: "cash advance", tone: "amber" }
                  : { text: "loan", tone: "sky" }
              }
              detail={deletedWhen(a.deleted_at ?? a.created_at)}
              progress={a.progress}
            />
          ))}
        </Section>
      </div>

      {/* What to do with the picked items: floats above the tab bar. On the
          page body, since the page sits in a moving layer where \`fixed\`
          wouldn't hold to the screen. */}
      {inBrowser &&
        createPortal(
          <AnimatePresence>
            {(pickedCount > 0 || selecting) && (
              <m.div
                initial={{ y: 80, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: 80, opacity: 0 }}
                transition={{ type: "spring", stiffness: 420, damping: 34 }}
                className="fixed inset-x-0
                  bottom-[calc(max(env(safe-area-inset-bottom),12px)+76px)] z-40
                  flex justify-center px-4 md:bottom-6
                  md:pl-[calc(var(--sidebar-width)+1rem)]"
              >
                <div
                  className="flex w-full max-w-md items-center gap-2 rounded-2xl
                    bg-card p-2 shadow-xl ring-1 ring-black/10
                    dark:ring-white/15"
                >
                  <button
                    type="button"
                    onClick={clearPicked}
                    aria-label="Clear selection"
                    className="flex size-9 shrink-0 items-center justify-center
                      rounded-full bg-muted transition active:scale-90"
                  >
                    <X className="size-4" />
                  </button>
                  <div className="min-w-0 flex-1 leading-tight">
                    <p className="truncate text-sm font-black tabular-nums">
                      {pickedCount} selected
                    </p>
                    {pickedCount < total && (
                      <button
                        type="button"
                        onClick={selectEverything}
                        className="text-[11px] font-bold text-primary lowercase
                          underline-offset-2 hover:underline"
                      >
                        select all {total}
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={busy !== null || pickedCount === 0}
                    onClick={() => restore(pickedIds())}
                    className="flex h-9 items-center gap-1.5 rounded-full
                      bg-linear-to-br from-money-400 to-money-500 px-3.5 text-xs
                      font-bold text-white shadow-sm transition active:scale-95
                      disabled:opacity-50"
                  >
                    <RotateCcw className="size-3.5" />
                    {busy === "restore" ? "restoring…" : "restore"}
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null || pickedCount === 0}
                    onClick={() =>
                      setConfirm({
                        ids: pickedIds(),
                        label: plural(pickedCount),
                      })
                    }
                    className="flex h-9 items-center gap-1.5 rounded-full border
                      border-rose-300/70 px-3.5 text-xs font-bold text-rose-600
                      transition hover:bg-rose-500/10 active:scale-95
                      disabled:opacity-50 dark:border-rose-400/30
                      dark:text-rose-300"
                  >
                    <Trash2 className="size-3.5" />
                    delete
                  </button>
                </div>
              </m.div>
            )}
          </AnimatePresence>,
          document.body,
        )}

      {/* Deleting for good always asks first. */}
      <Dialog open={confirm !== null} onOpenChange={() => setConfirm(null)}>
        <DialogContent className="rounded-3xl lowercase sm:max-w-sm">
          <DialogHeader className="items-center text-center">
            <span
              className="mb-1 flex size-14 items-center justify-center
                rounded-full bg-rose-100 text-rose-600 dark:bg-rose-500/15
                dark:text-rose-300"
            >
              <Trash2 className="size-7" aria-hidden="true" />
            </span>
            <DialogTitle className="text-lg font-black tracking-tight">
              delete {confirm?.label} for good?
            </DialogTitle>
            <DialogDescription className="text-sm font-semibold">
              they can&apos;t be restored after this. accounts take their
              schedules and payments with them.
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy === "delete"}
              onClick={() => setConfirm(null)}
              className="h-11 flex-1 rounded-xl bg-muted text-sm font-bold
                text-muted-foreground active:bg-muted/70"
            >
              keep them
            </button>
            <button
              type="button"
              disabled={busy === "delete"}
              onClick={() => confirm && deleteForever(confirm.ids)}
              className="h-11 flex-1 rounded-xl bg-rose-600 text-sm font-bold
                text-white active:bg-rose-700 disabled:opacity-60"
            >
              {busy === "delete" ? "deleting…" : "delete for good"}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Section({
  title,
  icon: Icon,
  count,
  allPicked,
  onSelectAll,
  onEmpty,
  empty,
  children,
}: {
  title: string;
  icon: LucideIcon;
  count: number;
  allPicked: boolean;
  onSelectAll(): void;
  onEmpty(): void;
  empty: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className="rounded-3xl bg-card p-2 shadow-sm ring-1 ring-black/5
        dark:ring-white/10"
    >
      <div className="flex items-center gap-2 px-2 pt-1.5 pb-2">
        <span
          className="flex size-8 items-center justify-center rounded-full
            bg-muted text-muted-foreground"
        >
          <Icon className="size-4" aria-hidden="true" />
        </span>
        <p className="text-base font-black">{title}</p>
        <span className="text-xs font-bold text-muted-foreground tabular-nums">
          {count}
        </span>
        {count > 0 && (
          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={onSelectAll}
              disabled={allPicked}
              className="rounded-full border border-border px-3 py-1 text-xs
                font-bold text-muted-foreground transition hover:bg-muted
                disabled:opacity-40"
            >
              select all
            </button>
            <button
              type="button"
              onClick={onEmpty}
              className="rounded-full border border-rose-300/70 px-3 py-1
                text-xs font-bold text-rose-600 transition hover:bg-rose-500/10
                dark:border-rose-400/30 dark:text-rose-300"
            >
              empty
            </button>
          </div>
        )}
      </div>
      {count === 0 ? (
        <p
          className="flex items-center justify-center gap-2 rounded-2xl
            bg-muted/40 px-4 py-8 text-sm font-semibold text-muted-foreground"
        >
          <Check className="size-4" aria-hidden="true" />
          {empty}
        </p>
      ) : (
        <ul className="space-y-1">
          <AnimatePresence initial={false}>{children}</AnimatePresence>
        </ul>
      )}
    </section>
  );
}

const TAG_TONE = {
  amber: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  sky: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
} as const;

function ItemRow({
  picked,
  selecting,
  busy,
  onToggle,
  onRestore,
  badge,
  title,
  amount,
  tag,
  detail,
  progress,
}: {
  picked: boolean;
  /** Selecting is on: an empty circle shows where a pick would go. */
  selecting: boolean;
  busy: boolean;
  /** `shift`: extend from the row tapped before. */
  onToggle(shift: boolean): void;
  onRestore(): void;
  badge: React.ReactNode;
  title: string;
  amount?: string;
  tag?: { text: string; tone: keyof typeof TAG_TONE };
  detail: string;
  /** For an account: how far it had got before it was deleted. */
  progress?: DeletedAccountProgress;
}) {
  const pct =
    progress && progress.due > 0
      ? Math.min(100, (progress.paid / progress.due) * 100)
      : 0;
  return (
    <m.li
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: -24, transition: { duration: 0.18 } }}
      className={cn(
        "flex items-center gap-3 rounded-2xl px-2 py-2 transition-colors",
        picked ? "bg-primary/10 ring-2 ring-primary/30" : "hover:bg-muted/50",
      )}
    >
      <button
        type="button"
        onClick={(e) => onToggle(e.shiftKey)}
        aria-pressed={picked}
        aria-label={picked ? `Deselect ${title}` : `Select ${title}`}
        className="flex min-w-0 flex-1 items-center gap-3 text-left lowercase"
      >
        <span
          className={cn(
            `relative flex size-10 shrink-0 items-center justify-center
            rounded-full text-sm font-black transition`,
            picked
              ? "bg-primary text-primary-foreground"
              : "bg-muted text-muted-foreground",
          )}
        >
          {picked ? (
            <Check className="size-4" strokeWidth={3} />
          ) : selecting ? (
            <span
              aria-hidden="true"
              className="size-5 rounded-full border-2 border-muted-foreground/40
                bg-card"
            />
          ) : (
            badge
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-sm font-bold text-card-foreground/85">
              {title}
            </span>
            {amount && (
              <span
                className="shrink-0 text-sm font-black tabular-nums
                  text-card-foreground/70"
              >
                {amount}
              </span>
            )}
          </span>
          <span
            className="flex items-center gap-1.5 text-[11px] font-semibold
              text-muted-foreground"
          >
            {tag && (
              <span
                className={cn(
                  "rounded-full px-1.5 py-px text-[10px] font-black",
                  TAG_TONE[tag.tone],
                )}
              >
                {tag.text}
              </span>
            )}
            <span className="truncate">{detail}</span>
          </span>
          {progress && progress.total > 0 && (
            <span className="mt-1.5 flex items-center gap-2">
              <span
                className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
              >
                <span
                  className={cn(
                    "block h-full rounded-full",
                    progress.paidCount === progress.total
                      ? "bg-money-500"
                      : "bg-money-400/80",
                  )}
                  style={{ width: `${pct}%` }}
                />
              </span>
              <span
                className="shrink-0 text-[10px] font-bold text-muted-foreground
                  tabular-nums"
              >
                {progress.paidCount}/{progress.total} paid ·{" "}
                {peso(Math.round(progress.paid))} of{" "}
                {peso(Math.round(progress.due))}
              </span>
            </span>
          )}
        </span>
      </button>
      <button
        type="button"
        onClick={onRestore}
        disabled={busy}
        aria-label={`Restore ${title}`}
        className="flex h-8 shrink-0 items-center gap-1 rounded-full border
          border-money-300/70 px-2.5 text-xs font-bold text-money-700 transition
          hover:bg-money-500/10 active:scale-95 disabled:opacity-50
          dark:border-money-400/30 dark:text-money-300"
      >
        <RotateCcw className="size-3.5" />
        <span className="hidden sm:inline">restore</span>
      </button>
    </m.li>
  );
}
