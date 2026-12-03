import type { Locator, Page } from "@playwright/test";

import { STAFF, WORKFLOW_READER } from "../test/fake-erp-api/seed";

import { expect, expectNoSideScroll, keyboardDragReady, settled, signIn, test } from "./helpers";

// Each size is set below; Safari at phone size would repeat the 375 run.
test.skip(({ browserName }) => browserName === "webkit", "sizes are set per block");

/** The address is only the page: `/workflows` or `/workflows/<id>`, never a `?` or a `#`. */
const LIST_ADDRESS = /\/workflows$/;
const WORKFLOW_ADDRESS = /\/workflows\/[0-9a-f-]{36}$/;

const width = (page: Page) => page.viewportSize()!.width;

async function signedIn(page: Page, email: string = STAFF.email) {
  await signIn(page, email);
  if (email === STAFF.email) {
    await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  } else {
    // Another user may land elsewhere: wait for the shell, the menu button on a phone or the sidebar.
    await expect(page.getByRole("button", { name: "Open menu" }).or(page.getByRole("navigation", { name: "Main" })).first()).toBeVisible();
  }
}

/** Workflows from the sidebar; below 1024 px the sidebar opens from the menu button first. */
async function openFromSidebar(page: Page) {
  const menu = page.getByRole("button", { name: "Open menu" });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Workflows/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Workflows" })).toBeVisible();
  await expect(page).toHaveURL(LIST_ADDRESS);
}

/** The outline: one row per step. */
const outline = (page: Page) => page.getByRole("region", { name: "Steps", exact: true });
const rows = (page: Page) => outline(page).getByRole("listitem");
const rowButton = (page: Page, name: string) => outline(page).getByRole("button", { name: new RegExp(`^${name}\\b`) });

/** Opens a step from its row and returns what shows it: the panel beside the outline from 1024 px, else a sheet over it. */
async function openStep(page: Page, name: string): Promise<Locator> {
  await rowButton(page, name).click();
  const panel = width(page) >= 1024 ? page.getByRole("region", { name: "Step", exact: true }) : page.getByRole("dialog", { name, exact: true });
  await expect(panel.getByRole("heading", { name, exact: true })).toBeVisible();
  return panel;
}

