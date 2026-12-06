import type { Locator, Page } from "@playwright/test";

import { CLERK, STAFF, WORKFLOW_READER } from "../test/fake-erp-api/seed";

import { expect, expectNoSideScroll, settled, signIn, test } from "./helpers";

// Each size is set below; Safari at phone size would repeat the 375 run.
test.skip(({ browserName }) => browserName === "webkit", "sizes are set per block");

/** The address is only the page, never a `?` or a `#`. */
const STEPS_ADDRESS = /\/steps$/;
const DEFECTS_ADDRESS = /\/defects$/;
const WORKFLOW_ADDRESS = /\/workflows\/[0-9a-f-]{36}$/;

const width = (page: Page) => page.viewportSize()!.width;

async function signedIn(page: Page, email: string = STAFF.email) {
  await signIn(page, email);
  // Another user may land elsewhere: wait for the shell, the menu button on a phone or the sidebar.
  await expect(page.getByRole("button", { name: "Open menu" }).or(page.getByRole("navigation", { name: "Main" })).first()).toBeVisible();
}

/** Steps or Defects from the sidebar; below 1024 px the sidebar opens from the menu button first. */
async function openFromSidebar(page: Page, name: "Steps" | "Defects") {
  const menu = page.getByRole("button", { name: "Open menu" });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: new RegExp(`^${name}`) }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(page).toHaveURL(name === "Steps" ? STEPS_ADDRESS : DEFECTS_ADDRESS);
}

/** The panel from the right: a dialog named after the step or defect (or "New step"), full screen on a phone. */
const panelOf = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });

