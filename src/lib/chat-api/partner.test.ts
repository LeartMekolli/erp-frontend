import { waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { RING_BAND_JOB_ID, RING_OFFER_ID } from "../../../test/fake-erp-api/partner-jobs";
import { NORTHCAST_ID, PARTNER } from "../../../test/fake-erp-api/seed";
import { fakeState } from "../../../test/fake-erp-api/state";
import { server } from "../../../test/msw";
import { renderHookAs } from "../../../test/render";

import { useJobConversation, usePartnerChatApi } from "./partner";

afterEach(() => server.events.removeAllListeners());

describe("the partner chat API", () => {
  it("calls /partner-portal/partners/<id>/chat/unread", async () => {
    const urls: string[] = [];
    server.events.on("request:start", ({ request }) => {
      urls.push(new URL(request.url).pathname);
    });
    const { result } = renderHookAs(PARTNER, () => usePartnerChatApi(NORTHCAST_ID));

    const totals = await result.current.totals();

    expect(urls).toContain(`/partner-portal/partners/${NORTHCAST_ID}/chat/unread`);
    expect(totals).toEqual(fakeState().chat.totals({ userId: PARTNER.id, kind: "partner", partnerId: NORTHCAST_ID, permissions: [] }));
  });

  it("has no follow and no groups", async () => {
    const { result } = renderHookAs(PARTNER, () => usePartnerChatApi(NORTHCAST_ID));
    await waitFor(() => expect(result.current.meId).toBe(PARTNER.id));

    expect(result.current.follow).toBeUndefined();
    expect(result.current.groups).toBeUndefined();
    expect(result.current.searchOrders).toBeUndefined();
    expect(result.current.can).toEqual({ inbox: false, moderate: false, groups: false, follow: false, orderLinks: false });
    expect(result.current.workspaceName).not.toBe("");
  });

  it("accepts any file, not only photos", () => {
    const { result } = renderHookAs(PARTNER, () => usePartnerChatApi(NORTHCAST_ID));

    expect(result.current.canAttach).toBe(true);
    expect(result.current.acceptedFileTypes).toBeNull();
    const target = { area: "partner", partnerId: NORTHCAST_ID, anyType: true };
    expect(result.current.uploadTargetFor(new File(["x"], "ring.png", { type: "image/png" }))).toEqual(target);
    expect(result.current.uploadTargetFor(new File(["x"], "spec.pdf", { type: "application/pdf" }))).toEqual(target);
  });

  it("never asks for the Unanswered filter", async () => {
    const urls: URL[] = [];
    server.events.on("request:start", ({ request }) => {
      urls.push(new URL(request.url));
    });
    const { result } = renderHookAs(PARTNER, () => usePartnerChatApi(NORTHCAST_ID));

    await result.current.conversations({ tab: "unanswered" });

    const call = urls.find((url) => url.pathname.endsWith("/chat/conversations"));
    expect(call?.searchParams.has("unanswered")).toBe(false);
  });

  it("points at the partner portal's chat page", () => {
    const { result } = renderHookAs(PARTNER, () => usePartnerChatApi(NORTHCAST_ID));

    expect(result.current.pageHref()).toBe(`/partner-portal/${NORTHCAST_ID}/chat`);
    expect(result.current.pageHref("abc")).toBe(`/partner-portal/${NORTHCAST_ID}/chat/abc`);
  });

  it("serves the conversation of an accepted job and refuses an offered one", async () => {
    const accepted = renderHookAs(PARTNER, () => useJobConversation(NORTHCAST_ID, RING_BAND_JOB_ID));
    await waitFor(() => expect(accepted.result.current.isSuccess).toBe(true));
    expect(accepted.result.current.data?.kind).toBe("order_partner");

    const offered = renderHookAs(PARTNER, () => useJobConversation(NORTHCAST_ID, RING_OFFER_ID));
    await waitFor(() => expect(offered.result.current.isError).toBe(true));
    expect(offered.result.current.error).toMatchObject({ status: 404 });
  });
});
