import type { Locator, Page } from "@playwright/test";

import { STAFF } from "../test/fake-erp-api/seed";

import { expect, expectNoSideScroll, settled, signIn, test } from "./helpers";

// Each size is set below; Safari at phone size would repeat the 375 run.
test.skip(({ browserName }) => browserName === "webkit", "sizes are set per block");

/** The address is only the page, never a `?` or a `#`. */
const MATERIALS_ADDRESS = /\/catalog\/materials$/;
const UNITS_ADDRESS = /\/catalog\/units$/;

const width = (page: Page) => page.viewportSize()!.width;

async function signedIn(page: Page) {
  await signIn(page, STAFF.email);
  // Wait for the shell: the menu button on a phone, the sidebar from 768px.
  await expect(page.getByRole("button", { name: "Open menu" }).or(page.getByRole("navigation", { name: "Main" })).first()).toBeVisible();
}

async function openMaterials(page: Page) {
  await page.goto("/catalog/materials");
  await expect(page.getByRole("heading", { level: 1, name: "Materials" })).toBeVisible();
  await expect(page).toHaveURL(MATERIALS_ADDRESS);
  await expect(materialRow(page, "Silver 925")).toBeVisible();
}

/** The panel from the right: a dialog named after the material, full screen on a phone. */
const panelOf = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });

