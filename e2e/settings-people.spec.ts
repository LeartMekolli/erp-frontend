import type { Page } from "@playwright/test";

import { INVITED_EMAILS } from "../test/fake-erp-api/people";
import { PEOPLE_ADMIN, PEOPLE_READER, STAFF } from "../test/fake-erp-api/seed";

import { expect, expectNoAxeViolations, expectNoSideScroll, settled, signIn, test } from "./helpers";

// Each size is set below; Safari at phone size would repeat the 375 run.
test.skip(({ browserName }) => browserName === "webkit", "sizes are set per block");

const NEW_HIRE = "new.hire@demo.example.test";

async function signedIn(page: Page) {
  await signIn(page, STAFF.email);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
}

/** Someone who isn't the owner lands wherever their permissions lead, so this waits for anywhere but sign-in. */
async function signedInAs(page: Page, email: string) {
  await signIn(page, email);
  await page.waitForURL((url) => !url.pathname.startsWith("/sign-in"));
}

/** The address is only the page: never a `?` or a `#`, whatever is open on it. */
async function expectPlainAddress(page: Page) {
  await expect(page).toHaveURL(/\/settings$/);
}

async function openSettings(page: Page) {
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await expectPlainAddress(page);
}

/** Settings from the sidebar; below 1024 px the sidebar opens from the menu button first. */
async function openFromSidebar(page: Page) {
  const menu = page.getByRole("button", { name: "Open menu" });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Settings/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
}

const person = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** Searches Users, waits for the list to follow, and opens the person's panel. `gone` is someone the search drops. */
async function openPerson(page: Page, { query, name, gone }: { query: string; name: string; gone: string }) {
  await page.getByRole("searchbox", { name: "Search people" }).fill(query);
  await expect(person(page, gone)).toHaveCount(0);
  await person(page, name).click();
  const panel = page.getByRole("dialog", { name: new RegExp(name) });
  await expect(panel).toBeVisible();
  return panel;
}

async function closePanel(page: Page, width: number) {
  await page.getByRole("button", { name: width < 768 ? "Back to the list" : "Close" }).click();
}

/** The "Invite someone" button in the title row; on a phone it's a plus with the same name. */
const inviteButton = (page: Page) => page.getByRole("main").getByRole("button", { name: "Invite someone" });

