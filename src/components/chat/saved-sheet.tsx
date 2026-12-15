"use client";

import { Bookmark } from "lucide-react";
import { useState } from "react";

import { FormMessage } from "@/components/auth/form-message";
import { ListEnd } from "@/components/data/list-end";
import { LoadFailure } from "@/components/data/load-failure";
import { SidePanel, SidePanelBody, SidePanelHead } from "@/components/settings/side-panel";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api/error-message";
import { useChat } from "@/lib/chat/provider";
import { useConversation, useSave, useSaved } from "@/lib/chat/queries";
import type { ChatMessage } from "@/lib/chat/types";
import { conversationAbout, conversationName } from "@/lib/chat/words";

import { MessageRow } from "./pins-sheet";

/**
 * What the person saved, newest first (`GET .../chat/saved`), in a panel on the right: only they see it. Choosing one
 * closes the panel and opens the message where it is (`onOpenMessage` knows whether that is this page or another
 * conversation). Remove takes it off the list.
 */
export function SavedSheet({
  open,
  onClose,
  onOpenMessage,
}: {
  open: boolean;
  onClose: () => void;
  onOpenMessage: (message: ChatMessage) => void;
}) {
  return (
    <SidePanel open={open} width="narrow" label="Saved messages" onClose={onClose}>
      <SidePanelHead>
        <h2 className="text-[17px] font-semibold">Saved messages</h2>
      </SidePanelHead>
      <SidePanelBody className="pt-3">
        <SavedList
          onOpenMessage={(message) => {
            onClose();
            onOpenMessage(message);
          }}
        />
      </SidePanelBody>
    </SidePanel>
  );
}

function SavedList({ onOpenMessage }: { onOpenMessage: (message: ChatMessage) => void }) {
  const { api } = useChat();
  const list = useSaved(api);
  const save = useSave(api);
  const [message, setMessage] = useState<string | null>(null);

  if (list.isPending) {
    return (
      <p role="status" className="py-6 text-sm text-ink-2">
        Loading saved messages…
      </p>
    );
  }
  if (list.isError && list.items.length === 0) {
    return <LoadFailure error={list.error} fallback="Your saved messages couldn't be loaded." onRetry={() => void list.refetch()} />;
  }
  if (list.items.length === 0) {
    return <p className="py-14 text-center text-sm text-ink-2">You haven&apos;t saved any messages yet. Save one from its menu to find it here.</p>;
  }

  const remove = async (item: ChatMessage) => {
    setMessage(null);
    try {
      await save.mutateAsync({ message: item, on: false });
    } catch (error) {
      setMessage(errorMessage(error));
    }
  };

  return (
    <>
      {message && (
        <div className="pb-2">
          <FormMessage tone="error">{message}</FormMessage>
        </div>
      )}
      <ul aria-label="Saved messages" className="flex flex-col">
        {list.items.map((item) => (
          <MessageRow
            key={item.id}
            message={item}
            where={<Where conversationId={item.conversation_id} />}
            onOpen={() => onOpenMessage(item)}
            trailing={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove the message from ${item.author?.name ?? "someone"} from saved`}
                disabled={save.isPending}
                onClick={() => void remove(item)}
                className="mt-1.5 mr-1 shrink-0"
              >
                <Bookmark aria-hidden className="fill-current" />
              </Button>
            }
          />
        ))}
      </ul>
      <ListEnd list={list} />
    </>
  );
}

/** " in Team", or in the group's or person's name; the conversation is read once and shared with the rest of the chat. */
function Where({ conversationId }: { conversationId: string }) {
  const { api } = useChat();
  const conversation = useConversation(api, conversationId);
  if (!conversation.data) return null;
  const name = conversationName(conversation.data, api.area, api.workspaceName);
  const about = conversationAbout(conversation.data, api.area);
  return (
    <>
      {" in "}
      {name}
      {about ? ` · ${about}` : ""}
    </>
  );
}
