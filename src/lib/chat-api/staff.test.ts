import { waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { fakeState } from "../../../test/fake-erp-api/state";
import { CLERK, STAFF } from "../../../test/fake-erp-api/seed";
import { server } from "../../../test/msw";
import { renderHookAs } from "../../../test/render";

import { useStaffChatApi } from "./staff";

afterEach(() => server.events.removeAllListeners());

/** The URLs of the requests the app sends, newest last. */
function watchRequests(): URL[] {
  const urls: URL[] = [];
  server.events.on("request:start", ({ request }) => {
    urls.push(new URL(request.url));
  });
  return urls;
}

describe("the staff chat API", () => {
  it("maps the People tab to kind=direct", async () => {
    const urls = watchRequests();
    const { result } = renderHookAs(STAFF, () => useStaffChatApi());

    const page = await result.current.conversations({ tab: "people" });

    const call = urls.find((url) => url.pathname === "/chat/conversations");
    expect(call?.searchParams.get("kind")).toBe("direct");
    expect(page.data.length).toBeGreaterThan(0);
    expect(page.data.every((conversation) => conversation.kind === "direct")).toBe(true);
  });

  it("maps the other tabs to erp-api's filters", async () => {
    const urls = watchRequests();
    const { result } = renderHookAs(STAFF, () => useStaffChatApi());

    await result.current.conversations({ tab: "orders" });
    await result.current.conversations({ tab: "groups" });
    await result.current.conversations({ tab: "unanswered", archived: true, q: "ring" });
    await result.current.conversations({ tab: "need_you" });

    const calls = urls.filter((url) => url.pathname === "/chat/conversations").map((url) => url.searchParams);
    expect(calls[0]?.get("kind")).toBe("order");
    expect(calls[1]?.get("kind")).toBe("group");
    expect(calls[2]?.get("unanswered")).toBe("true");
    expect(calls[2]?.get("archived")).toBe("true");
    expect(calls[2]?.get("q")).toBe("ring");
    expect(calls[3]?.get("need_you")).toBe("true");
    expect(calls[3]?.has("kind")).toBe(false);
  });

  it("can't attach without file.write", async () => {
    const clerk = renderHookAs(CLERK, () => useStaffChatApi());
    await waitFor(() => expect(clerk.result.current.meId).toBe(CLERK.id));
    expect(clerk.result.current.canAttach).toBe(false);
    expect(clerk.result.current.can).toMatchObject({ inbox: false, moderate: false, orderLinks: true });
    expect(clerk.result.current.searchOrders).toBeTypeOf("function");

    const owner = renderHookAs(STAFF, () => useStaffChatApi());
    await waitFor(() => expect(owner.result.current.meId).toBe(STAFF.id));
    expect(owner.result.current.canAttach).toBe(true);
    expect(owner.result.current.can).toMatchObject({ inbox: true, moderate: true, groups: true, follow: true, orderLinks: true });
    expect(owner.result.current.workspaceName).not.toBe("");
  });

  it("uploads a PDF as a document and a photo as an image", async () => {
    const { result } = renderHookAs(STAFF, () => useStaffChatApi());

    expect(result.current.uploadTargetFor(new File(["x"], "spec.pdf", { type: "application/pdf" }))).toEqual({ area: "staff", kind: "document" });
    expect(result.current.uploadTargetFor(new File(["x"], "ring.png", { type: "image/png" }))).toEqual({ area: "staff", kind: "image" });
    expect(result.current.uploadTargetFor(new File(["x"], "notes.zip", { type: "application/zip" }))).toEqual({ area: "staff", kind: "other" });
    expect(result.current.acceptedFileTypes).toBeNull();
  });

  it("reads the totals from GET /chat/unread", async () => {
    const urls = watchRequests();
    const { result } = renderHookAs(STAFF, () => useStaffChatApi());

    const totals = await result.current.totals();

    expect(urls.some((url) => url.pathname === "/chat/unread")).toBe(true);
    expect(totals).toEqual(fakeState().chat.totals({ userId: STAFF.id, kind: "staff", permissions: STAFF.permissions }));
    expect(totals.messages).toBe(2);
  });

  it("throws erp-api's problem when a call is refused", async () => {
    const { result } = renderHookAs(STAFF, () => useStaffChatApi());

    await expect(result.current.conversation("00000000-0000-4000-8000-000000000000")).rejects.toMatchObject({ status: 404 });
  });

  it("points at the chat page of the staff area", () => {
    const { result } = renderHookAs(STAFF, () => useStaffChatApi());

    expect(result.current.pageHref()).toBe("/chat");
    expect(result.current.pageHref("abc")).toBe("/chat/abc");
  });
});
