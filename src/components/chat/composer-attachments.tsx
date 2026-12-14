"use client";

import { PaperclipIcon, XIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { UploadStatus } from "@/components/data/upload-status";
import { Button } from "@/components/ui/button";
import type { UploadTarget } from "@/lib/upload/upload";
import { useUpload, type UploadPhase } from "@/lib/upload/use-upload";

/** erp-api's limit on a message's files (`messages.service.ts` `MESSAGE_MAX_ATTACHMENTS`). */
export const MAX_ATTACHMENTS = 10;

export interface AttachedFile {
  /** Local only: tells two files with the same name apart. */
  id: string;
  file: File;
}

/** What one file's upload reports upward: Send waits until every file is `done`. */
export interface AttachmentStatus {
  phase: UploadPhase;
  versionId: string | null;
}

interface AttachmentUploadProps {
  item: AttachedFile;
  target: UploadTarget;
  onReport(id: string, status: AttachmentStatus): void;
  onRemove(id: string): void;
}

/**
 * One attached file. `useUpload` handles a single file, and hooks can't run in a loop, so each file gets this small
 * component: it starts its own upload when it appears and reports where it is.
 */
export function AttachmentUpload({ item, target, onReport, onRemove }: AttachmentUploadProps) {
  const upload = useUpload(target);

  // The first render's upload function starts the run; `useUpload` stops it when the file is removed.
  const first = useRef(upload);
  useEffect(() => {
    first.current.upload(item.file);
  }, [item.file]);

  const { phase, versionId } = upload;
  useEffect(() => {
    onReport(item.id, { phase, versionId: versionId ?? null });
  }, [item.id, onReport, phase, versionId]);

  return (
    <li className="flex items-start gap-2 rounded-lg border border-line px-2 py-1 text-caption">
      <PaperclipIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{item.file.name}</p>
        <UploadStatus upload={upload} />
      </div>
      <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${item.file.name}`} onClick={() => onRemove(item.id)}>
        <XIcon aria-hidden />
      </Button>
    </li>
  );
}
