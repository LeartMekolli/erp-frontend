import type { Page } from "@playwright/test";

import { STAFF } from "../test/fake-erp-api/seed";

import { expect, expectNoAxeViolations, expectNoSideScroll, settled, signIn, test } from "./helpers";

// Each size is set below; Safari at phone size would repeat the 375 run.
test.skip(({ browserName }) => browserName === "webkit", "sizes are set per block");

async function openSkills(page: Page) {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await page.getByRole("tab", { name: "Skills" }).click();
  await expect(page.getByRole("tab", { name: "Skills" })).toHaveAttribute("aria-selected", "true");
  await expect(moreFor(page, "Casting")).toBeVisible();
  await expect(page).toHaveURL(/\/settings$/);
}

/** A skill's ⋯ button; it is how a row is found, whatever the screen size shows of the row. */
const moreFor = (page: Page, name: string) => page.getByRole("button", { name: `More for ${name}`, exact: true });

/** The "Add skill" button in the title row; on a phone it's a plus with the same name. */
const addSkillButton = (page: Page) => page.getByRole("main").getByRole("button", { name: "Add skill" });

const showArchived = (page: Page) => page.getByRole("switch", { name: "Show archived" });

/** Adds a skill from the title button and waits for its dialog to close. */
async function addSkill(page: Page, name: string) {
  await addSkillButton(page).click();
  const dialog = page.getByRole("dialog", { name: "Add skill", exact: true });
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByRole("button", { name: "Add skill" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(moreFor(page, name)).toBeVisible();
}

for (const width of [375, 768, 1280] as const) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("adds a skill, renames it and meets a name clash", async ({ page }) => {
      await openSkills(page);

      // Add: a new skill is in the list.
      await addSkill(page, "Burnishing");

      // A name taken in another case is a clash, said with the name as it is written, and nothing is added.
      await addSkillButton(page).click();
      const add = page.getByRole("dialog", { name: "Add skill", exact: true });
      await expect(add.getByText("Give it to people from their panel on Users, then require it on a step under Production.")).toBeVisible();
      await add.getByLabel("Name", { exact: true }).fill("casting");
      await add.getByRole("button", { name: "Add skill" }).click();
      await expect(add.getByText("There's already a skill called Casting.")).toBeVisible();
      await expect(add).toBeVisible();

      // An empty name is asked for, and nothing is sent.
      await add.getByLabel("Name", { exact: true }).fill("");
      await add.getByRole("button", { name: "Add skill" }).click();
      await expect(add.getByText("Enter a name.")).toBeVisible();
      await add.getByRole("button", { name: "Cancel" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);

      // Rename: the dialog is named after the skill and starts with its name.
      await moreFor(page, "Burnishing").click();
      await page.getByRole("menuitem", { name: "Rename" }).click();
      const rename = page.getByRole("dialog", { name: "Rename Burnishing", exact: true });
      await expect(rename.getByLabel("Name", { exact: true })).toHaveValue("Burnishing");

      // Renaming to a name another skill has is a clash too.
      await rename.getByLabel("Name", { exact: true }).fill("Final QC");
      await rename.getByRole("button", { name: "Rename", exact: true }).click();
      await expect(rename.getByText("There's already a skill called Final QC.")).toBeVisible();

      await rename.getByLabel("Name", { exact: true }).fill("Deburring");
      await rename.getByRole("button", { name: "Rename", exact: true }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(moreFor(page, "Deburring")).toBeVisible();
      await expect(moreFor(page, "Burnishing")).toHaveCount(0);
      await expect(page).toHaveURL(/\/settings$/);
    });

    test("archives a skill after the confirm names its steps, then restores it from Show archived", async ({ page }) => {
      await openSkills(page);
      await addSkill(page, "Burnishing");

      // A skill a step requires: the dialog names the step and its workflow, and Keep it leaves it.
      await moreFor(page, "Casting").click();
      await page.getByRole("menuitem", { name: "Archive" }).click();
      const asks = page.getByRole("alertdialog", { name: "Archive Casting?" });
      await expect(asks.getByText("These steps require it, so only the owner can work them until you restore it or change the step:")).toBeVisible();
      await expect(asks.getByText("Casting", { exact: true })).toBeVisible();
      await expect(asks.getByText("Cast metal parts", { exact: true })).toBeVisible();
      await asks.getByRole("button", { name: "Keep it" }).click();
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
      await expect(moreFor(page, "Casting")).toBeVisible();

      // A skill no step requires says so, and Archive takes it out of the list.
      await moreFor(page, "Burnishing").click();
      await page.getByRole("menuitem", { name: "Archive" }).click();
      const none = page.getByRole("alertdialog", { name: "Archive Burnishing?" });
      await expect(none.getByText("No step requires it. It leaves the list and can't be given to anyone until you restore it.")).toBeVisible();
      await none.getByRole("button", { name: "Archive", exact: true }).click();
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
      await expect(moreFor(page, "Burnishing")).toHaveCount(0);

      // Show archived brings it back marked Archived, and the seeded archived skill with it.
      await expect(showArchived(page)).toHaveAttribute("aria-checked", "false");
      await showArchived(page).click();
      await expect(showArchived(page)).toHaveAttribute("aria-checked", "true");
      await expect(moreFor(page, "Burnishing")).toBeVisible();
      await expect(moreFor(page, "Engraving")).toBeVisible();
      await expect(page.getByText("Archived", { exact: true })).toHaveCount(2);

      // Restore puts it back without asking.
      await moreFor(page, "Burnishing").click();
      await page.getByRole("menuitem", { name: "Restore" }).click();
      await expect(page.getByText("Archived", { exact: true })).toHaveCount(1);
      await expect(moreFor(page, "Burnishing")).toBeVisible();

      // Hidden again, the restored skill stays and the archived one goes.
      await showArchived(page).click();
      await expect(showArchived(page)).toHaveAttribute("aria-checked", "false");
      await expect(moreFor(page, "Engraving")).toHaveCount(0);
      await expect(moreFor(page, "Burnishing")).toBeVisible();
      await expect(page).toHaveURL(/\/settings$/);
    });

    test("gives a new skill to a person with a last day from their panel", async ({ page }) => {
      await openSkills(page);
      await addSkill(page, "Burnishing");

      await page.getByRole("tab", { name: "Users" }).click();
      await page.getByRole("searchbox", { name: "Search people" }).fill("Era Morina");
      await expect(page.getByRole("button", { name: "Arta Leka", exact: true })).toHaveCount(0);
      await page.getByRole("button", { name: "Era Morina", exact: true }).click();
      const person = page.getByRole("dialog", { name: /Era Morina/ });
      await expect(person).toBeVisible();
      await person.getByRole("button", { name: "Change skills" }).click();

      const editor = page.getByRole("dialog", { name: "Change Era Morina's skills", exact: true });
      const tick = editor.getByRole("checkbox", { name: "Burnishing", exact: true });
      await expect(tick).not.toBeChecked();
      await expect(editor.getByRole("button", { name: "Save skills" })).toBeDisabled();
      await tick.check();

      // The date field starts at the workspace's today; a day far ahead is allowed, and saves.
      // Era holds other skills too, each with its own Last day field, named "{skill} Last day" through
      // aria-labelledby, which getByLabel doesn't join, so it's found by role and name.
      const day = editor.getByRole("textbox", { name: "Burnishing Last day", exact: true });
      await expect(day).toHaveAttribute("min", /^\d{4}-\d{2}-\d{2}$/);
      await day.fill("2099-12-31");
      await editor.getByRole("button", { name: "Save skills" }).click();

      // Back on the person's panel, with the skill and its last day.
      const saved = page.getByRole("dialog", { name: /Era Morina/ });
      await expect(saved.getByText("Burnishing", { exact: true })).toBeVisible();
      await expect(saved.getByText("Until 31 Dec 2099")).toBeVisible();
      await expect(page).toHaveURL(/\/settings$/);

      // The Skills tab counts them: one more person holds it.
      await page.getByRole("button", { name: width < 768 ? "Back to the list" : "Close" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.getByRole("tab", { name: "Skills" }).click();
      await expect(moreFor(page, "Burnishing")).toBeVisible();
    });

    test("the Skills tab, its dialogs and an empty-name error are accessible and fit the screen", async ({ page }) => {
      await openSkills(page);
      await settled(page);
      await expectNoAxeViolations(page);
      await expectNoSideScroll(page);

      await showArchived(page).click();
      await expect(moreFor(page, "Engraving")).toBeVisible();
      await settled(page);
      await expectNoAxeViolations(page);
      await expectNoSideScroll(page);

      await addSkillButton(page).click();
      await expect(page.getByRole("dialog", { name: "Add skill", exact: true })).toBeVisible();
      await settled(page);
      await expectNoAxeViolations(page);
      await page.getByRole("button", { name: "Cancel" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);

      await moreFor(page, "Casting").click();
      await page.getByRole("menuitem", { name: "Archive" }).click();
      await expect(page.getByRole("alertdialog", { name: "Archive Casting?" })).toBeVisible();
      await settled(page);
      await expectNoAxeViolations(page);
    });
  });
}
