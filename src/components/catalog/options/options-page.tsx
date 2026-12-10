"use client";

import { Plus } from "lucide-react";
import { notFound } from "next/navigation";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";

import { LoadFailure } from "@/components/data/load-failure";
import { useMe } from "@/components/session/session-gate";
import { Button } from "@/components/ui/button";
import { ListEmpty, ListLoading, plural } from "@/components/workflows/lists/list-tools";
import { errorMessage } from "@/lib/api/error-message";
import { can } from "@/lib/auth/permissions";
import { nameTakenOf } from "@/lib/catalog/conflicts";
import { useCreateGroup, useOptionGroups, useOptionRules } from "@/lib/catalog/queries";
import { openTakenLabel, takenText } from "@/lib/catalog/words";
import { useOnline } from "@/lib/query/use-online";

import { CatalogFrame } from "../catalog-frame";
import { ShowRetired } from "../show-retired";

import { groupElementId, GroupPanel } from "./group-panel";
import { NameDialog, type NameRefusal } from "./name-dialog";
import { ValuePanel } from "./value-panel";

/** `/catalog/options`: the option groups a customer chooses from, with their values and the rules between them. Without `catalog.read` the page isn't found. */
export function OptionsPage() {
  const { data: me } = useMe();
  if (!me) return null;
  if (!can(me, "catalog.read")) notFound();
  return <OptionsList canWrite={can(me, "catalog.write")} />;
}

/**
 * One panel per group, and the value panel from the right. Which value is open, Show retired and the dialogs are React state, so
 * the address stays `/catalog/options` and a reload opens the list with no panel. Groups are asked with `include_retired` only
 * while Show retired is on; the rules come once and each shows on the value it belongs to.
 */
function OptionsList({ canWrite }: { canWrite: boolean }) {
  const online = useOnline();
  const create = useCreateGroup();
  const [retired, setRetired] = useState(false);
  const groups = useOptionGroups(retired);
  const rules = useOptionRules();
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [refusal, setRefusal] = useState<NameRefusal | null>(null);
  // The group to scroll to and focus once it is on the page: a retired one only after Show retired has brought it.
  const pendingFocus = useRef<string | null>(null);
  // A render with nothing else changed, for the focus above when the group is already listed.
  const [, render] = useReducer((count: number) => count + 1, 0);
  // The open panel's way to switch to another value; a ref, because the panel hands it over on every render.
  const request = useRef<((id: string) => void) | null>(null);
  const register = useCallback((next: ((id: string) => void) | null) => {
    request.current = next;
  }, []);

  const list = groups.data ?? [];
  const holdsValue = open !== null && list.some((group) => group.values.some((value) => value.id === open));
  // An open value that the loaded list no longer holds, with Show retired off, was retired (itself or with its group): its panel closes.
  const retiredAway = open !== null && !holdsValue && !retired && groups.isSuccess && !groups.isPlaceholderData;

  useEffect(() => {
    const id = pendingFocus.current;
    if (id === null) return;
    const element = document.getElementById(groupElementId(id));
    if (!element) return;
    pendingFocus.current = null;
    element.scrollIntoView?.({ block: "start" });
    element.focus();
  });

  /**
   * Scrolls to a group and focuses it. A group that isn't listed (it is retired) turns Show retired on, then it is reached. The
   * focus is moved after the next render, not now: the dialog that asked is still trapping focus until it has closed.
   */
  function focusGroup(id: string) {
    pendingFocus.current = id;
    if (!list.some((group) => group.id === id)) setRetired(true);
    else render();
  }

  /** Opens a value's panel. A retired value that isn't listed turns Show retired on first. */
  function openValue(id: string) {
    if (!list.some((group) => group.values.some((value) => value.id === id))) setRetired(true);
    setOpen(id);
  }

  function openOther(id: string) {
    if (id === open) return;
    (request.current ?? openValue)(id);
  }

  async function createGroup(name: string) {
    setRefusal(null);
    try {
      const made = await create.mutateAsync({ name });
      setCreating(false);
      // A new group is always active, so it is listed once the list has refreshed: Show retired stays as it is.
      pendingFocus.current = made.id;
      render();
    } catch (error) {
      const taken = nameTakenOf(error, "option_group");
      setRefusal(
        taken
          ? {
              text: takenText(taken),
              open: {
                label: openTakenLabel(taken),
                run: () => {
                  setCreating(false);
                  focusGroup(taken.id);
                },
              },
            }
          : { text: errorMessage(error) },
      );
    }
  }

  const newGroup = (
    <Button
      className="min-h-11 md:min-h-0"
      disabled={!online}
      onClick={() => {
        setRefusal(null);
        setCreating(true);
      }}
    >
      <Plus aria-hidden />
      New option group
    </Button>
  );

  const failure = groups.isError ? groups : rules.isError ? rules : null;

  return (
    <CatalogFrame title="Options" action={canWrite && newGroup}>
      <div className="flex flex-wrap items-center gap-2 px-1">
        <ShowRetired on={retired} onChange={setRetired} />
        <p aria-live="polite" className="ml-auto self-center text-caption text-ink-2 tabular-nums">
          {groups.data ? plural(list.length, "group") : ""}
        </p>
      </div>
      {failure ? (
        <section aria-label="Option groups" className="rounded-[20px] bg-card p-3">
          <LoadFailure error={failure.error} fallback="The option groups couldn’t be loaded." onRetry={() => void failure.refetch()} />
        </section>
      ) : groups.isPending || rules.isPending ? (
        <section aria-label="Option groups" className="rounded-[20px] bg-card p-3">
          <ListLoading label="Loading option groups" />
        </section>
      ) : list.length === 0 ? (
        <section aria-label="Option groups" className="rounded-[20px] bg-card p-3">
          <ListEmpty title={retired ? "No option groups yet" : "No active option groups"} action={canWrite && newGroup}>
            {retired
              ? "An option group is something a customer chooses, such as a finish. You add its values next."
              : "An option group is something a customer chooses, such as a finish. Retired ones show with Show retired."}
          </ListEmpty>
        </section>
      ) : (
        list.map((group) => (
          <GroupPanel key={group.id} group={group} rules={rules.data ?? []} canWrite={canWrite} openValueId={open} onOpenValue={openOther} onOpenGroup={focusGroup} />
        ))
      )}

      {creating && (
        <NameDialog
          title="New option group"
          label="Name"
          initial=""
          submit="Create group"
          hint="Something a customer chooses, such as a finish. You add its values next."
          refusal={refusal}
          onSubmit={createGroup}
          onClose={() => setCreating(false)}
        />
      )}
      <ValuePanel
        // While Show retired brings a retired value in, the list is still the old one: the panel waits instead of calling it removed.
        valueId={holdsValue || (!groups.isPlaceholderData && !retiredAway) ? open : null}
        groups={list}
        rules={rules.data ?? []}
        canWrite={canWrite}
        onClose={() => setOpen(null)}
        onOpen={openValue}
        onRegisterOpen={register}
      />
    </CatalogFrame>
  );
}