/** Shuts the panel with its own button: the arrow back to the list on a phone, Close from 768 px. */
async function closePanel(page: Page, name: string) {
  await panelOf(page, name).getByRole("button", { name: width(page) < 768 ? "Back to the list" : "Close" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** A list row, found by the name in it. */
const rowOf = (page: Page, name: string) => page.getByRole("row").filter({ has: page.getByRole("button", { name, exact: true }) });

/** One section of the panel (Checks, When a piece fails…): its title names the region. */
const sectionOf = (panel: Locator, title: string) => panel.getByRole("region", { name: title, exact: true });

/** The workflow page's outline, one row per step. */
const outline = (page: Page) => page.getByRole("region", { name: "Steps", exact: true });
const outlineRow = (page: Page, name: string) => outline(page).getByRole("button", { name: new RegExp(`^${name}\\b`) });

for (const size of [375, 768, 1280] as const) {
  test.describe(`at ${size} px`, () => {
    test.use({ viewport: { width: size, height: 900 } });

    test("a new step with a check and a defect is created, and Add step in a workflow brings both", async ({ page }) => {
      await signedIn(page);
      await openFromSidebar(page, "Steps");
      await expect(rowOf(page, "Polishing")).toBeVisible();

      // New step: a name, in-house, one Yes/No check and Scratch as a usual defect.
      await page.getByRole("main").getByRole("button", { name: "New step" }).click();
      let panel = panelOf(page, "New step");
      await expect(panel.getByRole("heading", { name: "New step", exact: true })).toBeVisible();
      await expect(panel.getByText("Workflows that use this step keep their own settings.")).toBeVisible();
      await panel.getByLabel("Name", { exact: true }).fill("Etching");
      await panel.getByLabel("Description", { exact: true }).fill("A fine line cut into the surface.");
      await panel.getByRole("group", { name: "Who usually does it" }).getByRole("button", { name: "In-house", exact: true }).click();

      const checks = sectionOf(panel, "Checks");
      await checks.getByRole("button", { name: "Edit", exact: true }).click();
      await checks.getByRole("button", { name: "Add check", exact: true }).click();
      await checks.getByRole("button", { name: /^Yes\/No/ }).click();
      await checks.getByLabel("Label", { exact: true }).fill("Edge is clean");
      await checks.getByRole("button", { name: "Keep check", exact: true }).click();
      await checks.getByRole("button", { name: "Done", exact: true }).click();
      await expect(checks.getByText("Edge is clean", { exact: true })).toBeVisible();

      const failing = sectionOf(panel, "When a piece fails");
      await failing.getByRole("button", { name: "Edit", exact: true }).click();
      await failing.getByRole("button", { name: "Add defect", exact: true }).click();
      await page.getByRole("combobox", { name: "Defect" }).fill("Scratch");
      await page.getByRole("option", { name: "Scratch", exact: true }).click();
      await failing.getByRole("button", { name: "Done", exact: true }).click();
      await expect(failing.getByText("Scratch", { exact: true })).toBeVisible();

      // Create: nothing was sent before, and the panel now shows the saved step.
      await panel.getByRole("button", { name: "Create step", exact: true }).click();
      panel = panelOf(page, "Etching");
      await expect(panel.getByRole("heading", { name: "Etching", exact: true })).toBeVisible();
      await expect(panel.getByLabel("Description", { exact: true })).toHaveValue("A fine line cut into the surface.");
      await expect(sectionOf(panel, "Checks").getByText("Edge is clean", { exact: true })).toBeVisible();
      await expect(page).toHaveURL(STEPS_ADDRESS);
      await closePanel(page, "Etching");
      const row = rowOf(page, "Etching");
      await expect(row).toBeVisible();
      await expect(row).toContainText("In-house");
      await settled(page);
      await expectNoSideScroll(page);

      // Open a workflow and Add step for it: the check and the defect come with it.
      await page.goto("/workflows");
      await page.getByRole("link", { name: "Standard production", exact: true }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Standard production" })).toBeVisible();
      await expect(page).toHaveURL(WORKFLOW_ADDRESS);
      await outline(page).getByRole("button", { name: "Add step", exact: true }).click();
      const form = page.getByRole("dialog", { name: "Add a step", exact: true });
      await form.getByRole("combobox", { name: "Step" }).fill("Etching");
      await form.getByRole("option", { name: "Etching", exact: true }).click();
      // The step's own setting is already chosen; Add step reads its usual settings first.
      await expect(form.getByRole("button", { name: "In-house", exact: true })).toHaveAttribute("aria-pressed", "true");
      await form.getByRole("button", { name: "Add step", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "Add a step", exact: true })).toHaveCount(0);
      await expect(outlineRow(page, "Etching")).toBeVisible();

      await outlineRow(page, "Etching").click();
      const stepPanel = width(page) >= 1024 ? page.getByRole("region", { name: "Step", exact: true }) : panelOf(page, "Etching");
      await expect(stepPanel.getByRole("heading", { name: "Etching", exact: true })).toBeVisible();
      await expect(sectionOf(stepPanel, "Checks").getByText("Edge is clean", { exact: true })).toBeVisible();
      await expect(sectionOf(stepPanel, "When a piece fails").getByText("Scratch", { exact: true }).first()).toBeVisible();
      await expect(page).toHaveURL(WORKFLOW_ADDRESS);
    });

    test("a new defect is created and a defect is turned off, then asking before changes are dropped", async ({ page }) => {
      await signedIn(page);
      await openFromSidebar(page, "Defects");
      await expect(rowOf(page, "Scratch")).toBeVisible();

      // New defect: a name and what usually happens.
      await page.getByRole("main").getByRole("button", { name: "New defect" }).click();
      let panel = panelOf(page, "New defect");
      await expect(panel.getByText("Workflows that use this defect keep their own settings.")).toBeVisible();
      await panel.getByLabel("Name", { exact: true }).fill("Tarnish");
      await panel.getByRole("group", { name: "What usually happens" }).getByRole("button", { name: "Scrap", exact: true }).click();
      await panel.getByRole("button", { name: "Create defect", exact: true }).click();
      panel = panelOf(page, "Tarnish");
      await expect(panel.getByRole("heading", { name: "Tarnish", exact: true })).toBeVisible();
      await expect(page).toHaveURL(DEFECTS_ADDRESS);
      await closePanel(page, "Tarnish");
      await expect(rowOf(page, "Tarnish")).toContainText("Scrap");

      // Turn it off: it stays on the list, marked Off, and the menu then offers Turn on.
      await page.getByRole("button", { name: "More for Tarnish", exact: true }).click();
      await page.getByRole("menuitem", { name: "Turn off", exact: true }).click();
      await page.getByRole("alertdialog", { name: "Turn off Tarnish?", exact: true }).getByRole("button", { name: "Turn off", exact: true }).click();
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
      await expect(rowOf(page, "Tarnish").getByText("Off", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "More for Tarnish", exact: true }).click();
      await expect(page.getByRole("menuitem", { name: "Turn on", exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page).toHaveURL(DEFECTS_ADDRESS);

      // A reload opens the list with no panel.
      await page.reload();
      await expect(page.getByRole("heading", { level: 1, name: "Defects" })).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(rowOf(page, "Tarnish").getByText("Off", { exact: true })).toBeVisible();

      // Changes in a panel are asked about before they are dropped; Keep editing keeps them.
      await rowOf(page, "Scratch").getByRole("button", { name: "Scratch", exact: true }).click();
      panel = panelOf(page, "Scratch");
      await panel.getByLabel("Description", { exact: true }).fill("Changed but not saved");
      await panel.getByRole("button", { name: width(page) < 768 ? "Back to the list" : "Close" }).click();
      const asking = page.getByRole("dialog", { name: "Discard changes to Scratch?", exact: true });
      await expect(asking).toBeVisible();
      await asking.getByRole("button", { name: "Keep editing", exact: true }).click();
      await expect(panelOf(page, "Scratch").getByLabel("Description", { exact: true })).toHaveValue("Changed but not saved");
      await panelOf(page, "Scratch").getByRole("button", { name: width(page) < 768 ? "Back to the list" : "Close" }).click();
      await page.getByRole("dialog", { name: "Discard changes to Scratch?", exact: true }).getByRole("button", { name: "Discard", exact: true }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);

      // What was typed is gone: the panel opens on what is saved.
      await rowOf(page, "Scratch").getByRole("button", { name: "Scratch", exact: true }).click();
      await expect(panelOf(page, "Scratch").getByLabel("Description", { exact: true })).toHaveValue("A visible line or mark on a finished surface.");
      await expect(page).toHaveURL(DEFECTS_ADDRESS);
    });

    test("someone who can only read workflows has no New, Save or menu on either page", async ({ page }) => {
      await signedIn(page, WORKFLOW_READER.email);

      await openFromSidebar(page, "Steps");
      await expect(rowOf(page, "Polishing")).toBeVisible();
      await expect(page.getByRole("button", { name: /^New / })).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^More for / })).toHaveCount(0);
      await rowOf(page, "Polishing").getByRole("button", { name: "Polishing", exact: true }).click();
      let panel = panelOf(page, "Polishing");
      await expect(panel.getByRole("heading", { name: "Polishing", exact: true })).toBeVisible();
      await expect(panel.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
      await expect(panel.getByRole("button", { name: "Create step", exact: true })).toHaveCount(0);
      await expect(panel.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
      await expect(panel.getByLabel("Name", { exact: true })).not.toBeEditable();
      await expect(page).toHaveURL(STEPS_ADDRESS);
      await closePanel(page, "Polishing");

      await openFromSidebar(page, "Defects");
      await expect(rowOf(page, "Scratch")).toBeVisible();
      await expect(page.getByRole("button", { name: /^New / })).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^More for / })).toHaveCount(0);
      await rowOf(page, "Scratch").getByRole("button", { name: "Scratch", exact: true }).click();
      panel = panelOf(page, "Scratch");
      await expect(panel.getByRole("heading", { name: "Scratch", exact: true })).toBeVisible();
      await expect(panel.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
      await expect(panel.getByRole("button", { name: "Create defect", exact: true })).toHaveCount(0);
      await expect(panel.getByLabel("Name", { exact: true })).not.toBeEditable();
      await expect(page).toHaveURL(DEFECTS_ADDRESS);
    });

    test("a name of 200 characters wraps in the list and the panel, never widening the page", async ({ page }) => {
      await signedIn(page);
      await openFromSidebar(page, "Steps");

      const longName = "S".repeat(200);
      await page.getByRole("main").getByRole("button", { name: "New step" }).click();
      const panel = panelOf(page, "New step");
      await panel.getByLabel("Name", { exact: true }).fill(longName);
      await panel.getByRole("button", { name: "Create step", exact: true }).click();
      await expect(panelOf(page, longName).getByRole("heading", { name: longName, exact: true })).toBeVisible();
      await settled(page);
      await expectNoSideScroll(page);
      await closePanel(page, longName);
      await expect(rowOf(page, longName)).toBeVisible();
      await settled(page);
      await expectNoSideScroll(page);
      await expect(page).toHaveURL(STEPS_ADDRESS);
    });
  });
}

test("staff without workflow.read find neither page, and have no link to them", async ({ page }) => {
  await signedIn(page, CLERK.email);
  await expect(page.getByRole("link", { name: /^Steps/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Defects/ })).toHaveCount(0);

  await page.goto("/steps");
  await expect(page.getByText("This page could not be found.")).toBeVisible();
  await page.goto("/defects");
  await expect(page.getByText("This page could not be found.")).toBeVisible();
});
