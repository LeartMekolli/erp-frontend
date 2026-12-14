import { renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useStaffChatApi } from "@/lib/chat-api/staff";
import { ChatProvider, useChat } from "@/lib/chat/provider";
import { resetArrivalNotes, useArrivalNote } from "@/lib/navigation/arrival-note";

import { CLERK, FAKE_API_URL, STAFF } from "../../../../test/fake-erp-api/seed";
import { fakeState } from "../../../../test/fake-erp-api/state";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";

import { Bell } from "./bell";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: push }), usePathname: () => "/orders" }));

beforeEach(() => push.mockReset());
afterEach(() => resetArrivalNotes());

/** Orders open their page; everything else has nowhere to go. */
const hrefFor = ({ subject }: { subject: { type: string; id: string } }) => (subject.type === "order" ? { href: `/orders/${subject.id}` } : null);

/** The staff chat around the bell, with the panel's state on screen. */
function ChatHarness({ children }: { children: ReactNode }) {
  return (
    <ChatProvider api={useStaffChatApi()}>
      {children}
      <PanelState />
    </ChatProvider>
  );
}

function PanelState() {
  const { panel } = useChat();
  const { open, target } = panel;
  return <p data-testid="chat-panel">{open ? `open ${target?.conversationId} ${target?.messageId}` : "closed"}</p>;
}

async function openPanel() {
  await userEvent.click(await screen.findByRole("button", { name: /^Notifications/ }));
  return screen.findByRole("dialog", { name: "Notifications" });
}

