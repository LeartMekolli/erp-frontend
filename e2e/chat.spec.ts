import type { Browser, Locator, Page } from "@playwright/test";

import { ANA, CHAT_CONVERSATION_IDS, CHAT_SEED_GROUP_ID } from "../test/fake-erp-api/chat-seed";
import { RING_BAND_JOB_ID } from "../test/fake-erp-api/partner-jobs";
import { NORTHCAST_ID, PARTNER, STAFF } from "../test/fake-erp-api/seed";

import { expect, signIn, test } from "./helpers";
import { APP_URL, FAKE_URL } from "./urls";

// Chat runs on a desktop and on Safari at phone size, plus one test that sets the phone size itself (375 px).

/** The partner's page of the conversation the workshop has with the workspace about its job. */
const PARTNER_ROOM = `/partner-portal/${NORTHCAST_ID}/chat/${CHAT_CONVERSATION_IDS.northcast}`;

/** The chat button in the top bar. Its name carries the unread count: "Chat, 2 unread". */
const chatButton = (page: Page) => page.getByRole("button", { name: /^Chat(,|$)/ });
/** The chat panel over the page. */
const panel = (page: Page) => page.getByRole("dialog", { name: "Chat", exact: true });

/** Signs in as staff and waits for the page, with the chat count loaded. */
async function openStaff(page: Page) {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
}

/** The number in the chat button, "Chat, 3 unread" (none says only "Chat"). */
async function unreadCount(page: Page): Promise<number> {
  const text = (await chatButton(page).evaluate((element) => element.textContent)) ?? "";
  return Number(/Chat, (\d+) unread/.exec(text)?.[1] ?? 0);
}

/** Types in the message box inside `scope` and sends it with the button. */
async function write(scope: Locator, text: string) {
  await scope.getByRole("textbox", { name: "Message", exact: true }).fill(text);
  await scope.getByRole("button", { name: "Send", exact: true }).click();
}

/** A second person in a browser of their own: separate cookies and session. */
async function signInInNewContext(browser: Browser, page: Page, email: string) {
  const context = await browser.newContext({ baseURL: APP_URL, viewport: page.viewportSize() });
  const other = await context.newPage();
  await signIn(other, email);
  return { page: other, close: () => context.close() };
}

test("a partner writes, and staff see the count and answer from the panel on another page", async ({ page, browser }) => {
  await openStaff(page);
  // The seeded conversation with Northcast has messages the owner hasn't read, so the button already counts.
  await expect(chatButton(page)).toHaveAccessibleName(/unread/);
  const before = await unreadCount(page);

  const partner = await signInInNewContext(browser, page, PARTNER.email);
  try {
    await expect(partner.page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
    await partner.page.goto(PARTNER_ROOM);
    const room = partner.page.getByRole("region", { name: "Conversation", exact: true });
    // The messages only: the room's row in the list repeats its last message.
    const said = room.getByRole("region", { name: "Messages" });
    await expect(said.getByText("The casting tree is done. Polishing starts tomorrow morning.")).toBeVisible();
    await write(room, "Polishing is done, the bands ship tomorrow.");
    await expect(said.getByText("Polishing is done, the bands ship tomorrow.")).toBeVisible();

    // Staff, still on the Orders page, are told over the socket.
    await expect(chatButton(page)).toHaveAccessibleName(`Chat, ${before + 1} unread`);

    // They open the panel, pick the conversation and answer in it.
    await chatButton(page).click();
    const chat = panel(page);
    await expect(chat).toBeVisible();
    await chat.getByRole("link", { name: /^Northcast Foundry/ }).click();
    await expect(chat.getByText("Polishing is done, the bands ship tomorrow.")).toBeVisible();
    await write(chat, "Great, thank you. Book the courier for tomorrow.");
    await expect(chat.getByText("Great, thank you. Book the courier for tomorrow.")).toBeVisible();
    await expect(page).toHaveURL("/orders");

    // The partner reads the answer without reloading.
    await expect(said.getByText("Great, thank you. Book the courier for tomorrow.")).toBeVisible();
  } finally {
    await partner.close();
  }
});

test("a thread: reply and see the root's reply count", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  // The direct conversation with Ana Ruiz has a thread under its first message, with three replies.
  await page.goto(`/chat/${CHAT_CONVERSATION_IDS.direct}`);
  const messages = page.getByRole("region", { name: "Messages", exact: true });
  await expect(messages.getByText("Do you have a minute to look at the casting schedule?")).toBeVisible();
  await messages.getByRole("button", { name: "3 replies" }).click();

  const thread = page.getByRole("region", { name: "Thread", exact: true });
  await expect(thread.getByText("Kiln 2 is booked until 14:00.")).toBeVisible();
  await write(thread, "Kiln 1 is ready now.");
  await expect(thread.getByText("Kiln 1 is ready now.")).toBeVisible();

  // Back to the conversation (on a phone it is hidden while the thread is open): the root counts the new reply.
  await thread.getByRole("button", { name: "Close thread" }).click();
  await expect(page.getByRole("region", { name: "Thread", exact: true })).toHaveCount(0);
  await expect(messages.getByRole("button", { name: "4 replies" })).toBeVisible();
});

test("a mention arrives through the bell and opens the panel at the message", async ({ page, request }) => {
  await openStaff(page);
  // Ana writes in the team room of order #1048 and names the owner; the owner also gets the notice.
  const mention = await request.post(`${FAKE_URL}/__chat/mention/${CHAT_CONVERSATION_IDS.team}`, {
    data: { from: ANA.id, to: STAFF.id, body: "can you check the matte finish today?" },
  });
  expect(mention.ok()).toBe(true);

  await page.getByRole("button", { name: /^Notifications/ }).click();
  await page
    .getByRole("dialog", { name: "Notifications" })
    .getByRole("button", { name: /You were mentioned/ })
    .click();

  const chat = panel(page);
  await expect(chat).toBeVisible();
  await expect(chat.getByRole("heading", { level: 2, name: "Team" })).toBeVisible();
  await expect(chat.getByText("can you check the matte finish today?")).toBeVisible();
  // The page underneath didn't move: the panel opens over it.
  await expect(page).toHaveURL("/orders");
});

