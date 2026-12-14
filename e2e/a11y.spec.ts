import type { Locator, Page } from "@playwright/test";

import { CHAT_CONVERSATION_IDS } from "../test/fake-erp-api/chat-seed";
import { CUSTOMERS } from "../test/fake-erp-api/orders-seed";
import { LONG_NAME_JOB_ID, LONG_PRODUCT_NAME, RING_BAND_JOB_ID, RING_OFFER_ID } from "../test/fake-erp-api/partner-jobs";
import { NORTHCAST_ADMIN, NORTHCAST_ID, NORTHCAST_MEMBER, PARTNER, PARTNER_TWO_SHOPS, RESET_TOKEN, STAFF, STAFF_INVITE_TOKEN } from "../test/fake-erp-api/seed";

import { expect, expectNoAxeViolations, expectNoSideScroll, settled, signIn, test } from "./helpers";
import { chooseCourier, getPrice, openNewOrder, pickCustomer, pickProduct } from "./new-order-steps";
import { FAKE_URL } from "./urls";

const link = (path: string, token: string) => `${path}#token=${encodeURIComponent(token)}`;

/** Each page, ready to check once its heading shows. */
const PAGES = [
  { name: "sign-in", path: "/sign-in", heading: "Sign in" },
  { name: "forgot password", path: "/forgot-password", heading: "Reset your password" },
  { name: "reset password", path: link("/reset-password", RESET_TOKEN), heading: "Set a new password" },
  { name: "reset password, expired link", path: "/reset-password", heading: "Set a new password" },
  { name: "accept invitation", path: link("/accept-invitation", STAFF_INVITE_TOKEN), heading: "Join Demo" },
  { name: "accept invitation, expired link", path: "/accept-invitation", heading: "Accept your invitation" },
] as const;

for (const { name, path, heading } of PAGES) {
  test(`${name}: accessible and fits the screen`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    await expectNoAxeViolations(page);
    await expectNoSideScroll(page);
  });
}

test("staff home: accessible and fits the screen", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await expectNoAxeViolations(page);
  await expectNoSideScroll(page);
});

/** Signs in as staff and waits for the tiles and the list to load. */
async function openOrders(page: Page) {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { name: "Need you today" })).toBeVisible();
  await expect(page.getByRole("row", { name: /#1041\b/ })).toBeVisible();
}

async function expectAccessibleAndFits(page: Page) {
  await settled(page);
  await expectNoAxeViolations(page);
  await expectNoSideScroll(page);
}

test("orders: accessible and fits the screen", async ({ page }) => {
  await openOrders(page);
  await expectAccessibleAndFits(page);

  const width = page.viewportSize()!.width;
  // Phones: a three-line list, with Select to show the checkboxes.
  if (width < 768) await expect(page.getByRole("button", { name: "Select", exact: true })).toBeVisible();
  // 1024 to 1279: the sidebar is a rail of icons, each named by a tooltip.
  if (width >= 1024 && width < 1280) {
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Orders/ }).hover();
    await expect(page.getByRole("tooltip", { name: /Orders/ })).toBeVisible();
  }
});

test("new order: accessible and fits the screen", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await openNewOrder(page);
  await expectAccessibleAndFits(page);

  // Luna picked: the product fields and the Delivery panel are open.
  await pickCustomer(page, "Luna Jewels");
  await expect(page.getByText(/^Trade · /)).toBeVisible();
  await expectAccessibleAndFits(page);

  // Priced and shipping chosen: the price shown, with Place order's bar.
  await pickProduct(page, "Nameplate");
  await page.getByRole("combobox", { name: "Size" }).selectOption({ label: "Medium" });
  await getPrice(page);
  await chooseCourier(page);
  await expectAccessibleAndFits(page);
});

test("command-k: accessible and fits the screen", async ({ page }) => {
  await openOrders(page);
  await page.getByRole("button", { name: /^Search/ }).click();
  await expect(page.getByRole("dialog", { name: "Search" })).toBeVisible();
  await expectAccessibleAndFits(page);
});