/** Shuts the panel with its own button: the arrow back to the list on a phone, Close from 768 px. */
async function closePanel(page: Page, name: string) {
  await panelOf(page, name).getByRole("button", { name: width(page) < 768 ? "Back to the list" : "Close" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** A material's row in the list, found by the name button in it. */
const materialRow = (page: Page, name: string) => page.getByRole("row").filter({ has: page.getByRole("button", { name, exact: true }) });

/** A panel section by its heading: "Today's price" or "Set by hand". */
const sectionOf = (panel: Locator, heading: string) =>
  panel.locator("section").filter({ has: panel.page().getByRole("heading", { name: heading, exact: true }) });

for (const size of [375, 768, 1280] as const) {
  test.describe(`at ${size} px`, () => {
    test.use({ viewport: { width: size, height: 900 } });

    test("Catalog opens on Materials, and Silver 925 says its price was set by hand", async ({ page }) => {
      await signedIn(page);
      await page.goto("/catalog");
      await expect(page.getByRole("heading", { level: 1, name: "Materials" })).toBeVisible();
      await expect(page).toHaveURL(MATERIALS_ADDRESS);
      await expect(materialRow(page, "Silver 925")).toContainText("Set by hand");

      await page.getByRole("button", { name: "Silver 925", exact: true }).click();
      const panel = panelOf(page, "Silver 925");
      await expect(panel.getByRole("heading", { level: 2, name: "Silver 925", exact: true })).toBeVisible();
      if (size === 375) {
        // A phone: the panel is the whole screen.
        await settled(page);
        const box = await panel.boundingBox();
        expect(box?.x).toBe(0);
        expect(box?.width).toBe(375);
      }

      // Where today's price comes from, and who set it by hand and why.
      await expect(sectionOf(panel, "Today's price").getByText("Set by hand", { exact: true })).toBeVisible();
      await expect(sectionOf(panel, "Set by hand").getByText(/^0\.95 EUR \/ g · Ana Kola · .+ · Supplier quote$/)).toBeVisible();
      await expect(page).toHaveURL(MATERIALS_ADDRESS);
      await settled(page);
      await expectNoSideScroll(page);

      await closePanel(page, "Silver 925");
      await expect(page).toHaveURL(MATERIALS_ADDRESS);
    });

    test("creates a fixed-price material, which opens in the panel and shows on the list", async ({ page }) => {
      await signedIn(page);
      await openMaterials(page);

      await page.getByRole("main").getByRole("button", { name: "New material", exact: true }).click();
      const fresh = panelOf(page, "New material");
      await expect(fresh.getByRole("button", { name: "Create material", exact: true })).toBeVisible();
      await fresh.getByLabel("Name", { exact: true }).fill("Tin 99");
      await fresh.getByLabel("Density", { exact: true }).fill("7.3");
      await fresh.getByRole("button", { name: "Fixed price", exact: true }).click();
      await fresh.getByLabel("Price", { exact: true }).fill("0.4");
      await fresh.getByRole("button", { name: "Create material", exact: true }).click();

      // The new material opens in the panel, named after itself.
      const panel = panelOf(page, "Tin 99");
      await expect(panel.getByRole("heading", { level: 2, name: "Tin 99", exact: true })).toBeVisible();
      await expect(sectionOf(panel, "Today's price").getByText("0.4 EUR / g", { exact: true })).toBeVisible();
      await expect(sectionOf(panel, "Today's price").getByText("Fixed price", { exact: true })).toBeVisible();
      await expect(page).toHaveURL(MATERIALS_ADDRESS);
      await settled(page);
      await expectNoSideScroll(page);

      // And it is on the list.
      await closePanel(page, "Tin 99");
      await expect(materialRow(page, "Tin 99")).toContainText("0.4 EUR / g");
      await expect(materialRow(page, "Tin 99")).toContainText("Fixed price");
      await expect(page).toHaveURL(MATERIALS_ADDRESS);
    });

    test("sets a price by hand, then removes it", async ({ page }) => {
      await signedIn(page);
      await openMaterials(page);

      await page.getByRole("button", { name: "Gold 18k", exact: true }).click();
      const panel = panelOf(page, "Gold 18k");
      const byHand = sectionOf(panel, "Set by hand");
      await expect(byHand.getByText("A price set by hand replaces the one above until you remove it.")).toBeVisible();
      await byHand.getByRole("button", { name: "Set price by hand", exact: true }).click();

      const dialog = page.getByRole("dialog", { name: "Set a price for Gold 18k by hand", exact: true });
      await dialog.getByLabel("Price", { exact: true }).fill("65");
      await dialog.getByLabel("Reason (optional)", { exact: true }).fill("Quarterly quote");
      await settled(page);
      await expectNoSideScroll(page);
      await dialog.getByRole("button", { name: "Set price", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "Set a price for Gold 18k by hand", exact: true })).toHaveCount(0);

      // The hand-set price replaces the one from the metal, and the button now changes it.
      await expect(byHand.getByText(new RegExp(`^65 EUR / g · ${STAFF.name} · .+ · Quarterly quote$`))).toBeVisible();
      await expect(byHand.getByRole("button", { name: "Change price", exact: true })).toBeVisible();
      await expect(sectionOf(panel, "Today's price").getByText("65 EUR / g", { exact: true })).toBeVisible();
      await expect(sectionOf(panel, "Today's price").getByText("Set by hand", { exact: true })).toBeVisible();
      await expect(page).toHaveURL(MATERIALS_ADDRESS);

      // Remove asks first; Remove in the dialog sends it.
      await byHand.getByRole("button", { name: "Remove", exact: true }).click();
      const confirm = page.getByRole("dialog", { name: "Remove the hand-set price?", exact: true });
      await expect(confirm).toBeVisible();
      await settled(page);
      await expectNoSideScroll(page);
      await confirm.getByRole("button", { name: "Remove", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "Remove the hand-set price?", exact: true })).toHaveCount(0);

      await expect(byHand.getByText("A price set by hand replaces the one above until you remove it.")).toBeVisible();
      await expect(byHand.getByRole("button", { name: "Set price by hand", exact: true })).toBeVisible();
      await expect(sectionOf(panel, "Today's price").getByText("Set by hand", { exact: true })).toHaveCount(0);
      await expect(page).toHaveURL(MATERIALS_ADDRESS);
    });

    test("creates a unit, which shows under the Weight panel", async ({ page }) => {
      await signedIn(page);
      await openMaterials(page);
      await page.getByRole("navigation", { name: "Catalog" }).getByRole("link", { name: "Units", exact: true }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Units" })).toBeVisible();
      await expect(page).toHaveURL(UNITS_ADDRESS);
      const weight = page.getByRole("region", { name: "Weight", exact: true });
      await expect(weight.getByText("Kilogram = 1000 g", { exact: true })).toBeVisible();

      await page.getByRole("main").getByRole("button", { name: "New unit", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "New unit", exact: true });
      await dialog.getByLabel("Name", { exact: true }).fill("Grain");
      await dialog.getByLabel("What it measures", { exact: true }).selectOption({ label: "Weight" });
      await dialog.getByLabel("Factor", { exact: true }).fill("0.06479891");
      // Once the factor is valid the dialog says it back in words.
      await expect(dialog.getByText("1 grain = 0.06479891 g", { exact: true })).toBeVisible();
      await settled(page);
      await expectNoSideScroll(page);
      if (size === 375) {
        // A phone: the dialog is a sheet up from the bottom, as wide as the screen.
        const box = await dialog.boundingBox();
        expect(box?.x).toBe(0);
        expect(box?.width).toBe(375);
      }
      await dialog.getByRole("button", { name: "Create", exact: true }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);

      const grain = weight.getByRole("listitem").filter({ hasText: "Grain = 0.06479891 g" });
      await expect(grain).toBeVisible();
      await expect(grain.getByText("Yours", { exact: true })).toBeVisible();
      await expect(page).toHaveURL(UNITS_ADDRESS);
      await settled(page);
      await expectNoSideScroll(page);
    });
  });
}
