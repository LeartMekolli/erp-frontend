"use client";

import { ChevronDown } from "lucide-react";
import { useId, useState } from "react";

import { ListEnd } from "@/components/data/list-end";
import { LoadFailure } from "@/components/data/load-failure";
import { SearchField } from "@/components/orders/toolbar";
import { useMe } from "@/components/session/session-gate";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { StaffUser } from "@/lib/api/schema-types";
import { useFormat } from "@/lib/format/use-format";
import { workspaceToday } from "@/lib/orders/labels";
import { useUser, useUsers, type UsersStatus, type UsersView } from "@/lib/settings/queries";
import { useMediaQuery } from "@/lib/use-media-query";

import { useLeaveGuard } from "../unsaved-dialog";

import { PersonPanel } from "./person-panel";
import { UsersTable } from "./users-table";

const STATUSES: { value: UsersStatus; label: string }[] = [
  { value: "active", label: "Active" },
  { value: "deactivated", label: "Deactivated" },
  { value: "all", label: "All" },
];

const DEFAULT_VIEW: UsersView = { q: "", status: "active" };

/**
 * Settings' Users tab: every staff member, searched by name or email and filtered by status in erp-api,
 * newest first. A row opens the person's panel over the list; the list stays usable behind it, so another row
 * switches the panel. The view and the open person are state: the address stays `/settings`.
 *
 * `openPersonId` (the page's `openPerson`, from Invite someone's "Open {first}'s panel") opens that person's
 * panel as the tab mounts, read from `GET /users/:id`. They may be deactivated, so the list starts on All.
 * If they can't be read (gone, or the read fails), the list shows without a panel.
 */
export function UsersTab({ openPersonId = null }: { openPersonId?: string | null }) {
  const me = useMe().data;
  const format = useFormat();
  const [view, setView] = useState<UsersView>(openPersonId ? { q: "", status: "all" } : DEFAULT_VIEW);
  const [selected, setSelected] = useState<StaffUser | null>(null);
  const [waitingFor, setWaitingFor] = useState(openPersonId);
  const list = useUsers(view);
  // Read on their own, so the panel opens even when they're further down than the first page.
  const requested = useUser(waitingFor);
  if (waitingFor && !requested.isPending) {
    setWaitingFor(null);
    if (requested.data) setSelected(requested.data);
  }
  const wide = useMediaQuery("(min-width: 768px)");
  const today = workspaceToday(format.timeZone);
  // The open person as the list has them now; if a new view left them out, as they were when opened.
  const open = selected ? (list.items.find((user) => user.id === selected.id) ?? selected) : null;
  const change = (patch: Partial<UsersView>) => setView((current) => ({ ...current, ...patch }));
  // Another row, while Change roles or Change skills has changes, asks first; the same row keeps the editor.
  const { leave } = useLeaveGuard();
  const openUser = (user: StaffUser) => {
    if (user.id === open?.id) setSelected(user);
    else leave(() => setSelected(user));
  };

  return (
    <>
      <div className="flex items-center gap-2 border-b border-line px-1 pb-3">
        <div className="flex min-w-0 flex-1 md:w-70 md:flex-none">
          <SearchField q={view.q || null} onSearch={(q) => change({ q: q ?? "" })} label="Search people" placeholder="Name or email" />
        </div>
        {wide ? <StatusSwitch value={view.status} onChange={(status) => change({ status })} /> : <StatusMenu value={view.status} onChange={(status) => change({ status })} />}
      </div>
      {list.isPending ? (
        <div role="status" aria-label="Loading people" className="flex flex-col gap-2 pt-3">
          {[0, 1, 2, 3].map((n) => (
            <div key={n} aria-hidden className="h-12 animate-pulse rounded-xl bg-ground motion-reduce:animate-none" />
          ))}
        </div>
      ) : list.isError && list.items.length === 0 ? (
        <div className="px-1 pt-3">
          <LoadFailure error={list.error} fallback="People couldn't be loaded." onRetry={() => void list.refetch()} />
        </div>
      ) : list.items.length === 0 ? (
        <Empty view={view} onClear={() => change({ q: "" })} />
      ) : (
        <>
          <UsersTable
            users={list.items}
            meId={me?.user.id ?? ""}
            today={today}
            selectedId={open?.id ?? null}
            onOpen={openUser}
            busy={list.isPlaceholderData}
          />
          <ListEnd list={list} end="That's everyone." />
        </>
      )}
      <PersonPanel user={open} onClose={() => setSelected(null)} onChange={setSelected} />
    </>
  );
}

/** Nothing to show: a search that matched nobody says where else to look. */
function Empty({ view, onClear }: { view: UsersView; onClear: () => void }) {
  const q = view.q.trim();
  if (q) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
        <p className="text-[15px] font-semibold text-ink">Nobody matches &quot;{q}&quot;.</p>
        <p className="max-w-[46ch] text-sm/normal text-ink-2">Search looks at names and emails. Someone who hasn&apos;t joined yet is on Invitations.</p>
        <Button variant="secondary" onClick={onClear}>
          Clear search
        </Button>
      </div>
    );
  }
  return <p className="px-1 py-8 text-center text-sm text-ink-2">{view.status === "deactivated" ? "Nobody is deactivated." : "Nobody here yet."}</p>;
}

/** From 768 px: Active, Deactivated or All as native radios, so the arrow keys move between them. */
function StatusSwitch({ value, onChange }: { value: UsersStatus; onChange: (status: UsersStatus) => void }) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label="Status" className="inline-flex shrink-0 rounded-xl bg-ground p-[3px]">
      {STATUSES.map((status) => (
        <label
          key={status.value}
          className="flex min-h-9 cursor-pointer items-center rounded-[9px] px-3 text-sm font-medium whitespace-nowrap text-ink-2 has-checked:bg-card has-checked:text-ink has-checked:shadow-[0_1px_2px_rgb(22_20_28/0.08)] has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-violet pointer-coarse:min-h-11"
        >
          <input type="radio" name={name} value={status.value} checked={value === status.value} onChange={() => onChange(status.value)} className="sr-only" />
          {status.label}
        </label>
      ))}
    </div>
  );
}

/** Below 768 px: the same choice in a menu, so the search keeps the row. */
function StatusMenu({ value, onChange }: { value: UsersStatus; onChange: (status: UsersStatus) => void }) {
  const label = STATUSES.find((status) => status.value === value)?.label ?? "";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" aria-label={`Status: ${label}`} className="h-11 shrink-0 px-3 font-medium">
          <span className="max-[359px]:sr-only">{label}</span>
          <ChevronDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48 rounded-xl p-1.5">
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => onChange(next as UsersStatus)}>
          {STATUSES.map((status) => (
            <DropdownMenuRadioItem key={status.value} value={status.value} className="min-h-11">
              {status.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