for (const width of [375, 768, 1280] as const) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("opens from the sidebar, finds Era and opens her panel, at a plain address", async ({ page }) => {
      await signedIn(page);
      await openFromSidebar(page);
      await expectPlainAddress(page);
      await expect(page.getByRole("tab", { name: "Users" })).toHaveAttribute("aria-selected", "true");
      await expect(person(page, "Dren Krasniqi")).toBeVisible();

      const panel = await openPerson(page, { query: "era", name: "Era Morina", gone: "Dren Krasniqi" });
      await expect(panel.getByRole("heading", { name: "Era Morina" })).toBeVisible();
      await expect(panel.getByRole("button", { name: "Change roles" })).toBeVisible();
      await expectPlainAddress(page);

      await closePanel(page, width);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expectPlainAddress(page);
    });

    test("says so when nobody matches, and clears the search", async ({ page }) => {
      await signedIn(page);
      await openSettings(page);
      await page.getByRole("searchbox", { name: "Search people" }).fill("zana");
      await expect(page.getByText('Nobody matches "zana".')).toBeVisible();
      await expect(page.getByText("Someone who hasn't joined yet is on Invitations.")).toBeVisible();
      await page.getByRole("button", { name: "Clear search" }).click();
      await expect(person(page, "Dren Krasniqi")).toBeVisible();
      await expect(page.getByRole("searchbox", { name: "Search people" })).toHaveValue("");
    });

    test("shows the deactivated person under the Deactivated filter", async ({ page }) => {
      await signedIn(page);
      await openSettings(page);
      await expect(person(page, "Granit Thaqi")).toHaveCount(0);
      if (width < 768) {
        await page.getByRole("button", { name: "Status: Active" }).click();
        await page.getByRole("menuitemradio", { name: "Deactivated" }).click();
      } else {
        await page.getByRole("radiogroup", { name: "Status" }).getByText("Deactivated", { exact: true }).click();
      }
      await expect(person(page, "Granit Thaqi")).toBeVisible();
      await expect(person(page, "Era Morina")).toHaveCount(0);
      await expectPlainAddress(page);
    });

    test("changes Era's roles", async ({ page }) => {
      await signedIn(page);
      await openSettings(page);
      const panel = await openPerson(page, { query: "era", name: "Era Morina", gone: "Dren Krasniqi" });
      await expect(panel.getByText("Sales desk", { exact: true })).toHaveCount(0);

      await panel.getByRole("button", { name: "Change roles" }).click();
      await expect(panel.getByText("Tick every role Era should have.")).toBeVisible();
      await expect(panel.getByRole("button", { name: "Save roles" })).toBeDisabled();
      await panel.getByRole("checkbox", { name: "Sales desk", exact: true }).check();
      await panel.getByRole("button", { name: "Save roles" }).click();

      // Back on her details, with the new role beside the one she had.
      await expect(panel.getByRole("button", { name: "Change roles" })).toBeVisible();
      await expect(panel.getByText("Sales desk", { exact: true })).toBeVisible();
      await expect(panel.getByText("Member", { exact: true })).toBeVisible();
      await expectPlainAddress(page);
    });

    test("deactivates Era after asking, and reactivates her", async ({ page }) => {
      await signedIn(page);
      await openSettings(page);
      const panel = await openPerson(page, { query: "era", name: "Era Morina", gone: "Dren Krasniqi" });

      await panel.getByRole("button", { name: "Deactivate", exact: true }).click();
      const ask = page.getByRole("alertdialog", { name: "Deactivate Era Morina?" });
      await expect(ask.getByText("Era is signed out straight away and can't sign in again.", { exact: false })).toBeVisible();
      // Keep leaves her as she was.
      await ask.getByRole("button", { name: "Keep Era" }).click();
      await expect(ask).toHaveCount(0);
      await expect(panel.getByText("Active", { exact: true })).toBeVisible();

      await panel.getByRole("button", { name: "Deactivate", exact: true }).click();
      await page.getByRole("alertdialog", { name: "Deactivate Era Morina?" }).getByRole("button", { name: "Deactivate", exact: true }).click();
      await expect(panel.getByText("Deactivated", { exact: true })).toBeVisible();
      await expect(panel.getByText("They sign in with their old password.")).toBeVisible();

      await panel.getByRole("button", { name: "Reactivate" }).click();
      await expect(panel.getByText("Active", { exact: true })).toBeVisible();
      await expect(panel.getByRole("button", { name: "Deactivate", exact: true })).toBeVisible();
      await expectPlainAddress(page);
    });

    test("your own panel has no Deactivate and no Change skills", async ({ page }) => {
      await signedIn(page);
      await openSettings(page);
      const panel = await openPerson(page, { query: "dana", name: "Dana", gone: "Dren Krasniqi" });
      await expect(panel.getByText("· You")).toBeVisible();
      await expect(panel.getByRole("button", { name: "Change roles" })).toBeVisible();
      await expect(panel.getByRole("button", { name: "Deactivate" })).toHaveCount(0);
      await expect(panel.getByRole("button", { name: "Change skills" })).toHaveCount(0);
      await expect(panel.getByText("Someone else records your skills.")).toBeVisible();
    });

    test("invites someone and cancels the invitation", async ({ page }) => {
      await signedIn(page);
      await openSettings(page);
      await inviteButton(page).click();
      const dialog = page.getByRole("dialog", { name: "Invite someone" });
      await expect(dialog).toBeVisible();
      await dialog.getByLabel("Email").fill(NEW_HIRE);
      // From 768 px the roles are radios, below it a select.
      if (width < 768) await dialog.getByLabel("Role").selectOption({ label: "Sales desk" });
      else await dialog.getByRole("radio", { name: "Sales desk", exact: true }).check();
      await dialog.getByRole("button", { name: "Send invitation" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByRole("status").filter({ hasText: `${NEW_HIRE} is invited for 7 days.`})).toBeVisible();
      await expectPlainAddress(page);

      await page.getByRole("tab", { name: "Invitations" }).click();
      const row = page.getByRole("row").filter({ hasText: NEW_HIRE });
      await expect(row).toBeVisible();
      // Below 768 px the role sits in a line under the email with the time left, so this isn't an exact match.
      await expect(row.getByText("Sales desk").first()).toBeVisible();
      await expectPlainAddress(page);

      // Cancel asks first: Keep it leaves the invitation, Cancel invitation takes it away.
      const cancel = async () => {
        if (width < 768) {
          await row.getByRole("button", { name: `Actions for ${NEW_HIRE}` }).click();
          await page.getByRole("menuitem", { name: "Cancel" }).click();
        } else {
          await row.getByRole("button", { name: `Cancel the invitation to ${NEW_HIRE}` }).click();
        }
        const ask = page.getByRole("alertdialog", { name: "Cancel this invitation?" });
        await expect(ask.getByText(`The link sent to ${NEW_HIRE} stops working now.`, { exact: false })).toBeVisible();
        return ask;
      };
      await (await cancel()).getByRole("button", { name: "Keep it" }).click();
      await expect(row).toBeVisible();
      await (await cancel()).getByRole("button", { name: "Cancel invitation" }).click();
      await expect(page.getByRole("row").filter({ hasText: NEW_HIRE })).toHaveCount(0);
      await expectPlainAddress(page);
    });

    test("lists the seeded invitations with how their email went and how long is left", async ({ page }) => {
      await signedIn(page);
      await openSettings(page);
      await page.getByRole("tab", { name: "Invitations" }).click();
      await expect(page.getByText("Once someone joins, they move to Users.")).toBeVisible();

      const failed = page.getByRole("row").filter({ hasText: INVITED_EMAILS.failed });
      await expect(failed.getByText("Not sent").first()).toBeVisible();
      const expired = page.getByRole("row").filter({ hasText: INVITED_EMAILS.expired });
      await expect(expired.getByText("Expired").first()).toBeVisible();
      const ends = page.getByRole("row").filter({ hasText: INVITED_EMAILS.endsToday });
      await expect(ends.getByText("Ends today").first()).toBeVisible();
    });

    test("opens no panel and starts on Users after a reload", async ({ page }) => {
      await signedIn(page);
      await openSettings(page);
      // With a search and a panel open: neither comes back.
      await openPerson(page, { query: "era", name: "Era Morina", gone: "Dren Krasniqi" });
      await page.reload();
      await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
      await expect(person(page, "Dren Krasniqi")).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByRole("searchbox", { name: "Search people" })).toHaveValue("");
      await expectPlainAddress(page);

      // On another tab: back to Users. (On a phone the panel covers the tabs, so it's a reload of its own.)
      await page.getByRole("tab", { name: "Invitations" }).click();
      await expect(page.getByRole("tab", { name: "Invitations" })).toHaveAttribute("aria-selected", "true");
      await page.reload();
      await expect(page.getByRole("tab", { name: "Users" })).toHaveAttribute("aria-selected", "true");
      await expectPlainAddress(page);
    });

    test("Users and Invitations are accessible and fit the screen", async ({ page }) => {
      await signedIn(page);
      await openSettings(page);
      await expect(person(page, "Dren Krasniqi")).toBeVisible();
      await settled(page);
      await expectNoAxeViolations(page);
      await expectNoSideScroll(page);

      await person(page, "Bekim Gashi-Rexhepi Shala").click();
      await expect(page.getByRole("dialog", { name: /Bekim/ })).toBeVisible();
      await settled(page);
      await expectNoAxeViolations(page);
      await expectNoSideScroll(page);
      await closePanel(page, width);
      await expect(page.getByRole("dialog")).toHaveCount(0);

      await page.getByRole("tab", { name: "Invitations" }).click();
      await expect(page.getByRole("row").filter({ hasText: INVITED_EMAILS.sent })).toBeVisible();
      await settled(page);
      await expectNoAxeViolations(page);
      await expectNoSideScroll(page);
    });

    test("Change roles is accessible and fits the screen", async ({ page }) => {
      await signedIn(page);
      await openSettings(page);
      const panel = await openPerson(page, { query: "era", name: "Era Morina", gone: "Dren Krasniqi" });
      await panel.getByRole("button", { name: "Change roles" }).click();
      await expect(panel.getByRole("checkbox", { name: "Sales desk", exact: true })).toBeVisible();
      await settled(page);
      await expectNoAxeViolations(page);
      await expectNoSideScroll(page);
    });

    test("Invite someone is accessible and fits the screen", async ({ page }) => {
      await signedIn(page);
      await openSettings(page);
      await inviteButton(page).click();
      const dialog = page.getByRole("dialog", { name: "Invite someone" });
      await expect(dialog.getByRole("button", { name: "Send invitation" })).toBeVisible();
      await settled(page);
      await expectNoAxeViolations(page);
      await expectNoSideScroll(page);
    });
  });
}