test("a reconnect: drop the socket, see Reconnecting…, a message sent meanwhile appears after", async ({ page, request }) => {
  // The fake comes back at once after a drop, so the browser's side of the socket is held shut while the test says so.
  // The clock lets the 3-second wait before the banner, and the growing waits between tries, pass without sleeping.
  await page.clock.install();
  let blocked = false;
  await page.routeWebSocket(/socket\.io/, (socket) => {
    if (blocked) void socket.close();
    else socket.connectToServer();
  });

  await openStaff(page);
  await chatButton(page).click();
  const chat = panel(page);
  await chat.getByRole("link", { name: /^Team/ }).click();
  await expect(chat.getByText("Confirmed, I'll tell Northcast.")).toBeVisible();

  blocked = true;
  await request.post(`${FAKE_URL}/__chat/drop`);
  const banner = chat.getByRole("status").filter({ hasText: "Reconnecting…" });
  // These loops drive the page's fake clock, not real time: the moment the client starts its 3-second banner timer
  // can't be observed, so each try moves the clock on by a step and then looks briefly. Moving it on too far is
  // harmless (the banner stays up while the socket is held shut). The short look leaves the real-time budget room for
  // the seven or so tries the banner needs, so the test fails only when the app is wrong, not when the runner is slow.
  let tries = 0;
  await expect(async () => {
    if (tries++ > 0) await page.clock.fastForward(500);
    await expect(banner).toBeVisible({ timeout: 250 });
  }).toPass({ timeout: 5_000, intervals: [0] });

  // Someone writes while the connection is down: nothing reaches this page yet.
  await request.post(`${FAKE_URL}/__chat/send-as/${ANA.id}/${CHAT_CONVERSATION_IDS.team}`, {
    data: { body: "Written while you were away." },
  });
  await expect(chat.getByText("Written while you were away.")).toHaveCount(0);

  // The connection can come back: the next try succeeds and the open conversation reads what it missed. Same fake-clock
  // loop: each step passes one of the client's growing waits between tries; passing more than one is harmless. The
  // look stays at 1 s here because it waits on real work, the refetch of what was missed.
  blocked = false;
  tries = 0;
  await expect(async () => {
    if (tries++ > 0) await page.clock.fastForward(5_000);
    await expect(chat.getByText("Written while you were away.")).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 5_000, intervals: [0] });
  await expect(banner).toHaveCount(0);
});

test("a partner's conversation turns read-only after the job ends", async ({ page, request }) => {
  await signIn(page, PARTNER.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await page.goto(`/partner-portal/${NORTHCAST_ID}/jobs/${RING_BAND_JOB_ID}`);
  await page.getByRole("button", { name: /^Message / }).click();

  const chat = panel(page);
  await expect(chat.getByText("One band came out with porosity, we will recast it.")).toBeVisible();
  await expect(chat.getByRole("textbox", { name: "Message", exact: true })).toBeVisible();

  const ended = await request.post(`${FAKE_URL}/__chat/end-job/${CHAT_SEED_GROUP_ID}`);
  expect(ended.ok()).toBe(true);

  // The history stays; the box is replaced by the reason.
  await expect(chat.getByText("You can read this, but no longer write in it: the job moved on.")).toBeVisible();
  await expect(chat.getByRole("textbox", { name: "Message", exact: true })).toHaveCount(0);
  await expect(chat.getByText("One band came out with porosity, we will recast it.")).toBeVisible();
});

test("a partner never sees an order number", async ({ page }) => {
  const orderNumber = /#\d{4}/;
  await signIn(page, PARTNER.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();

  // The list: each row's text and its accessible name.
  await page.goto(`/partner-portal/${NORTHCAST_ID}/chat`);
  const rows = page.getByRole("region", { name: "Conversations" }).getByRole("link");
  await expect(rows.first()).toBeVisible();
  // A row's accessible name is its content, screen-reader-only words included, so its text is what a screen reader reads.
  expect((await rows.evaluateAll((links) => links.map((link) => link.textContent ?? ""))).filter((text) => orderNumber.test(text))).toEqual([]);
  await expect(page.locator("body")).not.toContainText(orderNumber);

  // The conversation: its header and its messages, the ones that name the order included.
  await page.goto(PARTNER_ROOM);
  const room = page.getByRole("region", { name: "Conversation", exact: true });
  // The messages only: the room's row in the list repeats its last message.
  const said = room.getByRole("region", { name: "Messages" });
  await expect(said.getByText("Please confirm the ring band run is ready today.")).toBeVisible();
  await expect(said.getByText("One band came out with porosity, we will recast it.")).toBeVisible();
  await expect(room.getByRole("heading", { level: 2 })).not.toHaveText(orderNumber);
  await expect(room).not.toContainText(orderNumber);
  await expect(page.locator("body")).not.toContainText(orderNumber);
});

test("on a phone the page stays out of reach while the panel is open", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openStaff(page);
  await chatButton(page).click();
  const chat = panel(page);
  await expect(chat).toBeVisible();
  // The panel covers the whole screen, so the page behind it is inert.
  await expect(page.locator("[data-app-shell]")).toHaveAttribute("inert", "");

  await page.keyboard.press("Tab");
  await expect(chat.locator(":focus")).toHaveCount(1);
});
