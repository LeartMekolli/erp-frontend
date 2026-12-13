import type { Locator, Page } from "@playwright/test";

import { MEMBER_ROLE_ID, STAFF } from "../test/fake-erp-api/seed";

import { expect, expectNoAxeViolations, expectNoSideScroll, settled, signIn, test } from "./helpers";

// Each size is set below; Safari at phone size would repeat the 375 run.
test.skip(({ browserName }) => browserName === "webkit", "sizes are set per block");

async function openRoles(page: Page) {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await page.getByRole("tab", { name: "Roles" }).click();
  await expect(page.getByRole("tab", { name: "Roles" })).toHaveAttribute("aria-selected", "true");
  await expect(roleRow(page, "Member")).toBeVisible();
  await expect(page).toHaveURL(/\/settings$/);
}

/** A role's name in the list, which opens its panel. */
const roleRow = (page: Page, name: string) => page.getByRole("table").getByRole("button", { name, exact: true });

/** The side panel, named after what it shows ("New role", or the role's name). */
const panelFor = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });

/** The "New role" button in the title row; on a phone it's a plus with the same name. */
const newRoleButton = (page: Page) => page.getByRole("main").getByRole("button", { name: "New role" });

async function closePanel(page: Page, width: number) {
  await page.getByRole("button", { name: width < 768 ? "Back to the list" : "Close" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** On a phone the areas fold, so an area has to be open before its permissions are there; from 768px they all are. */
async function showArea(panel: Locator, width: number, area: string) {
  if (width >= 768) return;
  const fold = panel.getByRole("button", { name: new RegExp(`^${area}`) });
  if ((await fold.getAttribute("aria-expanded")) !== "true") await fold.click();
  await expect(fold).toHaveAttribute("aria-expanded", "true");
}

const permission = (panel: Locator, name: string) => panel.getByRole("checkbox", { name, exact: true });

for (const width of [375, 768, 1280] as const) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("makes a role from Member, ticks and unticks, saves, renames and deletes it", async ({ page }) => {
      await openRoles(page);

      // Make a copy on a built-in role opens New role with Member's ticks.
      await roleRow(page, "Member").click();
      await expect(panelFor(page, "Member")).toBeVisible();
      await page.getByRole("button", { name: "Make a copy" }).click();
      const fresh = panelFor(page, "New role");
      await expect(fresh.getByRole("heading", { name: "New role" })).toBeVisible();
      await expect(fresh.getByLabel("Start from")).toHaveValue(MEMBER_ROLE_ID);
      await expect(fresh.getByText("15 of 42 permissions")).toBeVisible();
      await fresh.getByLabel("Name", { exact: true }).fill("QC inspector");
      await fresh.getByRole("button", { name: "Create role" }).click();

      // The same panel is now the new role.
      const made = panelFor(page, "QC inspector");
      await expect(made.getByRole("heading", { name: "QC inspector" })).toBeVisible();
      await expect(made.getByText("15 of 42 permissions")).toBeVisible();
      await expect(page).toHaveURL(/\/settings$/);

      // Tick two, untick one: one more than Member has. Edit pricing needs View pricing, and says so until it has it.
      await showArea(made, width, "Pricing");
      await expect(permission(made, "View pricing")).not.toBeChecked();
      await permission(made, "Edit pricing").check();
      await expect(made.getByText("Needs View pricing")).toBeVisible();
      await permission(made, "View pricing").check();
      await expect(made.getByText("Needs View pricing")).toHaveCount(0);
      await permission(made, "Edit pricing").uncheck();
      await expect(made.getByText("16 of 42 permissions")).toBeVisible();
      await made.getByRole("button", { name: "Save role" }).click();
      await expect(made.getByRole("button", { name: "Save role" })).toBeDisabled();

      // The notice sits behind a full-screen panel on a phone, so it's read once the panel is closed.
      await closePanel(page, width);
      await expect(page.getByRole("status").filter({ hasText: "QC inspector saved. Changes apply on their next click." })).toBeVisible();
      await roleRow(page, "QC inspector").click();
      await showArea(panelFor(page, "QC inspector"), width, "Pricing");
      await expect(permission(panelFor(page, "QC inspector"), "View pricing")).toBeChecked();
      await expect(permission(panelFor(page, "QC inspector"), "Edit pricing")).not.toBeChecked();

      // Rename.
      await page.getByRole("button", { name: "More for QC inspector" }).click();
      await page.getByRole("menuitem", { name: "Rename" }).click();
      const rename = page.getByRole("dialog", { name: "Rename QC inspector", exact: true });
      await rename.getByLabel("Name", { exact: true }).fill("QC reviewer");
      await rename.getByRole("button", { name: "Rename", exact: true }).click();
      await expect(rename).toHaveCount(0);
      await expect(panelFor(page, "QC reviewer").getByRole("heading", { name: "QC reviewer" })).toBeVisible();

      // Delete asks first: Keep it leaves the role, Delete role takes it away.
      await page.getByRole("button", { name: "More for QC reviewer" }).click();
      await page.getByRole("menuitem", { name: "Delete role" }).click();
      const ask = page.getByRole("alertdialog", { name: "Delete QC reviewer?" });
      await expect(ask.getByText("Nobody has this role and no invitation uses it. This can't be undone.")).toBeVisible();
      await ask.getByRole("button", { name: "Keep it" }).click();
      await expect(ask).toHaveCount(0);
      await expect(panelFor(page, "QC reviewer")).toBeVisible();

      await page.getByRole("button", { name: "More for QC reviewer" }).click();
      await page.getByRole("menuitem", { name: "Delete role" }).click();
      await page.getByRole("alertdialog", { name: "Delete QC reviewer?" }).getByRole("button", { name: "Delete role" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByRole("status").filter({ hasText: "QC reviewer deleted." })).toBeVisible();
      await expect(roleRow(page, "QC reviewer")).toHaveCount(0);
      await expect(roleRow(page, "QC inspector")).toHaveCount(0);
      await expect(page).toHaveURL(/\/settings$/);
    });

    test("New role from the title button starts from Member's ticks", async ({ page }) => {
      await openRoles(page);
      await newRoleButton(page).click();
      const fresh = panelFor(page, "New role");
      await expect(fresh.getByText("0 of 42 permissions")).toBeVisible();
      await expect(fresh.getByText("Nobody holds it until you give it to someone.")).toBeVisible();
      await expect(fresh.getByLabel("Start from")).toHaveValue("");

      await fresh.getByLabel("Start from").selectOption({ label: "Member" });
      await expect(fresh.getByText("15 of 42 permissions")).toBeVisible();
      await showArea(fresh, width, "Orders");
      await expect(permission(fresh, "View orders")).toBeChecked();

      await fresh.getByLabel("Name", { exact: true }).fill("Floor lead");
      await fresh.getByRole("button", { name: "Create role" }).click();
      await expect(panelFor(page, "Floor lead").getByRole("heading", { name: "Floor lead" })).toBeVisible();
      await closePanel(page, width);
      await expect(roleRow(page, "Floor lead")).toBeVisible();
    });

    test("asks \"Leave without saving?\" and Keep editing keeps the tick", async ({ page }) => {
      await openRoles(page);
      await roleRow(page, "Production lead").click();
      const panel = panelFor(page, "Production lead");
      await showArea(panel, width, "Pricing");
      await permission(panel, "View pricing").check();

      // Another role on a wide screen; on a phone the list is covered, so going back asks.
      if (width < 768) await page.getByRole("button", { name: "Back to the list" }).click();
      else await roleRow(page, "Member").click();
      const ask = page.getByRole("alertdialog", { name: "Leave without saving?" });
      await expect(ask.getByText("You changed 1 permission on Production lead. They'll be lost.")).toBeVisible();
      await ask.getByRole("button", { name: "Keep editing" }).click();
      await expect(ask).toHaveCount(0);
      await expect(panel.getByRole("heading", { name: "Production lead" })).toBeVisible();
      await expect(permission(panel, "View pricing")).toBeChecked();

      // Discard goes on to the other role, and the tick is gone when this one is opened again.
      if (width < 768) await page.getByRole("button", { name: "Back to the list" }).click();
      else await roleRow(page, "Member").click();
      await page.getByRole("alertdialog", { name: "Leave without saving?" }).getByRole("button", { name: "Discard changes" }).click();
      if (width >= 768) await expect(panelFor(page, "Member")).toBeVisible();
      else await expect(page.getByRole("dialog")).toHaveCount(0);

      await roleRow(page, "Production lead").click();
      await showArea(panelFor(page, "Production lead"), width, "Pricing");
      await expect(permission(panelFor(page, "Production lead"), "View pricing")).not.toBeChecked();
      await expect(page).toHaveURL(/\/settings$/);
    });

    test("the panel folds its areas on a phone and has an area row from 768 px", async ({ page }) => {
      await openRoles(page);
      await roleRow(page, "Member").click();
      const panel = panelFor(page, "Member");
      const jump = panel.getByRole("navigation", { name: "Jump to an area" });
      const folds = panel.locator("section[data-area] h3 button");

      if (width < 768) {
        // One area open at a time, and no area row.
        await expect(jump).toHaveCount(0);
        await expect(folds).toHaveCount(13);
        await expect(panel.locator('section[data-area] h3 button[aria-expanded="true"]')).toHaveCount(1);
        await expect(panel.getByRole("button", { name: /^Settings/ })).toHaveAttribute("aria-expanded", "true");
        await expect(permission(panel, "View settings")).toBeVisible();

        await panel.getByRole("button", { name: /^Payments/ }).click();
        await expect(panel.getByRole("button", { name: /^Payments/ })).toHaveAttribute("aria-expanded", "true");
        await expect(panel.getByRole("button", { name: /^Settings/ })).toHaveAttribute("aria-expanded", "false");
        await expect(panel.locator('section[data-area] h3 button[aria-expanded="true"]')).toHaveCount(1);
        await expect(permission(panel, "View payments")).toBeVisible();
        await expect(permission(panel, "View settings")).toHaveCount(0);

        // Picking the open one folds it.
        await panel.getByRole("button", { name: /^Payments/ }).click();
        await expect(panel.locator('section[data-area] h3 button[aria-expanded="true"]')).toHaveCount(0);
      } else {
        // Every area is open, and the row names all thirteen.
        await expect(folds).toHaveCount(0);
        await expect(jump.getByRole("button")).toHaveCount(13);
        await expect(jump.getByRole("button", { name: "Settings" })).toHaveAttribute("aria-current", "true");

        // Picking an area scrolls to it and marks it, with the real IntersectionObserver.
        for (const area of ["Payments", "Reports"]) {
          await jump.getByRole("button", { name: area, exact: true }).click();
          await expect(jump.getByRole("button", { name: area, exact: true })).toHaveAttribute("aria-current", "true");
          await expect(panel.getByRole("heading", { name: area, exact: true })).toBeInViewport();
          await expect(jump.locator('[aria-current="true"]')).toHaveCount(1);
        }
        await jump.getByRole("button", { name: "Settings", exact: true }).click();
        await expect(jump.getByRole("button", { name: "Settings", exact: true })).toHaveAttribute("aria-current", "true");
        await expect(jump.getByRole("button", { name: "Reports", exact: true })).not.toHaveAttribute("aria-current", "true");
        await expect(jump.locator('[aria-current="true"]')).toHaveCount(1);
      }
    });

    test("the Roles tab, an open role and New role are accessible and fit the screen", async ({ page }) => {
      await openRoles(page);
      await settled(page);
      await expectNoAxeViolations(page);
      await expectNoSideScroll(page);

      await roleRow(page, "Production lead").click();
      const panel = panelFor(page, "Production lead");
      await expect(panel.getByRole("button", { name: "Save role" })).toBeVisible();
      await expect(panel.getByRole("checkbox").first()).toBeVisible();
      await settled(page);
      await expectNoAxeViolations(page);
      await expectNoSideScroll(page);
      await closePanel(page, width);

      await newRoleButton(page).click();
      const fresh = panelFor(page, "New role");
      await expect(fresh.getByRole("button", { name: "Create role" })).toBeVisible();
      await expect(fresh.getByRole("checkbox").first()).toBeVisible();
      await settled(page);
      await expectNoAxeViolations(page);
      await expectNoSideScroll(page);
    });
  });
}