test("notifications: accessible and fits the screen", async ({ page }) => {
  await openOrders(page);
  await page.getByRole("button", { name: /^Notifications/ }).click();
  const panel = page.getByRole("dialog", { name: "Notifications" });
  await expect(panel.getByRole("button", { name: /Order #1041 is 2 days late/ })).toBeVisible();
  await expectAccessibleAndFits(page);
});

test("ship dialog: accessible and fits the screen", async ({ page }) => {
  await openOrders(page);
  await page.getByRole("button", { name: "Actions for order #1044" }).click();
  // A menu from 768 px, a bottom sheet on phones.
  await page
    .getByRole("menuitem", { name: "Ship" })
    .or(page.getByRole("dialog", { name: "Order #1044" }).getByRole("button", { name: "Ship", exact: true }))
    .click();
  await expect(page.getByRole("dialog", { name: "Ship #1044" })).toBeVisible();
  // The menu fades out after the choice; check the page once it's gone.
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expectAccessibleAndFits(page);
});

/** Signs in as staff and opens an order that has pieces to work with. */
async function openOrder(page: Page) {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/orders/22222222-0000-4000-8000-000000001048");
  await expect(page.getByRole("heading", { level: 1, name: "#1048" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Progress through the steps" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Select 1/12" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Comments" })).toBeVisible();
}

test("order page: accessible and fits the screen", async ({ page }) => {
  await openOrder(page);
  await expectAccessibleAndFits(page);
});

test("order page, quality tab: accessible and fits the screen", async ({ page }) => {
  await openOrder(page);
  await page.getByRole("tab", { name: "Quality" }).click();
  await expect(page.getByRole("article", { name: "Final QC" })).toBeVisible();
  await expectAccessibleAndFits(page);
});

test("order page, history tab: accessible and fits the screen", async ({ page }) => {
  await openOrder(page);
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.getByText("Failed at Final QC: Porosity")).toBeVisible();
  await page.getByRole("button", { name: /^\d+ pieces$/ }).first().click();
  await expect(page.getByRole("list", { name: "Pieces in this move" })).toBeVisible();
  // The click scrolled the tabs under the sticky top bar, which axe counts as targets too close together.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectAccessibleAndFits(page);
});

test("move bar and dialog: accessible and fit the screen", async ({ page }) => {
  await openOrder(page);
  await page.getByRole("checkbox", { name: "Select 1/12" }).click();
  const pass = page.getByRole("button", { name: "Pass to Finish" });
  await expect(pass).toBeEnabled();
  await expectAccessibleAndFits(page);
  await pass.click();
  await expect(page.getByRole("dialog", { name: "Pass 1 piece at Print" })).toBeVisible();
  await expectAccessibleAndFits(page);
});

test("production: accessible and fits the screen", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/production");
  await page.getByRole("tablist", { name: "Production views" }).getByRole("tab", { name: "By step" }).click();
  await expect(page.getByRole("checkbox", { name: "Select #1048" })).toBeVisible();
  await expectAccessibleAndFits(page);

  // A line open, with its pieces, and the bar for a ticked one.
  await page.getByRole("button", { name: "Pieces of #1048" }).click();
  await page.getByRole("checkbox", { name: "Select 1/12" }).click();
  const pass = page.getByRole("region", { name: "Picked lines" }).getByRole("button", { name: "Pass to Finish" });
  await expect(pass).toBeEnabled();
  await expectAccessibleAndFits(page);

  await pass.click();
  await expect(page.getByRole("dialog", { name: "Pass 1 piece at Print" })).toBeVisible();
  await expectAccessibleAndFits(page);
});

test("production board: accessible and fits the screen", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/production");
  const print = page.getByRole("region", { name: "Print", exact: true });
  const menu = print.getByRole("button", { name: "Move #1041…" });
  await expect(menu).toBeEnabled();
  await expectAccessibleAndFits(page);

  // A card open, with its pieces.
  await print.getByRole("button", { name: "Pieces of #1041" }).click();
  await expect(print.getByRole("list", { name: "Pieces at this step" })).toBeVisible();
  await expectAccessibleAndFits(page);

  // Its Move to… opens. Radix hides the page behind an open menu with aria-hidden while focus stays in the menu,
  // which axe reads as hidden focusable content, so the page is checked after the choice, as the orders menu is.
  await menu.click();
  await expect(page.getByRole("menuitem", { name: "Pass to Finish" })).toBeVisible();

  // The pass waiting with Undo; undone, so nothing is sent as the page closes.
  await page.getByRole("menuitem", { name: "Pass to Finish" }).click();
  const undo = page.getByRole("region", { name: "Finish", exact: true }).getByRole("button", { name: "Undo" });
  await expect(undo).toBeAttached();
  await expectAccessibleAndFits(page);
  await undo.click();
  await expect(undo).toHaveCount(0);
});

test("customers: accessible and fits the screen", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/customers");
  // The longest seeded name, cut in its row rather than widening the table.
  await expect(page.getByRole("link", { name: "Northside Architecture Models and Protos" })).toBeVisible();
  await expectAccessibleAndFits(page);

  if (page.viewportSize()!.width < 768) {
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Filters" })).toBeVisible();
    await expectAccessibleAndFits(page);
  }
});

test("customer page: accessible and fits the screen", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  // Pinewood: pay later, an overdue invoice, and an order to list.
  await page.goto(`/customers/${CUSTOMERS.pinewood.id}`);
  await expect(page.getByRole("region", { name: "Money" }).getByText("1 invoice overdue")).toBeVisible();
  await expect(page.getByRole("region", { name: "Orders" }).getByRole("link").first()).toBeVisible();
  await expectAccessibleAndFits(page);

  await page.getByRole("region", { name: "Details" }).getByRole("button", { name: "Edit details" }).click();
  await expect(page.getByRole("dialog", { name: "Edit details" })).toBeVisible();
  await expectAccessibleAndFits(page);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Disable" }).click();
  await expect(page.getByRole("alertdialog", { name: "Disable Pinewood Instruments?" })).toBeVisible();
  await expectAccessibleAndFits(page);
});

test("new customer: accessible and fits the screen", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/customers/new");
  await expect(page.getByRole("heading", { level: 1, name: "New customer" })).toBeVisible();
  // The group picker shows once the groups have loaded.
  await expect(page.getByLabel("Customer group (optional)")).toBeVisible();
  await expectAccessibleAndFits(page);

  // The name warning, with its link to the customer already called that.
  await page.getByRole("region", { name: "Customer", exact: true }).getByLabel("Name", { exact: true }).fill("Luna Jewels");
  await expect(page.getByRole("link", { name: /^Open Luna Jewels/ })).toBeVisible();
  await expectAccessibleAndFits(page);
});