describe("Bell", () => {
  it("shows how many are unread", async () => {
    renderAs(STAFF, <Bell hrefFor={hrefFor} />);
    const bell = await screen.findByRole("button", { name: "Notifications, 3 unread" });
    expect(within(bell).getByText("3")).toBeInTheDocument();
  });

  it("caps the badge at 9+", async () => {
    server.use(http.get(`${FAKE_API_URL}/notifications/unread-count`, () => HttpResponse.json({ count: 12 })));
    renderAs(STAFF, <Bell hrefFor={hrefFor} />);
    const bell = await screen.findByRole("button", { name: "Notifications, 12 unread" });
    expect(within(bell).getByText("9+")).toBeInTheDocument();
  });

  it("shows no badge at 0", async () => {
    renderAs(CLERK, <Bell hrefFor={hrefFor} />);
    const bell = await screen.findByRole("button", { name: "Notifications" });
    expect(within(bell).queryByText(/\d/)).not.toBeInTheDocument();
  });

  it("lists entries newest first and loads more", async () => {
    renderAs(STAFF, <Bell hrefFor={hrefFor} />);
    const panel = await openPanel();
    await waitFor(() => expect(within(panel).getAllByRole("listitem")).toHaveLength(20));
    expect(within(panel).getAllByRole("listitem")[0]).toHaveTextContent("Order #1041 is 2 days late");
    expect(within(panel).getAllByRole("listitem")[0]).toHaveTextContent("Unread");
    await userEvent.click(within(panel).getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(within(panel).getAllByRole("listitem")).toHaveLength(30));
  });

  it("opening an order notification marks it read and goes to the order", async () => {
    renderAs(STAFF, <Bell hrefFor={hrefFor} />);
    const panel = await openPanel();
    await userEvent.click(await within(panel).findByRole("button", { name: /Order #1041 is 2 days late/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(expect.stringMatching(/^\/orders\/[0-9a-f-]+$/)));
    expect(fakeState().notifications.unread(STAFF.id)).toBe(2);
  });

  it("opens where hrefFor says", async () => {
    renderAs(STAFF, <Bell hrefFor={() => ({ href: "/partner-portal/x/jobs" })} />);
    const panel = await openPanel();
    await userEvent.click(await within(panel).findByRole("button", { name: /Order #1041 is 2 days late/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/partner-portal/x/jobs"));
  });

  it("leaves the destination's note before going there", async () => {
    renderAs(STAFF, <Bell hrefFor={() => ({ href: "/partners/p1", note: { partnerTab: "payouts" } })} />);
    const panel = await openPanel();
    await userEvent.click(await within(panel).findByRole("button", { name: /Order #1041 is 2 days late/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/partners/p1"));

    // The page it opens finds the note waiting.
    const arrived = vi.fn();
    renderHook(() => useArrivalNote("/partners/p1", arrived));
    expect(arrived).toHaveBeenCalledWith({ partnerTab: "payouts" });
  });

  it("opens the chat panel at the message for a chat notice", async () => {
    renderAs(
      STAFF,
      <ChatHarness>
        <Bell hrefFor={() => ({ href: "/chat/c1", chat: { conversationId: "c1", messageId: "m1" } })} />
      </ChatHarness>,
    );
    const panel = await openPanel();
    await userEvent.click(await within(panel).findByRole("button", { name: /Order #1041 is 2 days late/ }));
    expect(await screen.findByTestId("chat-panel")).toHaveTextContent("open c1 m1");
    expect(push).not.toHaveBeenCalled();
  });

  it("opens a thread reply's thread on the chat page, not the panel", async () => {
    renderAs(
      STAFF,
      <ChatHarness>
        <Bell hrefFor={() => ({ href: "/chat/c1", note: { chatThread: "m1" } })} />
      </ChatHarness>,
    );
    const panel = await openPanel();
    await userEvent.click(await within(panel).findByRole("button", { name: /Order #1041 is 2 days late/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/chat/c1"));
    expect(screen.getByTestId("chat-panel")).toHaveTextContent("closed");

    // The Chat page finds the thread waiting.
    const arrived = vi.fn();
    renderHook(() => useArrivalNote("/chat/c1", arrived));
    expect(arrived).toHaveBeenCalledWith({ chatThread: "m1" });
  });

  it("marks it read first", async () => {
    renderAs(
      STAFF,
      <ChatHarness>
        <Bell hrefFor={() => ({ href: "/chat/c1", chat: { conversationId: "c1", messageId: "m1" } })} />
      </ChatHarness>,
    );
    const panel = await openPanel();
    await userEvent.click(await within(panel).findByRole("button", { name: /Order #1041 is 2 days late/ }));
    await waitFor(() => expect(screen.getByTestId("chat-panel")).toHaveTextContent("open c1 m1"));
    expect(fakeState().notifications.unread(STAFF.id)).toBe(2);
  });

  it("a notification with nowhere to go is marked read and the panel stays", async () => {
    renderAs(STAFF, <Bell hrefFor={hrefFor} />);
    const panel = await openPanel();
    await userEvent.click(await within(panel).findByRole("button", { name: /AI use is at 80%/ }));
    await waitFor(() => expect(fakeState().notifications.unread(STAFF.id)).toBe(2));
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Notifications" })).toBeInTheDocument();
  });

  it("marks every notification read", async () => {
    renderAs(STAFF, <Bell hrefFor={hrefFor} />);
    await screen.findByRole("button", { name: "Notifications, 3 unread" });
    const panel = await openPanel();
    await within(panel).findAllByRole("listitem");
    await userEvent.click(within(panel).getByRole("button", { name: "Mark all as read" }));
    await waitFor(() => expect(within(panel).queryByText("Unread")).not.toBeInTheDocument());
    expect(fakeState().notifications.unread(STAFF.id)).toBe(0);
    expect(within(panel).queryByRole("button", { name: "Mark all as read" })).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(await screen.findByRole("button", { name: "Notifications" })).toBeInTheDocument();
  });

  it("hides Mark all as read when nothing is unread", async () => {
    renderAs(CLERK, <Bell hrefFor={hrefFor} />);
    await screen.findByRole("button", { name: "Notifications" });
    const panel = await openPanel();
    await within(panel).findByText("You're all caught up.");
    expect(within(panel).queryByRole("button", { name: "Mark all as read" })).not.toBeInTheDocument();
  });

  it("says when marking all read fails", async () => {
    server.use(
      http.post(`${FAKE_API_URL}/notifications/read-all`, () =>
        HttpResponse.json({ type: "about:blank", title: "Error", status: 503, detail: "erp-api is busy. Try again shortly." }, { status: 503 }),
      ),
    );
    renderAs(STAFF, <Bell hrefFor={hrefFor} />);
    await screen.findByRole("button", { name: "Notifications, 3 unread" });
    const panel = await openPanel();
    await userEvent.click(await within(panel).findByRole("button", { name: "Mark all as read" }));
    expect(await within(panel).findByText("erp-api is busy. Try again shortly.")).toBeInTheDocument();
    expect(fakeState().notifications.unread(STAFF.id)).toBe(3);
    expect(within(panel).getByRole("button", { name: "Mark all as read" })).toBeEnabled();
  });

  it("says when you're all caught up", async () => {
    renderAs(CLERK, <Bell hrefFor={hrefFor} />);
    expect(await screen.findByRole("button", { name: "Notifications" })).toBeInTheDocument();
    const panel = await openPanel();
    expect(await within(panel).findByText("You're all caught up.")).toBeInTheDocument();
  });
});
