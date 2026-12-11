import { HttpResponse } from "msw";

import { server } from "./msw";

/** A change that was sent to erp-api. */
export interface SentChange {
  method: string;
  path: string;
  body: Record<string, unknown>;
}

/**
 * Records every change sent to a product or its workflow into `sent`, in order (reads are left out). Call it in `beforeEach`, and
 * stop with `server.events.removeAllListeners()` in `afterEach`.
 */
export function recordProductChanges(sent: SentChange[]): void {
  sent.length = 0;
  server.events.on("request:start", ({ request }) => {
    const path = new URL(request.url).pathname;
    // Asking whether a configuration works (Try it's check) changes nothing, so it isn't a change.
    if (request.method === "GET" || path.endsWith("/check")) return;
    if (!path.startsWith("/catalog/products") && !path.startsWith("/workflow/products")) return;
    void request
      .clone()
      .text()
      .then((text) => sent.push({ method: request.method, path, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} }));
  });
}

/** erp-api's refusal as a response: `extra` holds its `code` and any other member (`used_by`, `errors`...). */
export const problemResponse = (status: number, extra: Record<string, unknown> = {}) =>
  HttpResponse.json({ type: "about:blank", title: "Refused", status, ...extra }, { status, headers: { "content-type": "application/problem+json" } });