/** Shuts the sheet a step opened in (below 1024 px); on a desktop the panel stays beside the outline. */
async function closeStep(page: Page) {
  if (width(page) >= 1024) return;
  await page.getByRole("dialog").getByRole("button", { name: width(page) < 768 ? "Back to the list" : "Close" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** Rename, Move up, Move down or Remove: buttons from 640 px, the "More" menu on a phone. */
async function stepAction(page: Page, panel: Locator, name: "Rename" | "Move up" | "Move down" | "Remove") {
  if (width(page) < 640) {
    await panel.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  } else {
    await panel.getByRole("button", { name, exact: true }).click();
  }
}

/** Adds a step from the list (or creates it) from the outline's Add step, and waits for its row. */
async function addStep(page: Page, { name, create, who }: { name: string; create: boolean; who: "A partner" | "In-house" }) {
  await outline(page).getByRole("button", { name: "Add step", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Add a step", exact: true });
  await form.getByRole("combobox", { name: "Step" }).fill(name);
  await form.getByRole("option", { name: create ? `Create “${name}”` : name, exact: true }).click();
  await form.getByRole("button", { name: who, exact: true }).click();
  await form.getByRole("button", { name: "Add step", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Add a step", exact: true })).toHaveCount(0);
  await expect(rowButton(page, name)).toBeVisible();
}

/** One section of a step's panel (Checks, When a piece fails…): its title names the region. */
const sectionOf = (panel: Locator, title: string) => panel.getByRole("region", { name: title, exact: true });

const saveBar = (page: Page) => page.getByRole("region", { name: "Unsaved changes", exact: true });

for (const size of [375, 768, 1280] as const) {
  test.describe(`at ${size} px`, () => {
    test.use({ viewport: { width: size, height: 900 } });

    test("makes a workflow, then edits Standard production and saves both as versions", async ({ page }) => {
      await signedIn(page);
      await openFromSidebar(page);

      // New workflow: the dialog asks for a name, and creating opens the workflow, empty.
      await page.getByRole("main").getByRole("button", { name: "New workflow" }).click();
      const naming = page.getByRole("dialog", { name: "New workflow", exact: true });
      await expect(naming.getByText("The steps a kind of product goes through. You add them next.")).toBeVisible();
      await expect(naming.getByRole("button", { name: "Create workflow" })).toBeDisabled();
      await naming.getByLabel("Name", { exact: true }).fill("Engraved rings");
      await naming.getByRole("button", { name: "Create workflow" }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Engraved rings" })).toBeVisible();
      await expect(page).toHaveURL(WORKFLOW_ADDRESS);
      await expect(page.getByText("Not saved yet · Not used yet")).toBeVisible();
      await expect(page.getByText("No steps yet", { exact: true })).toBeVisible();
      await expect(page.getByText("Add the steps, in order. You can drag them around after.")).toBeVisible();
      await expect(saveBar(page)).toHaveCount(0);

      // Add step: Print from the list to a partner, then Engraving, which the list doesn't have, in-house.
      await addStep(page, { name: "Print", create: false, who: "A partner" });
      await expect(rows(page)).toHaveCount(1);
      await expect(rowButton(page, "Print")).toContainText("Partner · Runs when priced");
      await addStep(page, { name: "Engraving", create: true, who: "In-house" });
      await expect(rows(page)).toHaveCount(2);
      await expect(rowButton(page, "Engraving")).toContainText("New");
      await expect(rowButton(page, "Engraving")).toContainText("In-house · Always runs");
      await expect(saveBar(page)).toContainText("2 unsaved changes");
      await expect(page).toHaveURL(WORKFLOW_ADDRESS);

      // Keyboard only: the handle picks the step up with Space, ArrowUp moves it above Print, Space drops it.
      const handle = page.getByRole("button", { name: "Drag Engraving", exact: true });
      await handle.focus();
      await page.keyboard.press("Space");
      await expect(handle).toHaveAttribute("aria-pressed", "true");
      // What a screen reader hears at each step. dnd-kit starts listening for keys only after it announces the pick-up.
      await expect(page.getByText("Picked up Engraving, step 2 of 2.")).toBeAttached();
      await keyboardDragReady(page);
      await page.keyboard.press("ArrowUp");
      await expect(page.getByText("Engraving is over Print, step 1.")).toBeAttached();
      await page.keyboard.press("Space");
      await expect(rows(page).nth(0)).toContainText("Engraving");
      await expect(rows(page).nth(1)).toContainText("Print");
      await expect(saveBar(page)).toContainText("3 unsaved changes");

      // Save as version 1: no version yet, so nothing is said about pieces in production.
      await expect(saveBar(page).getByText(/Pieces already in production/)).toHaveCount(0);
      await saveBar(page).getByRole("button", { name: "Save as version 1" }).click();
      await expect(page.getByText("Saved as version 1.", { exact: true })).toBeVisible();
      await expect(page.getByText(/^Version 1 · saved /)).toBeVisible();
      await expect(saveBar(page)).toHaveCount(0);
      await expect(rows(page).nth(0)).toContainText("Engraving");
      await expect(page).toHaveURL(WORKFLOW_ADDRESS);

      // Back to the list, and into Standard production.
      await page.getByRole("main").getByRole("link", { name: "Workflows", exact: true }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Workflows" })).toBeVisible();
      await expect(page).toHaveURL(LIST_ADDRESS);
      await expect(page.getByRole("link", { name: "Engraved rings", exact: true })).toBeVisible();
      await page.getByRole("link", { name: "Standard production", exact: true }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Standard production" })).toBeVisible();
      await expect(page).toHaveURL(WORKFLOW_ADDRESS);
      await expect(page.getByText(/^Version 1 · saved .* · Used by Printed parts$/)).toBeVisible();
      await expect(rows(page)).toHaveCount(4);
      await expect(rowButton(page, "Finish")).toContainText("Partner paid here");

      // Move Finish below Final QC: Final QC's Porosity would go back to a step that now comes after it.
      const finish = await openStep(page, "Finish");
      await stepAction(page, finish, "Move down");
      // At 375 the step opens as a full-screen sheet that hides everything behind it, so it closes first.
      await closeStep(page);
      await expect(saveBar(page)).toContainText("1 unsaved change");
      await expect(saveBar(page)).toContainText("Fix Final QC to save");
      await expect(saveBar(page).getByRole("button", { name: "Save as version 2" })).toBeDisabled();
      await expect(rows(page).nth(1)).toContainText("Final QC");
      await expect(rows(page).nth(2)).toContainText("Finish");
      await expect(rowButton(page, "Final QC")).toContainText("Fix");
      await expect(rowButton(page, "Finish")).toContainText("Moved");

      // The problem is said on Final QC's panel, with its own undo.
      const finalQc = await openStep(page, "Final QC");
      const problem = finalQc.getByRole("alert").filter({ hasText: "Porosity goes back to Finish, which now comes after it." });
      await expect(problem).toBeVisible();
      await problem.getByRole("button", { name: "Undo the move" }).click();
      await expect(problem).toHaveCount(0);
      await closeStep(page);
      await expect(rows(page).nth(1)).toContainText("Finish");
      await expect(rows(page).nth(2)).toContainText("Final QC");
      await expect(rowButton(page, "Final QC")).not.toContainText("Fix");
      await expect(saveBar(page)).toHaveCount(0);

      // Rename Packing, and save as version 2: pieces already in production stay on version 1.
      const packing = await openStep(page, "Packing");
      await stepAction(page, packing, "Rename");
      const renaming = page.getByRole("dialog", { name: "Rename step", exact: true });
      await expect(renaming.getByLabel("Name", { exact: true })).toHaveValue("Packing");
      await renaming.getByLabel("Name", { exact: true }).fill("Pack and label");
      await renaming.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "Rename step", exact: true })).toHaveCount(0);
      await closeStep(page);
      await expect(rowButton(page, "Pack and label")).toBeVisible();
      await expect(saveBar(page)).toContainText("1 unsaved change");
      await expect(saveBar(page)).toContainText("Pieces already in production stay on version 1.");
      await saveBar(page).getByRole("button", { name: "Save as version 2" }).click();
      await expect(page.getByText("Saved as version 2. Pieces already in production stay on version 1.", { exact: true })).toBeVisible();
      await expect(page.getByText(/^Version 2 · saved /)).toBeVisible();
      await expect(saveBar(page)).toHaveCount(0);
      await expect(rowButton(page, "Pack and label")).toBeVisible();
      await expect(page).toHaveURL(WORKFLOW_ADDRESS);
    });

    test("sets a step's checks and a new defect, saves them, then renames and turns off the defect in the lists", async ({ page }) => {
      await signedIn(page);
      await openFromSidebar(page);
      await page.getByRole("link", { name: "Standard production", exact: true }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Standard production" })).toBeVisible();
      await expect(page).toHaveURL(WORKFLOW_ADDRESS);

      // Final QC is in-house and comes after Finish, so a defect there may go back to Finish.
      let finalQc = await openStep(page, "Final QC");
      let checks = sectionOf(finalQc, "Checks");
      await checks.getByRole("button", { name: "Edit", exact: true }).click();
      await expect(page).toHaveURL(WORKFLOW_ADDRESS);

      // A Yes/No check, then a Pick one check with Smooth passing.
      await checks.getByRole("button", { name: "Add check", exact: true }).click();
      await checks.getByRole("button", { name: /^Yes\/No/ }).click();
      await checks.getByLabel("Label", { exact: true }).fill("Clasp works");
      await checks.getByRole("button", { name: "Keep check", exact: true }).click();
      await checks.getByRole("button", { name: "Add check", exact: true }).click();
      await checks.getByRole("button", { name: /^Pick one/ }).click();
      await checks.getByLabel("Label", { exact: true }).fill("Surface");
      await checks.getByLabel("Answer 1", { exact: true }).fill("Smooth");
      await checks.getByLabel("Answer 2", { exact: true }).fill("Pitted");
      await checks.getByRole("group", { name: "Answer 1: passes or fails" }).getByRole("button", { name: "Passes", exact: true }).click();
      await checks.getByRole("button", { name: "Keep check", exact: true }).click();
      await checks.getByRole("button", { name: "Done", exact: true }).click();
      await expect(checks.getByText("Clasp works", { exact: true })).toBeVisible();
      await expect(checks.getByText("Surface", { exact: true })).toBeVisible();

      // When a piece fails: Create "Bubbles" from Add defect, and send it back to Finish.
      const failing = sectionOf(finalQc, "When a piece fails");
      await failing.getByRole("button", { name: "Edit", exact: true }).click();
      await failing.getByRole("button", { name: "Add defect", exact: true }).click();
      await page.getByRole("combobox", { name: "Defect" }).fill("Bubbles");
      await page.getByRole("option", { name: "Create “Bubbles”", exact: true }).click();
      await failing.getByRole("group", { name: "Bubbles: what happens" }).getByRole("button", { name: "Rework", exact: true }).click();
      await failing.getByLabel("Bubbles: goes back to").selectOption({ label: "Finish" });
      await failing.getByRole("button", { name: "Done", exact: true }).click();
      await expect(failing.getByText("Bubbles", { exact: true })).toBeVisible();
      await expect(failing.getByText("Rework: back to Finish", { exact: true }).first()).toBeVisible();
      await closeStep(page);

      await expect(saveBar(page)).toContainText("2 unsaved changes");
      await saveBar(page).getByRole("button", { name: "Save as version 2" }).click();
      await expect(page.getByText(/^Saved as version 2/)).toBeVisible();
      await expect(saveBar(page)).toHaveCount(0);
      await expect(page).toHaveURL(WORKFLOW_ADDRESS);

      // A reload opens the saved version, with both checks and Bubbles in it.
      await page.reload();
      await expect(page.getByRole("heading", { level: 1, name: "Standard production" })).toBeVisible();
      await expect(page.getByText(/^Version 2 · saved /)).toBeVisible();
      finalQc = await openStep(page, "Final QC");
      checks = sectionOf(finalQc, "Checks");
      await expect(checks.getByText("Clasp works", { exact: true })).toBeVisible();
      await expect(checks.getByText("Surface", { exact: true })).toBeVisible();
      await expect(sectionOf(finalQc, "When a piece fails").getByText("Bubbles", { exact: true })).toBeVisible();
      await closeStep(page);
      await expect(page).toHaveURL(WORKFLOW_ADDRESS);

      // The Defects tab: Bubbles is used in Final QC; rename it, then turn it off.
      await page.getByRole("main").getByRole("link", { name: "Workflows", exact: true }).click();
      await expect(page).toHaveURL(LIST_ADDRESS);
      await page.getByRole("tab", { name: /^Defects/ }).click();
      await expect(page).toHaveURL(LIST_ADDRESS);
      await expect(page.getByRole("row").filter({ hasText: "Bubbles" }).getByText("Final QC in Standard production")).toBeVisible();

      await page.getByRole("button", { name: "More for Bubbles", exact: true }).click();
      await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
      const renaming = page.getByRole("dialog", { name: "Rename Bubbles", exact: true });
      await renaming.getByLabel("Name", { exact: true }).fill("Air bubbles");
      await renaming.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "More for Air bubbles", exact: true })).toBeVisible();

      await page.getByRole("button", { name: "More for Air bubbles", exact: true }).click();
      await page.getByRole("menuitem", { name: "Turn off", exact: true }).click();
      const turningOff = page.getByRole("alertdialog", { name: "Turn off Air bubbles?", exact: true });
      await turningOff.getByRole("button", { name: "Turn off", exact: true }).click();
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
      await page.getByRole("button", { name: "More for Air bubbles", exact: true }).click();
      await expect(page.getByRole("menuitem", { name: "Turn on", exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page).toHaveURL(LIST_ADDRESS);

      // A reload opens the Workflows tab, not the one that was open.
      await page.reload();
      await expect(page.getByRole("heading", { level: 1, name: "Workflows" })).toBeVisible();
      await expect(page.getByRole("tab", { name: /^Workflows/, selected: true })).toBeVisible();
      await expect(page.getByRole("link", { name: "Standard production", exact: true })).toBeVisible();
      await expect(page).toHaveURL(LIST_ADDRESS);

      // The turned-off defect is still on the list, marked Off, and still on the step.
      await page.getByRole("tab", { name: /^Defects/ }).click();
      await expect(page.getByRole("button", { name: "More for Air bubbles", exact: true })).toBeVisible();
      await expect(page.getByRole("row").filter({ hasText: "Air bubbles" }).getByText("Off", { exact: true })).toBeVisible();
      await expect(page).toHaveURL(LIST_ADDRESS);
    });

    test("a name of 200 characters and a step typed in another case", async ({ page }) => {
      await signedIn(page);
      await openFromSidebar(page);

      // The longest name erp-api allows is cut in the list and wraps in the title, never widening the page.
      const longName = "W".repeat(200);
      await page.getByRole("main").getByRole("button", { name: "New workflow" }).click();
      const naming = page.getByRole("dialog", { name: "New workflow", exact: true });
      await naming.getByLabel("Name", { exact: true }).fill(longName);
      await naming.getByRole("button", { name: "Create workflow" }).click();
      await expect(page.getByRole("heading", { level: 1, name: longName })).toBeVisible();
      await settled(page);
      await expectNoSideScroll(page);

      // "polishing" in lower case is the Polishing on the list: Create isn't offered, and Polishing is added.
      await outline(page).getByRole("button", { name: "Add step", exact: true }).click();
      const form = page.getByRole("dialog", { name: "Add a step", exact: true });
      await form.getByRole("combobox", { name: "Step" }).fill("polishing");
      await expect(form.getByRole("option", { name: "Polishing", exact: true })).toBeVisible();
      await expect(form.getByRole("option", { name: /^Create/ })).toHaveCount(0);
      await form.getByRole("button", { name: "In-house", exact: true }).click();
      await form.getByRole("button", { name: "Add step", exact: true }).click();
      await expect(rowButton(page, "Polishing")).toBeVisible();
      await expect(rows(page)).toHaveCount(1);

      // Polishing isn't saved, so leaving asks first.
      await page.getByRole("main").getByRole("link", { name: "Workflows", exact: true }).click();
      // The long name wraps in the question, so the dialog stays inside the screen and Leave can be reached.
      const leave = page.getByRole("dialog", { name: "Leave without saving?", exact: true }).getByRole("button", { name: "Leave", exact: true });
      await expect(leave).toBeInViewport({ ratio: 1 });
      await leave.click();
      await expect(page.getByRole("link", { name: longName, exact: true })).toBeVisible();
      await settled(page);
      await expectNoSideScroll(page);
      await expect(page).toHaveURL(LIST_ADDRESS);
    });

    test("someone who can only read workflows has no way to change one", async ({ page }) => {
      await signedIn(page, WORKFLOW_READER.email);
      await openFromSidebar(page);
      await expect(page.getByRole("main").getByRole("button", { name: "New workflow" })).toHaveCount(0);

      await page.getByRole("link", { name: "Standard production", exact: true }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Standard production" })).toBeVisible();
      await expect(rows(page)).toHaveCount(4);
      await expect(page.getByRole("button", { name: "Rename workflow" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Add step" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^Drag / })).toHaveCount(0);

      // The first step's panel says who does it as a word, and has no buttons.
      const print = await openStep(page, "Print");
      await expect(print.getByText("In-house", { exact: true })).toBeVisible();
      await expect(print.getByRole("button", { name: "Move down", exact: true })).toHaveCount(0);
      await expect(print.getByRole("button", { name: "A partner", exact: true })).toHaveCount(0);
      // No section has Edit.
      await expect(sectionOf(print, "Checks")).toBeVisible();
      await expect(print.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
      await expect(saveBar(page)).toHaveCount(0);
      await expect(page).toHaveURL(WORKFLOW_ADDRESS);

      // The lists read too: no New step or New defect, and no ⋯ menu on a row.
      await closeStep(page);
      await page.getByRole("main").getByRole("link", { name: "Workflows", exact: true }).click();
      await expect(page).toHaveURL(LIST_ADDRESS);
      await page.getByRole("tab", { name: /^Defects/ }).click();
      await expect(page.getByText("Scratch", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: /^New / })).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^More for / })).toHaveCount(0);
      await page.getByRole("tab", { name: /^Steps/ }).click();
      await expect(page.getByRole("row").filter({ hasText: "Packing" }).first()).toBeVisible();
      await expect(page.getByRole("button", { name: /^More for / })).toHaveCount(0);
      await expect(page).toHaveURL(LIST_ADDRESS);
    });
  });
}
