"use client";

import { ExternalLink } from "lucide-react";
import { useId } from "react";

import { isApiProblem } from "@/lib/api/problem";
import { useStepTypeSopLink } from "@/lib/workflows/queries";

/** A saved how-to's name as a button that opens it: erp-api signs a short-lived link, asked for when it is pressed. */
export function StepTypeSopLink({ stepTypeId, name }: { stepTypeId: string; name: string }) {
  const link = useStepTypeSopLink(stepTypeId);
  const errorId = useId();
  const failure = link.error;
  const text = failure === null ? null : isApiProblem(failure) && failure.status === 409 ? "The file isn’t ready yet. Try again in a moment." : "Couldn’t open the how-to. Try again.";
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <button
        type="button"
        disabled={link.isPending}
        aria-describedby={text ? errorId : undefined}
        onClick={() => {
          // The tab opens now, inside the click, so no browser takes it for a pop-up; the signed link is set once erp-api answers.
          const tab = window.open("", "_blank");
          if (tab) tab.opener = null;
          link.mutate(undefined, {
            onSuccess: ({ url }) => {
              if (tab) tab.location.href = url;
              else window.open(url, "_blank", "noopener,noreferrer");
            },
            onError: () => tab?.close(),
          });
        }}
        className="inline-flex min-h-9 w-fit max-w-full items-center gap-1.5 rounded-md text-left text-sm font-medium text-ink underline decoration-lilac-2 decoration-2 underline-offset-4 outline-none hover:decoration-violet focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11"
      >
        <span className="[overflow-wrap:anywhere]">{name}</span>
        <ExternalLink aria-hidden className="size-3.5 shrink-0 text-ink-2" />
      </button>
      {text && (
        <span id={errorId} role="alert" className="text-sm text-late-ink">
          {text}
        </span>
      )}
    </span>
  );
}
