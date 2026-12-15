import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { CHAT_CONVERSATION_IDS } from "../../../test/fake-erp-api/chat-seed";
import { RING_BAND_JOB_ID, RING_OFFER_ID } from "../../../test/fake-erp-api/partner-jobs";
import { NORTHCAST_ID, PARTNER } from "../../../test/fake-erp-api/seed";
import { renderAs, testQueryClient, WithMe } from "../../../test/render";
import { usePartnerChatApi } from "@/lib/chat-api/partner";
import { chatKeys } from "@/lib/chat/keys";
import { ChatProvider, useChat } from "@/lib/chat/provider";

import { JobChatCard } from "./job-chat-card";

vi.mock("next/navigation", () => ({
  usePathname: () => `/partner-portal/${NORTHCAST_ID}/jobs/${RING_BAND_JOB_ID}`,
  useParams: () => ({ partnerId: NORTHCAST_ID }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

/** What the panel was asked to open, written out so a test can read it. */
function PanelProbe() {
  const { panel } = useChat();
  return <p data-testid="panel">{panel.open ? (panel.target?.conversationId ?? "open") : "closed"}</p>;
}

function show(groupId: string, client = testQueryClient()) {
  function Partner() {
    const api = usePartnerChatApi(NORTHCAST_ID);
    return (
      <ChatProvider api={api}>
        <JobChatCard groupId={groupId} />
        <PanelProbe />
      </ChatProvider>
    );
  }
  return renderAs(
    PARTNER,
    <WithMe>
      <Partner />
    </WithMe>,
    client,
  );
}

describe("JobChatCard", () => {
  it('shows "Message Demo" with its unread count', async () => {
    show(RING_BAND_JOB_ID);

    const card = await screen.findByRole("button", { name: /^Message Demo/ });
    // The last message of the job's conversation, and never an order number.
    expect(card).toHaveAccessibleName(/porosity/);
    expect(card.textContent).not.toMatch(/#\d{4}/);
    // Nora has read nothing in the seeded room, and her own two messages don't count: Dana's one is unread.
    expect(card).toHaveAccessibleName(/1 unread/);
    expect(card).toHaveTextContent("1");
  });

  it("opens the panel on the job's conversation", async () => {
    const user = userEvent.setup();
    show(RING_BAND_JOB_ID);

    await user.click(await screen.findByRole("button", { name: /^Message Demo/ }));

    await waitFor(() => expect(screen.getByTestId("panel")).toHaveTextContent(CHAT_CONVERSATION_IDS.northcast));
  });

  it("shows nothing for an offered-only job", async () => {
    const client = testQueryClient();
    show(RING_OFFER_ID, client);

    // erp-api answers 404 for an offer. Wait until that answer is in, so the check below isn't made while it loads.
    const key = chatKeys(`partner:${NORTHCAST_ID}`).jobConversation(RING_OFFER_ID);
    await waitFor(() => expect(client.getQueryState(key)?.status).toBe("error"));
    expect(screen.queryByRole("button", { name: /^Message/ })).not.toBeInTheDocument();
  });
});
