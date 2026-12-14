"use client";

import { useQuery } from "@tanstack/react-query";
import { DownloadIcon, FileIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { errorMessage } from "@/lib/api/error-message";
import { chatKeys } from "@/lib/chat/keys";
import { useChat } from "@/lib/chat/provider";
import type { ChatMessage } from "@/lib/chat/types";
import { openLink } from "@/lib/files/open-link";

type Attachment = ChatMessage["attachments"][number];

/** A link lasts a few minutes (`expires_at`); a thumbnail's is kept this long before it is asked for again. */
const URL_FRESH_MS = 4 * 60_000;

function sizeOf(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** What a message carries: pictures as thumbnails that open larger, anything else as a card with Download. */
export function AttachmentList({ message }: { message: ChatMessage }) {
  if (message.attachments.length === 0) return null;
  return (
    <ul aria-label="Attachments" className="mt-1 flex flex-wrap gap-2">
      {message.attachments.map((attachment) => (
        <li key={attachment.file_version_id}>
          {attachment.content_type.startsWith("image/") ? (
            <ImageAttachment messageId={message.id} attachment={attachment} />
          ) : (
            <FileCard messageId={message.id} attachment={attachment} />
          )}
        </li>
      ))}
    </ul>
  );
}

function useAttachmentUrl(messageId: string, fileVersionId: string, enabled: boolean) {
  const { api } = useChat();
  return useQuery({
    queryKey: [...chatKeys(api.scope).all, "attachment", messageId, fileVersionId],
    queryFn: () => api.attachmentUrl(messageId, fileVersionId),
    staleTime: URL_FRESH_MS,
    // Not the app's minute refresh or on focus: every new link downloads the picture again. A shown picture needs no
    // new link; one that stops loading (its link ran out) asks for one (`onError` below).
    refetchInterval: false,
    refetchOnWindowFocus: false,
    enabled,
  });
}

function ImageAttachment({ messageId, attachment }: { messageId: string; attachment: Attachment }) {
  const [open, setOpen] = useState(false);
  const url = useAttachmentUrl(messageId, attachment.file_version_id, true);
  // The link that failed to load, so a link that fails again isn't asked for over and over.
  const [failed, setFailed] = useState<string | null>(null);
  const onError = () => {
    if (!url.data || failed === url.data) return;
    setFailed(url.data);
    void url.refetch();
  };

  if (!url.data) {
    return (
      <div className="grid h-24 w-32 place-items-center rounded-lg border border-line bg-ground px-2 text-center text-caption text-ink-2">
        {url.isError ? errorMessage(url.error) : <span role="status">Loading {attachment.name}…</span>}
      </div>
    );
  }
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Open ${attachment.name}`}
        className="block overflow-hidden rounded-lg border border-line focus-visible:outline-2 focus-visible:outline-violet"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url.data} alt={attachment.name} onError={onError} className="h-24 w-auto max-w-48 object-cover" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-3xl">
          <DialogTitle>{attachment.name}</DialogTitle>
          <DialogDescription className="sr-only">The picture at its full size.</DialogDescription>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url.data} alt={attachment.name} onError={onError} className="max-h-[70vh] w-full object-contain" />
        </DialogContent>
      </Dialog>
    </>
  );
}

function FileCard({ messageId, attachment }: { messageId: string; attachment: Attachment }) {
  const { api } = useChat();
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setError(null);
    try {
      await openLink(() => api.attachmentUrl(messageId, attachment.file_version_id));
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  return (
    <div className="flex max-w-72 items-center gap-3 rounded-lg border border-line bg-card p-2">
      <FileIcon aria-hidden className="size-5 shrink-0 text-ink-2" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-ink">{attachment.name}</p>
        <p className="text-caption text-ink-2">{sizeOf(attachment.size)}</p>
        {error && (
          <p role="alert" className="text-caption text-late-ink">
            {error}
          </p>
        )}
      </div>
      <Button type="button" variant="secondary" size="icon-sm" aria-label={`Download ${attachment.name}`} onClick={() => void download()}>
        <DownloadIcon aria-hidden />
      </Button>
    </div>
  );
}
