"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useId, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import { FormMessage } from "@/components/auth/form-message";
import { Field } from "@/components/auth/field";
import { SidePanel, SidePanelBody, SidePanelHead } from "@/components/settings/side-panel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/api/error-message";
import { applyFieldErrors, isApiProblem } from "@/lib/api/problem";
import { useChat } from "@/lib/chat/provider";
import { useAddMembers, useLeaveGroup, useRemoveMember, useRenameGroup } from "@/lib/chat/queries";
import type { ChatConversation, ChatPerson } from "@/lib/chat/types";
import { conversationName } from "@/lib/chat/words";
import { useOnline } from "@/lib/query/use-online";

import { ChatAvatar } from "./chat-avatar";
import { PeoplePicker } from "./people-picker";

/** A group's title: trimmed, 1 to 80 characters (`conversations.service.ts:53` `title`). */
export const GROUP_TITLE_LIMIT = 80;

export const groupTitleSchema = z
  .string()
  .trim()
  .min(1, "Enter a name for the group.")
  .max(GROUP_TITLE_LIMIT, `Use at most ${GROUP_TITLE_LIMIT} characters.`);

const titleForm = z.object({ title: groupTitleSchema });
type TitleValues = z.infer<typeof titleForm>;

/** Which part of the group's settings is open: the panel on its name, the panel on its people, or the "leave?" question. */
export type GroupSettingsMode = "rename" | "people" | "leave";

/**
 * A group's settings, opened from the header's More menu: rename it, see who is in it, add people, remove someone
 * (erp-api says who may: `can_remove_members` is true for the group's creator or a `chat.moderate` holder,
 * `chat-response.ts:38-39`; a 403 anyway is said in place), and leave it, after asking. `mode` is what is open (null for nothing); `onMode` changes it.
 */
export function GroupSettings({
  conversation,
  mode,
  onMode,
}: {
  conversation: ChatConversation;
  mode: GroupSettingsMode | null;
  onMode: (mode: GroupSettingsMode | null) => void;
}) {
  const close = () => onMode(null);
  return (
    <>
      <SidePanel open={mode === "rename" || mode === "people"} width="narrow" label="Group settings" onClose={close}>
        <Settings conversation={conversation} focus={mode === "people" ? "people" : "rename"} onLeave={() => onMode("leave")} />
      </SidePanel>
      <LeaveDialog conversation={conversation} open={mode === "leave"} onClose={close} />
    </>
  );
}

