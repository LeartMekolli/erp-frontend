import type { Locator, Page } from "@playwright/test";

import { PRICING_READER, STAFF } from "../test/fake-erp-api/seed";

import { expect, expectNoAxeViolations, expectNoSideScroll, settled, signIn, test } from "./helpers";

// Each size is set below; Safari at phone size would repeat the 375 run.
test.skip(({ browserName }) => browserName === "webkit", "sizes are set per block");

/** The address is only the page, never a `?` or a `#`. */
const PRICING_ADDRESS = /\/pricing$/;
const STEPS_ADDRESS = /\/steps$/;
const WORKFLOW_ADDRESS = /\/workflows\/[0-9a-f-]{36}$/;

const width = (page: Page) => page.viewportSize()!.width;

async function signedIn(page: Page, email: string = STAFF.email) {
  await signIn(page, email);
  // Another user may land elsewhere: wait for the shell, the menu button on a phone or the sidebar.
  await expect(page.getByRole("button", { name: "Open menu" }).or(page.getByRole("navigation", { name: "Main" })).first()).toBeVisible();
}

async function openPricing(page: Page) {
  await page.goto("/pricing");
  await expect(page.getByRole("heading", { level: 1, name: "Pricing" })).toBeVisible();
  await expect(page).toHaveURL(PRICING_ADDRESS);
}

/** The panel from the right: a dialog named after the step, full screen on a phone. */
const panelOf = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });

