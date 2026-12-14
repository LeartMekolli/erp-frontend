"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useId, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Field } from "@/components/auth/field";
import { FormMessage } from "@/components/auth/form-message";
import { SidePanel, SidePanelBody, SidePanelFoot, SidePanelHead } from "@/components/settings/side-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/api/error-message";
import { applyFieldErrors, isApiProblem } from "@/lib/api/problem";
import { useChat } from "@/lib/chat/provider";
import { useCreateGroup, useStartDirect } from "@/lib/chat/queries";
import type { ChatConversation, ChatPerson } from "@/lib/chat/types";
import { useOnline } from "@/lib/query/use-online";

import { groupTitleSchema } from "./group-settings";
import { PeoplePicker } from "./people-picker";

const groupForm = z.object({ title: groupTitleSchema });
type GroupValues = z.infer<typeof groupForm>;

/**
 * Starts a conversation, from a panel on the right (the Steps pattern). Search for people and pick one to write to
 * them (`POST /chat/direct` gives the one that exists or a new one), or, for staff, pick several to make a group with
 * a name (`POST /chat/groups`). `onOpen` is told the conversation to show; the panel closes behind it.
 */
export function NewMessageSheet({
  open,
  onClose,
  onOpen,
}: {
  open: boolean;
  onClose: () => void;
  onOpen: (conversation: ChatConversation) => void;
}) {
  return (
    <SidePanel open={open} width="narrow" label="New message" onClose={onClose}>
      <Picker
        onOpen={(conversation) => {
          onClose();
          onOpen(conversation);
        }}
      />
    </SidePanel>
  );
}

function Picker({ onOpen }: { onOpen: (conversation: ChatConversation) => void }) {
  const { api } = useChat();
  const id = useId();
  const online = useOnline();
  const direct = useStartDirect(api);
  const create = useCreateGroup(api);
  // Groups are staff only (`api.groups`, `createGroupSchema`); a partner's click starts the conversation at once.
  const groups = api.can.groups && !!api.groups;
  const [picked, setPicked] = useState<ChatPerson[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<GroupValues>({ resolver: zodResolver(groupForm), defaultValues: { title: "" } });

  const pickedIds = new Set(picked.map((person) => person.id));
  const busy = direct.isPending || create.isPending;

  const startDirect = async (person: ChatPerson) => {
    setMessage(null);
    try {
      onOpen(await direct.mutateAsync(person.id));
    } catch (error) {
      setMessage(errorMessage(error));
    }
  };

  const toggle = (person: ChatPerson) => {
    setMessage(null);
    setPicked((now) => (now.some((item) => item.id === person.id) ? now.filter((item) => item.id !== person.id) : [...now, person]));
  };

  // A group takes staff only (a partner person is a 400), so a partner person is picked alone and only while nobody
  // else is; and once one is picked nobody else can be.
  const blocked = (person: ChatPerson): string | null => {
    // Whoever is picked can always be put back.
    if (picked.length === 0 || pickedIds.has(person.id)) return null;
    if (person.kind !== "staff") return "Can't join a group";
    return picked.some((item) => item.kind !== "staff") ? "Partner people are messaged on their own" : null;
  };

  const onSubmit = async (values: GroupValues) => {
    setMessage(null);
    try {
      onOpen(await create.mutateAsync({ title: values.title, memberIds: picked.map((person) => person.id) }));
    } catch (error) {
      if (isApiProblem(error) && error.status === 400 && error.errors?.length) setMessage(applyFieldErrors(error, setError, ["title"]));
      else setMessage(errorMessage(error));
    }
  };

  const only = picked.length === 1 ? picked[0] : undefined;

  return (
    <>
      <SidePanelHead>
        <h2 className="text-[17px] font-semibold">New message</h2>
      </SidePanelHead>
      <SidePanelBody className="pt-4">
        <PeoplePicker
          label="To"
          selected={groups ? pickedIds : undefined}
          blocked={groups ? blocked : undefined}
          onPick={(person) => (groups ? toggle(person) : void startDirect(person))}
        />
      </SidePanelBody>

      {message && (
        <div className="px-5 pb-3">
          <FormMessage tone="error">{message}</FormMessage>
        </div>
      )}

      {groups && picked.length === 0 && (
        <SidePanelFoot>
          <p className="text-sm text-ink-2">Pick someone to write to. Pick several staff to make a group.</p>
        </SidePanelFoot>
      )}

      {only && (
        <SidePanelFoot>
          <Button type="button" disabled={!online || busy} aria-busy={direct.isPending || undefined} onClick={() => void startDirect(only)} className="flex-1">
            {direct.isPending ? "Opening…" : `Message ${only.name}`}
          </Button>
        </SidePanelFoot>
      )}

      {picked.length >= 2 && (
        <form onSubmit={(event) => void handleSubmit(onSubmit)(event)} noValidate className="shrink-0">
          <SidePanelFoot className="items-end">
            <div className="min-w-0 flex-1">
              <Field id={`${id}-title`} label="Group name" error={errors.title?.message} hint={`${picked.length} people, and you`}>
                {(field) => <Input {...field} {...register("title")} autoComplete="off" disabled={busy} />}
              </Field>
            </div>
            <Button type="submit" disabled={!online || busy} aria-busy={create.isPending || undefined}>
              {create.isPending ? "Creating…" : "Create group"}
            </Button>
          </SidePanelFoot>
        </form>
      )}
    </>
  );
}