test.describe("what each kind of person sees, at 1280 px", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("someone who only reads people can look and nothing more", async ({ page }) => {
    await signedInAs(page, PEOPLE_READER.email);
    await openSettings(page);
    await expect(page.getByRole("tab", { name: "Users" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Invitations" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Roles" })).toHaveCount(0);
    await expect(inviteButton(page)).toHaveCount(0);

    const panel = await openPerson(page, { query: "era", name: "Era Morina", gone: "Dren Krasniqi" });
    await expect(panel.getByRole("button", { name: "Change roles" })).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "Change skills" })).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "Deactivate" })).toHaveCount(0);
    await panel.getByRole("button", { name: "Close" }).click();

    await page.getByRole("tab", { name: "Invitations" }).click();
    await expect(page.getByRole("row").filter({ hasText: INVITED_EMAILS.sent })).toBeVisible();
    await expect(page.getByRole("button", { name: /Send again|Cancel the invitation|Actions for/ })).toHaveCount(0);
  });

  test("someone who isn't the owner can't give Owner, and the panel says why", async ({ page }) => {
    await signedInAs(page, PEOPLE_ADMIN.email);
    await openSettings(page);
    const panel = await openPerson(page, { query: "era", name: "Era Morina", gone: "Dren Krasniqi" });
    await panel.getByRole("button", { name: "Change roles" }).click();
    await expect(panel.getByRole("checkbox", { name: "Owner", exact: true })).toBeDisabled();
    await expect(panel.getByText("Only an owner can give Owner.")).toBeVisible();
    await expectPlainAddress(page);
  });
});

test.describe("with a keyboard only, at 1280 px", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("opens a person, changes nothing, and Escape puts focus back on their row", async ({ page }) => {
    await signedIn(page);
    await openSettings(page);
    const row = person(page, "Era Morina");
    await row.focus();
    await page.keyboard.press("Enter");
    const panel = page.getByRole("dialog", { name: /Era Morina/ });
    await expect(panel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(row).toBeFocused();
    await expectPlainAddress(page);
  });
});