/** Shuts the panel with its own button: the arrow back to the list on a phone, Close from 768 px. */
async function closePanel(page: Page, name: string) {
  await panelOf(page, name).getByRole("button", { name: width(page) < 768 ? "Back to the list" : "Close" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** A step's row on `/pricing`, found by the name button in it. */
const pricingRow = (page: Page, name: string) => page.getByRole("listitem").filter({ has: page.getByRole("button", { name, exact: true }) });

/** A step's row on `/steps`. */
const stepsRow = (page: Page, name: string) => page.getByRole("row").filter({ has: page.getByRole("button", { name, exact: true }) });

/** The Price section of a panel. */
const priceOf = (panel: Locator) => panel.getByRole("region", { name: "Price", exact: true });

/**
 * Starts pricing Packing (a step that runs but isn't priced in the fake) in Finishing, and gives it a default price of one
 * Fixed block of 8. The plan's "Finishing" step doesn't exist in the fake, so Packing stands for it.
 */
async function priceThePacking(page: Page) {
  await pricingRow(page, "Packing").getByRole("button", { name: "Start pricing Packing", exact: true }).click();
  const panel = panelOf(page, "Packing");
  await expect(panel.getByText("Not priced: it runs, but quotes never charge it.")).toBeVisible();
  await priceOf(panel).getByRole("button", { name: "Start pricing", exact: true }).click();

  const group = page.getByRole("dialog", { name: "Start pricing Packing", exact: true });
  await group.getByText("Finishing", { exact: true }).click();
  await expect(group.getByRole("radio", { name: /^Finishing/ })).toBeChecked();
  await group.getByRole("button", { name: "Start pricing", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Start pricing Packing", exact: true })).toHaveCount(0);
  await expect(priceOf(panel).getByText(/^Quotes start charging Packing once /)).toBeVisible();
  await expect(priceOf(panel).getByText("No default price: quotes through this step are refused", { exact: false })).toBeVisible();

  await priceOf(panel).getByRole("button", { name: "Add a default price", exact: true }).click();
  const editor = panel.getByRole("form", { name: "Packing: New default price" });
  await editor.getByRole("button", { name: "Fixed per piece", exact: true }).click();
  await editor.getByLabel("Fixed per piece amount", { exact: true }).fill("8");
  await editor.getByRole("button", { name: "Save price", exact: true }).click();
  await expect(priceOf(panel).getByText("Saved. New quotes use this price; quotes already given keep theirs.")).toBeVisible();
  await expect(priceOf(panel).getByText(/Fixed: .*8\.00 per piece/)).toBeVisible();
  await expect(page).toHaveURL(PRICING_ADDRESS);
  return panel;
}

for (const size of [375, 768, 1280] as const) {
  test.describe(`at ${size} px`, () => {
    test.use({ viewport: { width: size, height: 900 } });

    test("starts pricing a step with a default price, saves the defaults, and the Steps page shows the same price", async ({ page }) => {
      await signedIn(page);
      await openPricing(page);
      await expect(page.getByRole("heading", { level: 2, name: "Priced: quotes charge these" })).toBeVisible();
      await expect(page.getByRole("heading", { level: 2, name: "Not priced: they run, but quotes never charge them" })).toBeVisible();
      await expect(pricingRow(page, "Packing")).toBeVisible();

      const panel = await priceThePacking(page);
      if (size === 375) {
        // A phone: the panel is the whole screen.
        await settled(page);
        const box = await panel.boundingBox();
        expect(box?.x).toBe(0);
        expect(box?.width).toBe(375);
      }
      await settled(page);
      await expectNoSideScroll(page);

      // The panel shuts, and the row says what it has.
      await closePanel(page, "Packing");
      await expect(pricingRow(page, "Packing")).toContainText("Default only");
      await expect(pricingRow(page, "Packing")).toContainText("Finishing");
      await expect(page).toHaveURL(PRICING_ADDRESS);

      // Workspace defaults: one Save, and the saved message.
      await page.getByRole("tab", { name: "Workspace defaults", exact: true }).click();
      await page.getByLabel("Margin", { exact: true }).fill("27.5");
      await page.getByLabel("Overhead per piece", { exact: true }).fill("1.5");
      await page.getByLabel("Quotes hold for", { exact: true }).fill("48");
      await expect(page.getByText("48 hours (2 days)", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Saved. Quotes already given keep their price.")).toBeVisible();
      await expect(page.getByLabel("Margin", { exact: true })).toHaveValue("27.5");
      await expect(page).toHaveURL(PRICING_ADDRESS);
      await settled(page);
      await expectNoSideScroll(page);

      // The Steps page shows the same price in the step's panel (Price section).
      await page.goto("/steps");
      await expect(page.getByRole("heading", { level: 1, name: "Steps" })).toBeVisible();
      await stepsRow(page, "Packing").getByRole("button", { name: "Packing", exact: true }).click();
      const stepPanel = panelOf(page, "Packing");
      await expect(stepPanel.getByText("Prices save on their own.")).toBeVisible();
      await expect(priceOf(stepPanel).getByText("Finishing", { exact: true })).toBeVisible();
      await expect(priceOf(stepPanel).getByText("Default price", { exact: true })).toBeVisible();
      await expect(priceOf(stepPanel).getByText(/Fixed: .*8\.00 per piece/)).toBeVisible();
      await expect(page).toHaveURL(STEPS_ADDRESS);
    });
  });
}

test("Open in Steps opens that step's panel on /steps, with the address staying /steps", async ({ page }) => {
  await signedIn(page);
  await openPricing(page);

  await pricingRow(page, "Polishing").getByRole("button", { name: "Polishing", exact: true }).click();
  await panelOf(page, "Polishing").getByRole("link", { name: "Open in Steps", exact: true }).click();

  await expect(page.getByRole("heading", { level: 1, name: "Steps" })).toBeVisible();
  await expect(page).toHaveURL(STEPS_ADDRESS);
  const panel = panelOf(page, "Polishing");
  await expect(panel.getByRole("heading", { name: "Polishing", exact: true })).toBeVisible();
  await expect(priceOf(panel)).toBeVisible();

  // The note was one-time: a reload opens the list with no panel.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Steps" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(STEPS_ADDRESS);
});

test("someone who can only read pricing sees the prices and has nothing to change", async ({ page }) => {
  await signedIn(page, PRICING_READER.email);
  await openPricing(page);

  await expect(pricingRow(page, "Packing")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Start pricing/ })).toHaveCount(0);

  await pricingRow(page, "Finish").getByRole("button", { name: "Finish", exact: true }).click();
  const panel = panelOf(page, "Finish");
  await expect(priceOf(panel).getByText("No default price: quotes through this step are refused", { exact: false })).toBeVisible();
  for (const name of ["Change", "Stop pricing", "Add a default price", "Add a material price"]) {
    await expect(priceOf(panel).getByRole("button", { name, exact: true })).toHaveCount(0);
  }
  await expect(priceOf(panel).getByRole("button", { name: /^(Edit|Remove) / })).toHaveCount(0);
  await closePanel(page, "Finish");

  await page.getByRole("tab", { name: "Workspace defaults", exact: true }).click();
  await expect(page.getByText("Margin", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(PRICING_ADDRESS);
});

test("the pricing page with a panel and the editor open is accessible", async ({ page }) => {
  await signedIn(page);
  await openPricing(page);
  await expect(pricingRow(page, "Packing")).toBeVisible();
  await settled(page);
  await expectNoAxeViolations(page);

  // The panel open on a not-priced step, then on its group dialog's result, then the editor with a block.
  await pricingRow(page, "Packing").getByRole("button", { name: "Packing", exact: true }).click();
  const panel = panelOf(page, "Packing");
  await expect(priceOf(panel).getByRole("button", { name: "Start pricing", exact: true })).toBeVisible();
  await settled(page);
  await expectNoAxeViolations(page);

  await priceOf(panel).getByRole("button", { name: "Start pricing", exact: true }).click();
  const group = page.getByRole("dialog", { name: "Start pricing Packing", exact: true });
  await group.getByText("Making", { exact: true }).click();
  await group.getByRole("button", { name: "Start pricing", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Start pricing Packing", exact: true })).toHaveCount(0);
  await priceOf(panel).getByRole("button", { name: "Add a default price", exact: true }).click();
  const editor = panel.getByRole("form", { name: "Packing: New default price" });
  await editor.getByRole("button", { name: "Fixed per piece", exact: true }).click();
  await expect(editor.getByLabel("Fixed per piece amount", { exact: true })).toBeVisible();
  await settled(page);
  await expectNoAxeViolations(page);

  // A refusal shown: an empty amount is marked on its field.
  await editor.getByRole("button", { name: "Save price", exact: true }).click();
  await expect(editor.getByLabel("Fixed per piece amount", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await settled(page);
  await expectNoAxeViolations(page);
  await expect(page).toHaveURL(PRICING_ADDRESS);
});

test.describe("the Runs rule of a workflow step", () => {
  // From 1024 px the step's panel sits beside the outline, so the step is read without a sheet.
  test.use({ viewport: { width: 1280, height: 900 } });

  test("is set to Only when an option value is picked, saved as a version and read back after a reload", async ({ page }) => {
    await signedIn(page);
    await page.goto("/workflows");
    await page.getByRole("link", { name: "Standard production", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Standard production" })).toBeVisible();
    await expect(page).toHaveURL(WORKFLOW_ADDRESS);

    const outline = page.getByRole("region", { name: "Steps", exact: true });
    const openPacking = async () => {
      await outline.getByRole("button", { name: /^Packing\b/ }).click();
      const panel = page.getByRole("region", { name: "Step", exact: true });
      await expect(panel.getByRole("heading", { name: "Packing", exact: true })).toBeVisible();
      return panel;
    };

    let panel = await openPacking();
    const rule = () => panel.getByRole("radiogroup", { name: "When it runs" });
    await expect(rule().getByRole("radio", { name: "Always", exact: true })).toBeChecked();
    await rule().getByRole("radio", { name: "Only when", exact: true }).click();
    await panel.getByRole("checkbox", { name: "Silver 925", exact: true }).check();
    await expect(outline.getByRole("button", { name: /^Packing\b/ })).toContainText("Only when Silver 925 is picked");

    const saveBar = page.getByRole("region", { name: "Unsaved changes", exact: true });
    await expect(saveBar).toContainText("1 unsaved change");
    await saveBar.getByRole("button", { name: "Save as version 2" }).click();
    await expect(page.getByText(/^Saved as version 2/)).toBeVisible();
    await expect(saveBar).toHaveCount(0);

    // A reload opens the saved version, and the rule is still there.
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Standard production" })).toBeVisible();
    panel = await openPacking();
    await expect(rule().getByRole("radio", { name: "Only when", exact: true })).toBeChecked();
    await expect(panel.getByRole("checkbox", { name: "Silver 925", exact: true })).toBeChecked();
    await expect(page).toHaveURL(WORKFLOW_ADDRESS);
  });
});
