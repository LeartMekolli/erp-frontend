"use client";

import { ArrowLeft, BellOff, MoreHorizontal, Pin } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { errorMessage } from "@/lib/api/error-message";
import { useChat } from "@/lib/chat/provider";
import { useArchive, useFollow, useMute, usePins } from "@/lib/chat/queries";
import type { ChatConversation } from "@/lib/chat/types";
import { conversationAbout, conversationName } from "@/lib/chat/words";

import { ChatAvatar } from "./chat-avatar";

const HOUR_MS = 60 * 60 * 1000;

/** "Until I unmute" is a date this far ahead: erp-api's `until` is a date-time or null (null lifts the mute). */
const FAR_YEARS = 100;

/** The people named in the header before "and N more". */
const NAMED = 3;

/** "Ana", "Ana and Nora", "Ana, Nora and Dana", "Ana, Nora, Dana and 2 more". */
function nameList(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length <= NAMED) return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const rest = names.length - NAMED;
  return `${names.slice(0, NAMED).join(", ")} and ${rest} more`;
}

/** What the header's buttons and More menu items open. One left out hides its button or menu item. */
export interface ConversationHeaderActions {
  /** Opens the sheet of the conversation's pinned messages. */
  onOpenPins?: () => void;
  /** Opens the group's settings at renaming it. */
  onRenameGroup?: () => void;
  /** Opens the group's settings at who is in it, to add or remove people. */
  onGroupPeople?: () => void;
  /** Asks to confirm leaving the group. */
  onLeaveGroup?: () => void;
}

/**
 * The top of an open conversation: who or what it is, who is in it, who is online (in words), and, for a direct
 * message, whether the other person is. In the panel it also carries the back arrow and "Open in Chat"; `trailing` is
 * where the panel puts its close button. On the page it carries the actions: Follow, Pins and the More menu.
 */
export function ConversationHeader({
  conversation,
  mode,
  onBack,
  trailing,
  onOpenPins,
  onRenameGroup,
  onGroupPeople,
  onLeaveGroup,
}: {
  conversation: ChatConversation;
  mode: "panel" | "page";
  onBack?: () => void;
  trailing?: ReactNode;
} & ConversationHeaderActions) {
  const { api, presenceOf, closePanel } = useChat();
  const name = conversationName(conversation, api.area, api.workspaceName);
  const about = conversationAbout(conversation, api.area);
  // A partner's job conversation links to the first job's page (the scope holds the workshop: `partner:<id>`).
  // Never an order number: the partner's `jobs` carry a group, a product and a quantity only.
  const firstJob = api.area === "partner" && conversation.kind === "order_partner" ? conversation.jobs?.[0] : undefined;
  const jobHref = firstJob && api.scope.startsWith("partner:") ? `/partner-portal/${api.scope.slice("partner:".length)}/jobs/${firstJob.group_id}` : null;
  const other = conversation.kind === "direct" ? conversation.other_person : null;
  const online = other ? presenceOf(other).online : false;

  // Who else is here, and who of them is online now (what the socket has heard, over what the server said).
  // The panel is narrow and stays as it was: the people lines are the page's.
  const others = conversation.kind === "direct" || mode === "panel" ? [] : conversation.participants.filter((person) => person.id !== api.meId);
  const onlineNames = others.filter((person) => presenceOf(person).online).map((person) => person.name);

  const muted = conversation.muted_until !== null;
  const [error, setError] = useState<string | null>(null);

  return (
    <header className="flex flex-col">
      {/* The actions wrap under the name on a narrow screen instead of pushing the row wider than it. */}
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        {onBack && (
          <Button type="button" variant="ghost" size="icon" onClick={onBack}>
            <ArrowLeft aria-hidden />
            <span className="sr-only">Back to conversations</span>
          </Button>
        )}
        <ChatAvatar name={name} round={conversation.kind === "direct"} tone={conversation.kind === "order_team" ? "dark" : "lilac"} />
        <div className="flex min-w-32 flex-1 flex-col">
          <h2 className="text-sm font-semibold break-words text-ink">{name}</h2>
          {about &&
            (jobHref ? (
              <Link
                href={jobHref}
                onClick={mode === "panel" ? closePanel : undefined}
                className="truncate rounded-md text-caption text-ink-2 underline underline-offset-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-violet"
              >
                {about}
              </Link>
            ) : (
              <p className="truncate text-caption text-ink-2">{about}</p>
            ))}
          {other && (
            <p className="inline-flex items-center gap-1.5 text-caption text-ink-2">
              <span aria-hidden className={online ? "size-2 rounded-full bg-ship" : "size-2 rounded-full bg-line"} />
              {online ? `${other.name} online` : `${other.name} offline`}
            </p>
          )}
          {others.length > 0 && <p className="truncate text-caption text-ink-2">{nameList(others.map((person) => person.name))}</p>}
          {onlineNames.length > 0 && (
            <p className="inline-flex items-center gap-1.5 text-caption text-ink-2">
              <span aria-hidden className="size-2 rounded-full bg-ship" />
              {onlineNames.length > NAMED ? `${onlineNames.length} online` : `${nameList(onlineNames)} online`}
            </p>
          )}
          {mode === "page" && muted && (
            <p className="inline-flex items-center gap-1 text-caption text-ink-2">
              <BellOff aria-hidden className="size-3" />
              Muted
            </p>
          )}
        </div>
        {mode === "panel" && (
          <Link
            href={api.pageHref(conversation.id)}
            onClick={closePanel}
            className="shrink-0 rounded-md px-1 text-sm font-medium text-violet-ink underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-violet"
          >
            Open in Chat
          </Link>
        )}
        {mode === "page" && (
          <PageActions
            conversation={conversation}
            onOpenPins={onOpenPins}
            onRenameGroup={onRenameGroup}
            onGroupPeople={onGroupPeople}
            onLeaveGroup={onLeaveGroup}
            onError={setError}
          />
        )}
        {trailing}
      </div>
      {error && (
        <p role="alert" className="mx-3 mb-1 rounded-lg bg-ground px-3 py-1.5 text-caption text-ink">
          {error}
        </p>
      )}
    </header>
  );
}