function Settings({ conversation, focus, onLeave }: { conversation: ChatConversation; focus: "rename" | "people"; onLeave: () => void }) {
  const { api } = useChat();
  const peopleHeading = useRef<HTMLHeadingElement>(null);
  const [picked, setPicked] = useState<ChatPerson[]>([]);
  const [removing, setRemoving] = useState<ChatPerson | null>(null);
  const add = useAddMembers(api);
  const online = useOnline();
  const [addFailure, setAddFailure] = useState<string | null>(null);

  // A group I left (or one that closed) can be read but not changed: the server answers 409 to every write.
  const canChange = !conversation.read_only;
  const members = conversation.members;
  const memberIds = new Set(members.map((person) => person.id));
  const pickedIds = new Set(picked.map((person) => person.id));

  useEffect(() => {
    if (focus === "people") peopleHeading.current?.focus();
  }, [focus]);

  const toggle = (person: ChatPerson) =>
    setPicked((now) => (now.some((item) => item.id === person.id) ? now.filter((item) => item.id !== person.id) : [...now, person]));

  const submitAdd = async () => {
    setAddFailure(null);
    try {
      await add.mutateAsync({ id: conversation.id, userIds: picked.map((person) => person.id) });
      setPicked([]);
    } catch (error) {
      setAddFailure(errorMessage(error));
    }
  };

  return (
    <>
      <SidePanelHead>
        <div className="flex min-w-0 flex-col">
          <h2 className="text-[17px] font-semibold [overflow-wrap:anywhere]">Group settings</h2>
          <p className="text-caption text-ink-2 [overflow-wrap:anywhere]">{conversationName(conversation, api.area, api.workspaceName)}</p>
        </div>
      </SidePanelHead>
      <SidePanelBody className="flex flex-col gap-6 pt-4">
        {canChange ? (
          <RenameForm conversation={conversation} autoFocus={focus === "rename"} />
        ) : (
          <p role="status" className="text-sm text-ink-2">
            You can read this group, but no longer write in it or change it.
          </p>
        )}

        <section aria-labelledby="group-people" className="flex flex-col gap-3">
          <h3 id="group-people" ref={peopleHeading} tabIndex={-1} className="text-sm font-semibold outline-none">
            People in the group ({members.length})
          </h3>
          <ul className="flex flex-col gap-0.5">
            {members.map((person) => (
              <li key={person.id} className="flex min-h-11 items-center gap-3 px-2">
                <ChatAvatar name={person.name} round className="size-8 text-xs" />
                <span className="min-w-0 flex-1 text-sm font-medium break-words">
                  {person.name}
                  {person.id === api.meId && <span className="font-normal text-ink-2"> (you)</span>}
                  {!person.active && <span className="font-normal text-ink-2"> · Inactive</span>}
                </span>
                {canChange && conversation.can_remove_members && person.id !== api.meId && (
                  <Button type="button" variant="ghost" aria-label={`Remove ${person.name} from the group`} onClick={() => setRemoving(person)}>
                    Remove
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>

        {canChange && (
          <section aria-labelledby="group-add" className="flex flex-col gap-3">
            <h3 id="group-add" className="text-sm font-semibold">
              Add people
            </h3>
            <PeoplePicker
              label="Search people to add"
              selected={pickedIds}
              already={memberIds}
              // A group is staff only (`createGroupSchema`: "other active staff members"); a partner person is a 400.
              blocked={(person) => (person.kind === "staff" ? null : "Can't join a group")}
              onPick={toggle}
            />
            {addFailure && <FormMessage tone="error">{addFailure}</FormMessage>}
            {picked.length > 0 && (
              <Button type="button" disabled={!online || add.isPending} aria-busy={add.isPending || undefined} onClick={() => void submitAdd()}>
                {add.isPending ? "Adding…" : picked.length === 1 ? `Add ${picked[0]?.name ?? ""}` : `Add ${picked.length} people`}
              </Button>
            )}
          </section>
        )}

        {canChange && (
          <div className="border-t border-line pt-4">
            <Button type="button" variant="secondary" onClick={onLeave} className="text-late-ink">
              Leave group
            </Button>
          </div>
        )}
      </SidePanelBody>

      <RemoveDialog conversation={conversation} person={removing} onClose={() => setRemoving(null)} />
    </>
  );
}

/** The group's name: one field, saved with Save, the server's refusal under it. */
function RenameForm({ conversation, autoFocus }: { conversation: ChatConversation; autoFocus: boolean }) {
  const { api } = useChat();
  const id = useId();
  const online = useOnline();
  const rename = useRenameGroup(api);
  const [message, setMessage] = useState<string | null>(null);
  const current = conversation.title ?? "";
  const {
    register,
    handleSubmit,
    setError,
    setFocus,
    reset,
    control,
    formState: { errors },
  } = useForm<TitleValues>({ resolver: zodResolver(titleForm), defaultValues: { title: current } });

  useEffect(() => {
    if (autoFocus) setFocus("title");
  }, [autoFocus, setFocus]);

  const typed = useWatch({ control, name: "title" });
  const unchanged = typed.trim() === current;

  const onSubmit = async (values: TitleValues) => {
    setMessage(null);
    try {
      const renamed = await rename.mutateAsync({ id: conversation.id, title: values.title });
      reset({ title: renamed.title ?? values.title });
    } catch (error) {
      if (isApiProblem(error) && error.status === 400 && error.errors?.length) setMessage(applyFieldErrors(error, setError, ["title"]));
      else setMessage(errorMessage(error));
    }
  };

  return (
    <form onSubmit={(event) => void handleSubmit(onSubmit)(event)} noValidate className="flex flex-col gap-3">
      {message && <FormMessage tone="error">{message}</FormMessage>}
      <fieldset disabled={rename.isPending} className="flex min-w-0 flex-col">
        <Field id={`${id}-title`} label="Group name" error={errors.title?.message}>
          {(field) => <Input {...field} {...register("title")} autoComplete="off" />}
        </Field>
      </fieldset>
      <div className="flex justify-end">
        <Button type="submit" disabled={!online || rename.isPending || unchanged} aria-busy={rename.isPending || undefined}>
          {rename.isPending ? "Saving…" : "Save name"}
        </Button>
      </div>
    </form>
  );
}

/** "Remove {name}?": it can't be undone by them, and they lose the group altogether (a 404 for them afterwards). */
function RemoveDialog({ conversation, person, onClose }: { conversation: ChatConversation; person: ChatPerson | null; onClose: () => void }) {
  const { api } = useChat();
  const remove = useRemoveMember(api);
  const [failure, setFailure] = useState<string | null>(null);
  const [shown, setShown] = useState(person);
  // Keeps the person while the dialog fades out.
  if (person && person !== shown) setShown(person);
  const asked = person ?? shown;

  const close = () => {
    if (remove.isPending) return;
    setFailure(null);
    onClose();
  };

  const confirm = async () => {
    if (!asked) return;
    setFailure(null);
    try {
      await remove.mutateAsync({ id: conversation.id, userId: asked.id });
    } catch (error) {
      setFailure(errorMessage(error));
      return;
    }
    onClose();
  };

  return (
    <Confirm
      open={person !== null}
      title={`Remove ${asked?.name ?? ""}?`}
      words="They lose the group altogether: they can't read it any more. Everyone in it sees that they were removed."
      keep="Keep them"
      go="Remove"
      busy="Removing…"
      pending={remove.isPending}
      failure={failure}
      onCancel={close}
      onConfirm={() => void confirm()}
    />
  );
}

/** "Leave {group}?": the person keeps reading what was said until now, and writes nothing more. */
function LeaveDialog({ conversation, open, onClose }: { conversation: ChatConversation; open: boolean; onClose: () => void }) {
  const { api } = useChat();
  const leave = useLeaveGroup(api);
  const [failure, setFailure] = useState<string | null>(null);
  const name = conversationName(conversation, api.area, api.workspaceName);

  const close = () => {
    if (leave.isPending) return;
    setFailure(null);
    onClose();
  };

  const confirm = async () => {
    setFailure(null);
    try {
      await leave.mutateAsync({ id: conversation.id });
    } catch (error) {
      setFailure(errorMessage(error));
      return;
    }
    onClose();
  };

  return (
    <Confirm
      open={open}
      title={`Leave ${name}?`}
      words="You can still read what was said until now, but you won't see anything new or be able to write in it. Someone can add you back."
      keep="Stay"
      go="Leave group"
      busy="Leaving…"
      pending={leave.isPending}
      failure={failure}
      onCancel={close}
      onConfirm={() => void confirm()}
    />
  );
}

/** The question before something that can't be taken back by the person: a title, what it does, and the two answers. */
function Confirm({
  open,
  title,
  words,
  keep,
  go,
  busy,
  pending,
  failure,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  words: string;
  keep: string;
  go: string;
  busy: string;
  pending: boolean;
  failure: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const online = useOnline();
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent
        role="alertdialog"
        showCloseButton={false}
        className="max-w-[calc(100%-1.5rem)] gap-5 p-5 sm:max-w-md max-sm:top-auto max-sm:bottom-3 max-sm:translate-y-0"
      >
        <div className="flex flex-col gap-1.5">
          <DialogTitle className="text-[17px] font-semibold [overflow-wrap:anywhere]">{title}</DialogTitle>
          <DialogDescription className="text-sm text-ink-2">{words}</DialogDescription>
        </div>
        {failure && <FormMessage tone="error">{failure}</FormMessage>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={onCancel} disabled={pending}>
            {keep}
          </Button>
          <Button type="button" onClick={onConfirm} disabled={!online || pending} aria-busy={pending || undefined} className="bg-late-ink hover:bg-late-ink/85">
            {pending ? busy : go}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