test("new customer from new order: accessible and fits the screen", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await openNewOrder(page);
  await page.getByPlaceholder("Search customers by name").fill("Atelier Nord");
  await page.getByRole("button", { name: /^New customer/ }).click();
  const panel = page.getByRole("dialog", { name: "New customer" });
  await expect(panel.getByLabel("Customer group (optional)")).toBeVisible();
  await expectAccessibleAndFits(page);
});

test("production history: accessible and fits the screen", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/production");
  await page.getByRole("tablist", { name: "Production views" }).getByRole("tab", { name: "History" }).click();
  const feed = page.getByRole("region", { name: "Moves" });
  await expect(feed.getByRole("article").first()).toBeVisible();
  await expectAccessibleAndFits(page);

  // The seed's Final QC fail opened, with its answer, photo and piece.
  const fail = feed.getByRole("article").filter({ has: page.getByText("failed: Porosity, sent back to Finish") }).first();
  await fail.getByRole("button", { name: /^Details:/ }).click();
  await expect(fail.getByRole("link", { name: "#1048 · 3/12" })).toBeVisible();
  await expectAccessibleAndFits(page);

  // Below 768 px the filters are in a sheet.
  if (page.viewportSize()!.width < 768) {
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Filters" })).toBeVisible();
    await expectAccessibleAndFits(page);
  }
});

test("piece history: accessible and fits the screen", async ({ page }) => {
  await openOrder(page);
  await page.getByRole("button", { name: "History of 1/12" }).click();
  await expect(page.getByRole("dialog", { name: "Piece 1/12" })).toBeVisible();
  await expectAccessibleAndFits(page);
});

test("cancel dialog: accessible and fits the screen", async ({ page }) => {
  await openOrder(page);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Cancel order" }).click();
  await expect(page.getByRole("dialog", { name: "Cancel #1048" })).toBeVisible();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expectAccessibleAndFits(page);
});

test("workshop chooser: accessible and fits the screen", async ({ page }) => {
  await signIn(page, PARTNER_TWO_SHOPS.email);
  await expect(page.getByRole("heading", { name: "Choose a workshop" })).toBeVisible();
  await expectNoAxeViolations(page);
  await expectNoSideScroll(page);
});

/** The fake's 60-character job with its three options (`partner-jobs.ts`). */
const LONG_JOB_TITLE = `${LONG_PRODUCT_NAME} · Silver 925 · Brushed satin with a hand-polished edge · Natural`;

/** A row of the Jobs table by what it holds. */
const jobRow = (page: Page, title: string) => page.getByRole("region", { name: "Job list" }).getByRole("row").filter({ hasText: title });