/** Follow, Pins and the More menu, with a line under them when the server refuses one. */
function PageActions({
  conversation,
  onOpenPins,
  onRenameGroup,
  onGroupPeople,
  onLeaveGroup,
  onError,
}: { conversation: ChatConversation; onError: (message: string | null) => void } & ConversationHeaderActions) {
  const { api } = useChat();
  const follow = useFollow(api);
  const mute = useMute(api);
  const archive = useArchive(api);
  const pins = usePins(api, conversation.id);

  const run = { onError: (failure: unknown) => onError(errorMessage(failure)), onSuccess: () => onError(null) };

  // Staff follow order conversations (`following` is null where it doesn't apply, and for a partner).
  const canFollow = api.can.follow && !!api.follow && conversation.following !== null;
  const muted = conversation.muted_until !== null;
  const isGroup = conversation.kind === "group";
  // No pins, no count: a "0" next to the word says nothing a missing number doesn't.
  const pinCount = pins.isSuccess && (pins.items.length > 0 || pins.hasNextPage) ? `${pins.items.length}${pins.hasNextPage ? "+" : ""}` : null;

  const muteFor = (ms: number) => mute.mutate({ id: conversation.id, until: new Date(Date.now() + ms).toISOString() }, run);
  const muteForever = () => {
    const far = new Date();
    far.setFullYear(far.getFullYear() + FAR_YEARS);
    mute.mutate({ id: conversation.id, until: far.toISOString() }, run);
  };

  return (
    <>
      {canFollow && (
        <Button
          type="button"
          variant="secondary"
          disabled={follow.isPending}
          onClick={() => follow.mutate({ id: conversation.id, on: !conversation.following }, run)}
        >
          {conversation.following ? "Following" : "Follow"}
        </Button>
      )}
      <Button type="button" variant="ghost" onClick={() => onOpenPins?.()}>
        <Pin aria-hidden />
        {/* On a narrow screen the word gives way to the icon and the count; it stays in the name (WCAG 2.5.3). */}
        <span className="sr-only sm:not-sr-only">Pins</span>
        {/* The space sits outside the spans: a name computed from content drops a space at the edge of an inner span. */}
        {pinCount !== null && (
          <>
            {" "}
            <span className="text-ink-2">{pinCount}</span>
          </>
        )}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {/* Each message has its own "More" too, so this one says whose it is. */}
          <Button type="button" variant="ghost" size="icon" aria-label="More for this conversation">
            <MoreHorizontal aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-48">
          {muted ? (
            <DropdownMenuItem onSelect={() => mute.mutate({ id: conversation.id, until: null }, run)}>Unmute</DropdownMenuItem>
          ) : (
            <>
              <DropdownMenuItem onSelect={() => muteFor(HOUR_MS)}>Mute for 1 hour</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => muteFor(8 * HOUR_MS)}>Mute for 8 hours</DropdownMenuItem>
              <DropdownMenuItem onSelect={muteForever}>Mute until I unmute</DropdownMenuItem>
            </>
          )}
          <DropdownMenuItem onSelect={() => archive.mutate({ id: conversation.id, on: !conversation.archived }, run)}>
            {conversation.archived ? "Unarchive" : "Archive"}
          </DropdownMenuItem>
          {isGroup && api.can.groups && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => onRenameGroup?.()}>Rename</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onGroupPeople?.()}>People</DropdownMenuItem>
              {!conversation.read_only && (
                <DropdownMenuItem variant="destructive" onSelect={() => onLeaveGroup?.()}>
                  Leave
                </DropdownMenuItem>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