/** Signs in as Northcast's owner and waits for both offers and the jobs in progress, the 60-character one among them. */
async function openPartnerJobs(page: Page) {
  await signIn(page, PARTNER.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await page.goto(`/partner-portal/${NORTHCAST_ID}/jobs`);
  await expect(page.getByRole("heading", { level: 1, name: "Jobs" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Waiting for your answer" })).toContainText("2 offers");
  await expect(jobRow(page, LONG_JOB_TITLE)).toBeVisible();
  await expect(jobRow(page, "Ring band · Brass")).toBeVisible();
}

// Every size, 1024 px included: the long job's title is cut, never the table widened, and Ring
// band's lost count and the long job's amount must still fit.
test("partner jobs: accessible and fits the screen", async ({ page }) => {
  await openPartnerJobs(page);
  await expectAccessibleAndFits(page);

  // The offers, with their answers in the last column at every size.
  await page.getByRole("region", { name: "Job list" }).getByRole("tab", { name: "Offers 2" }).click();
  await expect(jobRow(page, "Ring · Silver 925")).toBeVisible();
  await expectAccessibleAndFits(page);

  // A bottom sheet on phones, a dialog from 640 px.
  await jobRow(page, "Ring · Silver 925").getByRole("button", { name: "Accept" }).click();
  await expect(page.getByRole("dialog", { name: "Take Ring · Silver 925?" })).toBeVisible();
  await expectAccessibleAndFits(page);
});

test("partner job: accessible and fits the screen", async ({ page }) => {
  await openPartnerJobs(page);
  await page.goto(`/partner-portal/${NORTHCAST_ID}/jobs/${LONG_NAME_JOB_ID}`);
  // The title wraps rather than widening the page.
  await expect(page.getByRole("heading", { level: 1, name: LONG_JOB_TITLE })).toBeVisible();
  await expect(page.getByText("No pieces yet.")).toBeVisible();
  await expectAccessibleAndFits(page);
});

test("partner offer: accessible and fits the screen", async ({ page }) => {
  await openPartnerJobs(page);
  await page.goto(`/partner-portal/${NORTHCAST_ID}/jobs/${RING_OFFER_ID}`);
  await expect(page.getByRole("region", { name: "What you'd do" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Accept" })).toBeVisible();
  await expectAccessibleAndFits(page);
});

/** Opens a tab of the job and checks it, from the top: a tab's click can scroll it under the sticky top bar. */
async function checkTab(page: Page, name: string | RegExp, shows: Locator) {
  await page.getByRole("tab", { name }).click();
  await expect(shows).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectAccessibleAndFits(page);
}

test("partner earnings: accessible and fits the screen", async ({ page }) => {
  await signIn(page, PARTNER.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await page.goto(`/partner-portal/${NORTHCAST_ID}/earnings`);
  const pending = page.getByRole("button", { name: /^On its way/ });
  await expect(pending).toBeVisible();
  await expect(page.getByText("Set up payouts so the workspace can pay you.")).toBeVisible();
  await expectAccessibleAndFits(page);

  // A payout opened to its jobs, one of them taken back.
  await pending.click();
  await expect(page.getByText("Taken back: €40.00")).toBeVisible();
  await expectAccessibleAndFits(page);

  await checkTab(page, "Jobs", page.getByText("Taken back, nothing owed"));
});

test("dashboard: accessible and fits the screen", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/dashboard");
  await expect(page.getByRole("region", { name: /^Revenue · / })).toBeVisible();
  await expect(page.getByRole("region", { name: /^Orders by day/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "AI briefing" }).getByText(/^Orders are steady/)).toBeVisible();
  await expectAccessibleAndFits(page);

  // The custom range's popover too.
  await page.getByRole("button", { name: "Custom…" }).click();
  // exact: "Where revenue comes from" is a region whose name also contains "from".
  await expect(page.getByLabel("From", { exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
});

for (const user of [NORTHCAST_ADMIN, NORTHCAST_MEMBER]) {
  test(`partner dashboard as ${user.partnerRole}: accessible and fits the screen`, async ({ page }) => {
    await signIn(page, user.email);
    await expect(page).toHaveURL(`/partner-portal/${NORTHCAST_ID}/dashboard`);
    await expect(page.getByRole("region", { name: /^Waiting for / }).getByRole("figure")).toBeVisible();
    await expect(page.getByRole("region", { name: "Offers waiting for you" }).getByRole("listitem").first()).toBeVisible();
    await expect(page.getByRole("img", { name: "Score 4.4 out of 5" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Setup still to finish" }).getByText(/ of \d/)).toBeVisible();
    await expectAccessibleAndFits(page);
  });
}

test("partner dashboard as owner, with the earnings hero and Submit for approval: accessible and fits the screen", async ({ page, request }) => {
  await request.post(`${FAKE_URL}/__setting-up/${NORTHCAST_ID}`);
  await request.post(`${FAKE_URL}/__payout-account/${NORTHCAST_ID}/ready`);
  await signIn(page, PARTNER.email);
  await expect(page).toHaveURL(`/partner-portal/${NORTHCAST_ID}/dashboard`);
  await expect(page.getByRole("region", { name: "Earned · last 30 days" }).getByRole("figure")).toBeVisible();
  await expect(page.getByRole("region", { name: "Earned · last 30 days" }).getByText("Owed now")).toBeVisible();
  await expect(page.getByRole("region", { name: "Setup still to finish" }).getByRole("button", { name: "Submit for approval" })).toBeVisible();
  await expectAccessibleAndFits(page);
});

test("partners: accessible and fits the screen", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/partners");
  await expect(page.getByRole("heading", { level: 1, name: "Partners" })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Northcast Foundry/ })).toBeVisible();
  await expectAccessibleAndFits(page);
});

test("partner page: accessible and fits the screen", async ({ page, request }) => {
  // Northcast's payout account is ready and its seeded payout is still on its way, so Pay shows closed, with its reason.
  await request.post(`${FAKE_URL}/__payout-account/${NORTHCAST_ID}/ready`);
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto(`/partners/${NORTHCAST_ID}`);
  await expect(page.getByRole("heading", { level: 1, name: "Northcast Foundry" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Pay €1,240.00" })).toBeVisible();
  await expect(page.getByText("A payout is on its way.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Order #1042 · line 2" })).toBeVisible();
  await expectAccessibleAndFits(page);

  await checkTab(page, "Payouts", page.getByText("The payment provider said: The partner's bank refused the transfer"));
});

test("workflows: accessible and fits the screen", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/workflows");
  await expect(page.getByRole("heading", { level: 1, name: "Workflows" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Standard production", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);

  await page.getByRole("button", { name: "New workflow" }).click();
  await expect(page.getByRole("dialog", { name: "New workflow", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
});

test("workflow page: accessible and fits the screen", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/workflows");
  await page.getByRole("link", { name: "Standard production", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Standard production" })).toBeVisible();
  const outline = page.getByRole("region", { name: "Steps", exact: true });
  await expect(outline.getByRole("button", { name: /^Finish\b/ })).toBeVisible();
  await expectAccessibleAndFits(page);

  // Add step's list, open.
  await outline.getByRole("button", { name: "Add step", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Add a step", exact: true });
  await expect(form.getByRole("option", { name: "Polishing", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // A step with a change: the Fix row and the save bar. Beside the outline from 1024 px, a sheet over it below.
  await outline.getByRole("button", { name: /^Finish\b/ }).click();
  const width = page.viewportSize()!.width;
  const panel = width >= 1024 ? page.getByRole("region", { name: "Step", exact: true }) : page.getByRole("dialog", { name: "Finish", exact: true });
  await expect(panel.getByRole("heading", { name: "Finish", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);

  if (width < 640) {
    await panel.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Move down", exact: true }).click();
  } else {
    await panel.getByRole("button", { name: "Move down", exact: true }).click();
  }
  if (width < 1024) {
    await page.getByRole("dialog").getByRole("button", { name: width < 768 ? "Back to the list" : "Close" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await expect(page.getByRole("region", { name: "Unsaved changes", exact: true })).toContainText("Fix Final QC to save");
  await expectAccessibleAndFits(page);
});

test("workflow page, a section open: accessible and fits the screen", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/workflows");
  await page.getByRole("link", { name: "Standard production", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Standard production" })).toBeVisible();
  // Beside the outline from 1024 px, a sheet over it below.
  const width = page.viewportSize()!.width;
  await page.getByRole("region", { name: "Steps", exact: true }).getByRole("button", { name: /^Final QC\b/ }).click();
  const panel = width >= 1024 ? page.getByRole("region", { name: "Step", exact: true }) : page.getByRole("dialog", { name: "Final QC", exact: true });
  await expect(panel.getByRole("heading", { name: "Final QC", exact: true })).toBeVisible();

  // Checks open, with a Pick one check being edited: the rest of the panel waits.
  const checks = panel.getByRole("region", { name: "Checks", exact: true });
  await checks.getByRole("button", { name: "Edit", exact: true }).click();
  await checks.getByRole("button", { name: "Add check", exact: true }).click();
  await expect(checks.getByRole("button", { name: /^Pick one/ })).toBeVisible();
  await expectAccessibleAndFits(page);
  await checks.getByRole("button", { name: /^Pick one/ }).click();
  await expect(checks.getByLabel("Answer 2", { exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
  await checks.getByRole("button", { name: "Cancel this check", exact: true }).click();
  await checks.getByRole("button", { name: "Cancel", exact: true }).click();

  // When a piece fails open, with its defects and May go back to.
  const failing = panel.getByRole("region", { name: "When a piece fails", exact: true });
  await failing.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(failing.getByRole("button", { name: "Add defect", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
});

test("workflows list and New workflow: accessible and fit the screen, with no tabs", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/workflows");
  await expect(page.getByRole("link", { name: "Standard production", exact: true })).toBeVisible();
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expectAccessibleAndFits(page);
});

test("steps page, its panel and dialogs: accessible and fit the screen", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/steps");
  await expect(page.getByRole("heading", { level: 1, name: "Steps" })).toBeVisible();
  await expect(page.getByRole("button", { name: "More for Packing", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);

  // A step's panel, from the right (full screen below 768px), with a section open.
  const width = page.viewportSize()!.width;
  await page.getByRole("button", { name: "Final QC", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Final QC", exact: true });
  await expect(panel.getByRole("heading", { name: "Final QC", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
  await panel.getByRole("region", { name: "Checks", exact: true }).getByRole("button", { name: "Edit", exact: true }).click();
  await expect(panel.getByRole("region", { name: "Checks", exact: true }).getByRole("button", { name: "Add check", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);

  // Closing with a section open asks first.
  await panel.getByRole("button", { name: width < 768 ? "Back to the list" : "Close" }).click();
  await expect(page.getByRole("dialog", { name: "Discard changes to Final QC?", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // New step.
  await page.getByRole("main").getByRole("button", { name: "New step" }).click();
  await expect(page.getByRole("dialog", { name: "New step", exact: true }).getByRole("button", { name: "Create step", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
  await page.getByRole("dialog", { name: "New step", exact: true }).getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // A step that is refused with where it is used.
  await page.getByRole("button", { name: "More for Packing", exact: true }).click();
  await page.getByRole("menuitem", { name: "Turn off", exact: true }).click();
  const turnOff = page.getByRole("alertdialog", { name: "Turn off Packing?", exact: true });
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expectAccessibleAndFits(page);
  await turnOff.getByRole("button", { name: "Turn off", exact: true }).click();
  await expect(page.getByRole("alertdialog", { name: "Packing is still used", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
});

test("defects page, its panel and dialogs: accessible and fit the screen", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/defects");
  await expect(page.getByRole("heading", { level: 1, name: "Defects" })).toBeVisible();
  await expect(page.getByRole("button", { name: "More for Scratch", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);

  // A defect's panel, then New defect.
  const width = page.viewportSize()!.width;
  await page.getByRole("button", { name: "Scratch", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Scratch", exact: true });
  await expect(panel.getByRole("heading", { name: "Scratch", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
  await panel.getByRole("button", { name: width < 768 ? "Back to the list" : "Close" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("main").getByRole("button", { name: "New defect" }).click();
  const fresh = page.getByRole("dialog", { name: "New defect", exact: true });
  await expect(fresh.getByRole("button", { name: "Create defect", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
  // An empty name is said on the field.
  await fresh.getByRole("button", { name: "Create defect", exact: true }).click();
  await expect(fresh.getByText("Enter a name.")).toBeVisible();
  await expectAccessibleAndFits(page);
  await fresh.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Turn off.
  await page.getByRole("button", { name: "More for Scratch", exact: true }).click();
  await page.getByRole("menuitem", { name: "Turn off", exact: true }).click();
  await expect(page.getByRole("alertdialog", { name: "Turn off Scratch?", exact: true })).toBeVisible();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expectAccessibleAndFits(page);
});

test("materials page, its panel and dialogs: accessible and fit the screen", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/catalog/materials");
  await expect(page.getByRole("heading", { level: 1, name: "Materials" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Silver 925", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);

  // A material's panel with a price set by hand, from the right (full screen below 768px).
  const width = page.viewportSize()!.width;
  await page.getByRole("button", { name: "Silver 925", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Silver 925", exact: true });
  await expect(panel.getByRole("heading", { name: "Silver 925", exact: true })).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Set by hand", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);

  // Changing the price by hand, then asking before it is removed.
  await panel.getByRole("button", { name: "Change price", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Set a price for Silver 925 by hand", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
  await page.getByRole("dialog", { name: "Set a price for Silver 925 by hand", exact: true }).getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Set a price for Silver 925 by hand", exact: true })).toHaveCount(0);
  await panel.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Remove the hand-set price?", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
  await page.getByRole("dialog", { name: "Remove the hand-set price?", exact: true }).getByRole("button", { name: "Keep it", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Remove the hand-set price?", exact: true })).toHaveCount(0);
  await panel.getByRole("button", { name: width < 768 ? "Back to the list" : "Close" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // New material.
  await page.getByRole("main").getByRole("button", { name: "New material", exact: true }).click();
  const fresh = page.getByRole("dialog", { name: "New material", exact: true });
  await expect(fresh.getByRole("button", { name: "Create material", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
  // An empty name is said on the field.
  await fresh.getByRole("button", { name: "Create material", exact: true }).click();
  await expect(fresh.getByText("Enter a name.")).toBeVisible();
  await expectAccessibleAndFits(page);
});

test("units page and its dialog: accessible and fit the screen", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/catalog/units");
  await expect(page.getByRole("heading", { level: 1, name: "Units" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Weight", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);

  // New unit, with an empty name said on the field.
  await page.getByRole("main").getByRole("button", { name: "New unit", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New unit", exact: true });
  await expect(dialog.getByRole("button", { name: "Create", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
  await dialog.getByLabel("Factor", { exact: true }).fill("0.06479891");
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(dialog.getByText("Enter a name.")).toBeVisible();
  await expectAccessibleAndFits(page);
});

test("options page, a value's panel and its dialogs: accessible and fit the screen", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/catalog/options");
  await expect(page.getByRole("heading", { level: 1, name: "Options" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Polished", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);

  // New option group. Its button stays off until there is a name, so there is no empty-name message to check.
  await page.getByRole("main").getByRole("button", { name: "New option group", exact: true }).click();
  const group = page.getByRole("dialog", { name: "New option group", exact: true });
  await expect(group.getByRole("button", { name: "Create group", exact: true })).toBeDisabled();
  await expectAccessibleAndFits(page);
  await group.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Add value to a group.
  await page.getByRole("button", { name: "Add value to Finish", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Add a value to Finish", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
  await page.getByRole("dialog", { name: "Add a value to Finish", exact: true }).getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // A value's panel with its rules and the Add rule form, then the Retire question and the answer that it is still used.
  const width = page.viewportSize()!.width;
  await page.getByRole("button", { name: "Polished", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Polished", exact: true });
  await expect(panel.getByRole("heading", { name: "Polished", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
  await panel.getByRole("button", { name: "Add rule", exact: true }).click();
  await expect(panel.getByRole("form", { name: "Add a rule for Polished", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
  await panel.getByRole("form", { name: "Add a rule for Polished", exact: true }).getByRole("button", { name: "Cancel", exact: true }).click();
  await panel.getByRole("button", { name: "Retire", exact: true }).click();
  const asking = page.getByRole("dialog", { name: "Retire Polished?", exact: true });
  await expect(asking).toBeVisible();
  await expectAccessibleAndFits(page);
  await asking.getByRole("button", { name: "Retire", exact: true }).click();
  const refused = page.getByRole("dialog", { name: "Polished is still used, so it can't be retired:", exact: true });
  await expect(refused.getByText("Products: Cast ring", { exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
  await refused.getByRole("button", { name: "Got it", exact: true }).click();
  await panel.getByRole("button", { name: width < 768 ? "Back to the list" : "Close" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("categories page, its panel and the workflow dialog: accessible and fit the screen", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/catalog/categories");
  await expect(page.getByRole("heading", { level: 1, name: "Categories" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Printed parts", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);

  // A category's panel, then the Change workflow dialog.
  const width = page.viewportSize()!.width;
  await page.getByRole("button", { name: "Printed parts", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Printed parts", exact: true });
  await expect(panel.getByRole("heading", { name: "Printed parts", exact: true })).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Workflow", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
  await panel.getByRole("button", { name: "Change workflow", exact: true }).click();
  const change = page.getByRole("dialog", { name: "Change workflow", exact: true });
  await expect(change.getByLabel("New workflow", { exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
  await change.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Change workflow", exact: true })).toHaveCount(0);
  await panel.getByRole("button", { name: width < 768 ? "Back to the list" : "Close" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // New category, with an empty name said on the field.
  await page.getByRole("main").getByRole("button", { name: "New category", exact: true }).click();
  const fresh = page.getByRole("dialog", { name: "New category", exact: true });
  await expect(fresh.getByRole("button", { name: "Create category", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);
  await fresh.getByRole("button", { name: "Create category", exact: true }).click();
  await expect(fresh.getByText("Enter a name.")).toBeVisible();
  await expectAccessibleAndFits(page);
});

test("products page and the New product dialog: accessible and fit the screen", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/catalog");
  await expect(page.getByRole("heading", { level: 1, name: "Products" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Nameplate", exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);

  // New product, with nothing set: Create stays off.
  await page.getByRole("main").getByRole("button", { name: "New product", exact: true }).click();
  const fresh = page.getByRole("dialog", { name: "New product", exact: true });
  await expect(fresh.getByRole("button", { name: "Create", exact: true })).toBeDisabled();
  await expectAccessibleAndFits(page);
});

test("a product page: accessible and fits the screen, at rest and while a section is edited", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/catalog");
  await page.getByRole("link", { name: "Nameplate", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Nameplate", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Workflow", exact: true }).getByText("Standard production (from the category)")).toBeVisible();
  // Try it has an answer, not the busy state, before axe looks.
  await expect(page.getByRole("complementary", { name: "Try it", exact: true }).getByText("This works", { exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);

  // A refused answer with its reasons: Cast ring, once its model is measured, with Gold 18k and Raw. Nameplate has no pair to refuse.
  await page.goto("/catalog");
  await page.getByRole("link", { name: "Cast ring", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Cast ring", exact: true })).toBeVisible();
  const tryIt = page.getByRole("complementary", { name: "Try it", exact: true });
  await tryIt.getByLabel("Upload a model", { exact: true }).setInputFiles("e2e/fixtures/ring.stl");
  // A real upload in the fake API: it measures the file after about a second.
  await expect(tryIt.getByText("This works", { exact: true })).toBeVisible({ timeout: 15_000 });
  await tryIt.getByRole("combobox", { name: "Metal", exact: true }).selectOption({ label: "Gold 18k" });
  await tryIt.getByRole("combobox", { name: "Finish", exact: true }).selectOption({ label: "Raw" });
  await expect(tryIt.getByText("Gold 18k: only with Polished", { exact: true })).toBeVisible();
  await expectAccessibleAndFits(page);

  // Back to Nameplate for the options form.
  await page.goto("/catalog");
  await page.getByRole("link", { name: "Nameplate", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Nameplate", exact: true })).toBeVisible();

  // Options in its form: the groups, values and defaults as fields.
  await page.getByRole("button", { name: "Edit options", exact: true }).click();
  await expect(page.getByRole("region", { name: "Options", exact: true }).getByRole("button", { name: "Save", exact: true })).toBeVisible();
  // Edit scrolled the form into view and the Products link part-way under the sticky top bar, which axe counts as a target too small.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectAccessibleAndFits(page);
});

test("the chat page and panel pass axe", async ({ page }) => {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();

  // The page: the list with its tiles, then one conversation open.
  await page.goto("/chat");
  await expect(page.getByRole("heading", { level: 1, name: "Chat" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Conversations" }).getByRole("link").first()).toBeVisible();
  await expectAccessibleAndFits(page);

  await page.goto(`/chat/${CHAT_CONVERSATION_IDS.northcast}`);
  await expect(page.getByRole("region", { name: "Messages", exact: true }).getByText("The casting tree is done. Polishing starts tomorrow morning.")).toBeVisible();
  await expectAccessibleAndFits(page);

  // The panel over another page: its list, then a conversation in it.
  await page.goto("/orders");
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.getByRole("button", { name: /^Chat(,|$)/ }).click();
  const panel = page.getByRole("dialog", { name: "Chat", exact: true });
  await expect(panel.getByRole("link", { name: /^Northcast Foundry/ })).toBeVisible();
  await expectAccessibleAndFits(page);
  await panel.getByRole("link", { name: /^Northcast Foundry/ }).click();
  await expect(panel.getByText("The casting tree is done. Polishing starts tomorrow morning.")).toBeVisible();
  await expectAccessibleAndFits(page);
});

test("the partner chat page and panel pass axe", async ({ page }) => {
  await signIn(page, PARTNER.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();

  await page.goto(`/partner-portal/${NORTHCAST_ID}/chat/${CHAT_CONVERSATION_IDS.northcast}`);
  await expect(page.getByRole("region", { name: "Messages", exact: true }).getByText("The casting tree is done. Polishing starts tomorrow morning.")).toBeVisible();
  await expectAccessibleAndFits(page);

  await page.goto(`/partner-portal/${NORTHCAST_ID}/jobs/${RING_BAND_JOB_ID}`);
  await page.getByRole("button", { name: /^Message / }).click();
  const panel = page.getByRole("dialog", { name: "Chat", exact: true });
  await expect(panel.getByText("The casting tree is done. Polishing starts tomorrow morning.")).toBeVisible();
  await expectAccessibleAndFits(page);
});

test("partner job tabs: accessible and fits the screen", async ({ page }) => {
  await openPartnerJobs(page);
  await page.goto(`/partner-portal/${NORTHCAST_ID}/jobs/${RING_BAND_JOB_ID}`);
  await expect(page.getByRole("heading", { level: 1, name: "Ring band · Brass" })).toBeVisible();
  // The side column (Pay, Comments) sits beside the work from 1280px and below it under that.
  await expect(page.getByRole("region", { name: "Comments" }).getByText("Matte polish on these, please.")).toBeVisible();

  // Pieces with one picked, then the move dialog: a bottom sheet on phones.
  await page.getByRole("checkbox", { name: "Select 4/12" }).click();
  const pass = page.getByRole("region", { name: "Selected pieces" }).getByRole("button", { name: "Pass", exact: true });
  await expect(pass).toBeEnabled();
  await expectAccessibleAndFits(page);
  await pass.click();
  await expect(page.getByRole("dialog", { name: "Pass 1 piece at Finish" })).toBeVisible();
  await expectAccessibleAndFits(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // A piece's story, from the right or up from the bottom.
  await page.getByRole("button", { name: "History of 3/12" }).click();
  await expect(page.getByRole("dialog", { name: "Piece 3/12" })).toBeVisible();
  await expectAccessibleAndFits(page);
  await page.getByRole("dialog", { name: "Piece 3/12" }).getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await checkTab(page, /^Quality/, page.getByRole("article", { name: "Finish" }));
  await checkTab(page, "History", page.getByText("Came to you"));
});
