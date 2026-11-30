import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setScreenWidth } from "../../../../test/media";
import { FAKE_API_URL, PEOPLE_READER, STAFF, type FakeUser } from "../../../../test/fake-erp-api/seed";
import { resetFakeState } from "../../../../test/fake-erp-api/state";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";

import { SettingsPage } from "../settings-page";

import { restoreHoldersText } from "./skills-tab";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/settings",
  notFound: vi.fn(),
}));

// The workspace's today is 27 Nov 2026 (UTC). The fake's skills: Casting (4 people, 1 runs out soon), Final QC
// (3, 1 expired), Assembly (nobody, though a step requires it), Resin handling (no step), Printing (two steps),
// and Engraving, archived.
const NOW = Date.parse("2026-11-27T10:00:00Z");

let listed: string[] = [];
let posts: { key: string | null; body: unknown }[] = [];
let patches: unknown[] = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  resetFakeState();
  listed = [];
  posts = [];
  patches = [];
  server.events.on("request:start", ({ request }) => {
    const url = new URL(request.url);
    if (url.pathname !== "/skills" && !url.pathname.startsWith("/skills/")) return;
    if (request.method === "GET") listed.push(url.search);
    else {
      const key = request.headers.get("idempotency-key");
      void request
        .clone()
        .json()
        .then((body: unknown) => (request.method === "POST" ? posts.push({ key, body }) : patches.push(body)));
    }
  });
  setScreenWidth(1280);
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Renders Settings as `user` and opens Skills, once its panel is there. */
async function openSkills(user: FakeUser = STAFF) {
  renderAs(user, <SettingsPage />);
  await userEvent.click(await screen.findByRole("tab", { name: "Skills" }));
  return screen.findByRole("tabpanel", { name: "Skills" });
}

/** A skill's row, from its ⋯ button. */
const rowOf = (name: string) => screen.getByRole("button", { name: `More for ${name}` }).closest("tr")!;

/** Opens a row's ⋯ menu and picks an item. */
async function pick(name: string, item: string) {
  await userEvent.click(screen.getByRole("button", { name: `More for ${name}` }));
  await userEvent.click(await screen.findByRole("menuitem", { name: item }));
}

describe("SkillsTab", () => {
  it("lists the skills by name with erp-api's counts and the steps that require them", async () => {
    await openSkills();
    await screen.findByRole("button", { name: "More for Casting" });

    const names = screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell")[0]?.textContent);
    expect(names).toEqual(["Assembly", "Casting", "Final QC", "Plating", "Polishing", "Printing", "Resin handling"]);

    const [, people, running, required] = within(rowOf("Casting")).getAllByRole("cell");
    expect(people).toHaveTextContent("4");
    expect(running).toHaveTextContent("1 runs out soon");
    expect(required).toHaveTextContent("Casting · Cast metal parts");

    expect(within(rowOf("Final QC")).getByText("1 expired")).toBeInTheDocument();
    expect(within(rowOf("Final QC")).getByText("Final QC · Cast metal parts")).toBeInTheDocument();
    expect(within(rowOf("Printing")).getByText("Print · Printed parts")).toBeInTheDocument();
    expect(within(rowOf("Printing")).getByText("Print pattern · Cast metal parts")).toBeInTheDocument();
    expect(screen.getByText("Which step requires a skill is set in the workflow, under Production.")).toBeInTheDocument();
  });

  it("says when nobody holds a skill that a step requires, and when no step requires one", async () => {
    await openSkills();
    await screen.findByRole("button", { name: "More for Assembly" });

    expect(within(rowOf("Assembly")).getByText("Nobody holds it, so only the owner can work this step.")).toBeInTheDocument();
    expect(within(rowOf("Assembly")).getByText("Assembly · Assemblies")).toBeInTheDocument();
    expect(within(rowOf("Casting")).queryByText(/Nobody holds it/)).not.toBeInTheDocument();
    expect(within(rowOf("Resin handling")).getByText("No step yet")).toBeInTheDocument();
  });

  it("moves the steps under the name at 768 and puts the counts under it on a phone", async () => {
    setScreenWidth(768);
    const { unmount } = renderAs(STAFF, <SettingsPage />);
    await userEvent.click(await screen.findByRole("tab", { name: "Skills" }));
    await screen.findByRole("button", { name: "More for Casting" });
    expect(screen.queryByRole("columnheader", { name: "Required by" })).not.toBeInTheDocument();
    expect(within(rowOf("Casting")).getByText("Casting · Cast metal parts")).toBeInTheDocument();
    unmount();

    setScreenWidth(375);
    await openSkills();
    await screen.findByRole("button", { name: "More for Casting" });
    expect(within(rowOf("Casting")).getByText("4 people")).toBeInTheDocument();
    expect(within(rowOf("Casting")).getByText("1 runs out soon")).toBeInTheDocument();
    expect(within(rowOf("Assembly")).getByText("only the owner can work Assembly")).toBeInTheDocument();
  });

  it("asks for archived skills with Show archived, marks Engraving Archived and offers Restore", async () => {
    await openSkills();
    await screen.findByRole("button", { name: "More for Casting" });
    expect(screen.queryByText("Engraving")).not.toBeInTheDocument();
    expect(listed.every((search) => !search.includes("include_archived"))).toBe(true);

    const toggle = screen.getByRole("switch", { name: "Show archived" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "true");

    expect(await screen.findByRole("button", { name: "More for Engraving" })).toBeInTheDocument();
    expect(listed.some((search) => search.includes("include_archived=true"))).toBe(true);
    expect(within(rowOf("Engraving")).getByText("Archived")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "More for Engraving" }));
    expect(await screen.findByRole("menuitem", { name: "Restore" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Rename" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Archive" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("menuitem", { name: "Restore" }));
    await waitFor(() => expect(patches).toEqual([{ archived: false }]));
    // It's no longer marked Archived.
    await waitFor(() => expect(within(rowOf("Engraving")).queryByText("Archived")).not.toBeInTheDocument());
  });

  it.each([1280, 768, 375])(
    "says an archived skill's holders get it back on restore, with no running-out counts, at %i px",
    async (width) => {
      setScreenWidth(width);
      await openSkills();
      await screen.findByRole("button", { name: "More for Casting" });
      await userEvent.click(screen.getByRole("switch", { name: "Show archived" }));
      await screen.findByRole("button", { name: "More for Engraving" });

      // The fake's Engraving is archived and still held by two people. They get it back on restore.
      const engraving = rowOf("Engraving");
      expect(within(engraving).getByText("2 get it back on restore")).toBeInTheDocument();
      expect(within(engraving).queryByText(/runs out soon|expired/)).not.toBeInTheDocument();
      expect(within(engraving).queryByText("2 people")).not.toBeInTheDocument();
      // An active row is unchanged.
      expect(within(rowOf("Casting")).queryByText(/get it back on restore/)).not.toBeInTheDocument();
    },
  );

  it("words an archived skill's holder count for one and for nobody", () => {
    expect(restoreHoldersText(1)).toBe("1 gets it back on restore");
    expect(restoreHoldersText(0)).toBe("Nobody holds it");
    expect(restoreHoldersText(3)).toBe("3 get it back on restore");
  });

  it("says when the skills can't be loaded", async () => {
    server.use(http.get(`${FAKE_API_URL}/skills`, () => HttpResponse.json({ type: "about:blank", title: "Error", status: 500 }, { status: 500 })));
    await openSkills();
    expect(await screen.findByText("Skills couldn't be loaded.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

describe("Add skill and Rename", () => {
  it("adds Stone setting with an Idempotency-Key, closes and lists it", async () => {
    await openSkills();
    await screen.findByRole("button", { name: "More for Casting" });

    await userEvent.click(screen.getByRole("button", { name: "Add skill" }));
    const dialog = await screen.findByRole("dialog", { name: "Add skill" });
    expect(within(dialog).getByLabelText("Name")).toHaveAttribute("maxLength", "100");
    expect(within(dialog).getByText("Give it to people from their panel on Users, then require it on a step under Production.")).toBeInTheDocument();

    await userEvent.type(within(dialog).getByLabelText("Name"), "  Stone setting ");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add skill" }));

    expect(await screen.findByRole("button", { name: "More for Stone setting" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Add skill" })).not.toBeInTheDocument();
    expect(posts).toHaveLength(1);
    expect(posts[0]!.key).toEqual(expect.any(String));
    expect(posts[0]!.body).toEqual({ name: "Stone setting" });
  });

  it("says a name is taken as the other skill is written, for a new skill and for a rename", async () => {
    await openSkills();
    await screen.findByRole("button", { name: "More for Casting" });

    await userEvent.click(screen.getByRole("button", { name: "Add skill" }));
    const adding = await screen.findByRole("dialog", { name: "Add skill" });
    await userEvent.type(within(adding).getByLabelText("Name"), "casting");
    await userEvent.click(within(adding).getByRole("button", { name: "Add skill" }));
    expect(await within(adding).findByText("There's already a skill called Casting.")).toBeInTheDocument();
    expect(within(adding).getByLabelText("Name")).toHaveAttribute("aria-invalid", "true");
    await userEvent.click(within(adding).getByRole("button", { name: "Cancel" }));

    await pick("Printing", "Rename");
    const renaming = await screen.findByRole("dialog", { name: "Rename Printing" });
    const field = within(renaming).getByLabelText("Name");
    expect(field).toHaveValue("Printing");
    await userEvent.clear(field);
    await userEvent.type(field, "final qc");
    await userEvent.click(within(renaming).getByRole("button", { name: "Rename" }));
    expect(await within(renaming).findByText("There's already a skill called Final QC.")).toBeInTheDocument();
    // Nothing changed: close the dialog, which hides the page behind it, then look at the row.
    await userEvent.click(within(renaming).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // The one rename sent was refused with 409, so Printing keeps its name.
    expect(patches).toEqual([{ name: "final qc" }]);
    expect(screen.getByRole("button", { name: "More for Printing" })).toBeInTheDocument();
  });

  it("says the typed name when the clashing skill is an archived one that isn't shown", async () => {
    await openSkills();
    await screen.findByRole("button", { name: "More for Casting" });

    await userEvent.click(screen.getByRole("button", { name: "Add skill" }));
    const dialog = await screen.findByRole("dialog", { name: "Add skill" });
    await userEvent.type(within(dialog).getByLabelText("Name"), "ENGRAVING");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add skill" }));
    expect(await within(dialog).findByText("There's already a skill called ENGRAVING.")).toBeInTheDocument();
  });

  it("says the clashing archived skill as written once Show archived has shown it", async () => {
    await openSkills();
    await screen.findByRole("button", { name: "More for Casting" });
    await userEvent.click(screen.getByRole("switch", { name: "Show archived" }));
    await screen.findByRole("button", { name: "More for Engraving" });
    expect(within(rowOf("Engraving")).getByText("No step")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Add skill" }));
    const dialog = await screen.findByRole("dialog", { name: "Add skill" });
    await userEvent.type(within(dialog).getByLabelText("Name"), "ENGRAVING");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add skill" }));
    expect(await within(dialog).findByText("There's already a skill called Engraving.")).toBeInTheDocument();
  });

  it("renames a skill", async () => {
    await openSkills();
    await screen.findByRole("button", { name: "More for Casting" });

    await pick("Resin handling", "Rename");
    const dialog = await screen.findByRole("dialog", { name: "Rename Resin handling" });
    const field = within(dialog).getByLabelText("Name");
    await userEvent.clear(field);
    await userEvent.type(field, "Resin work");
    await userEvent.click(within(dialog).getByRole("button", { name: "Rename" }));

    expect(await screen.findByRole("button", { name: "More for Resin work" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "More for Resin handling" })).not.toBeInTheDocument();
    expect(patches).toEqual([{ name: "Resin work" }]);
  });

  it("asks for a name before sending", async () => {
    await openSkills();
    await screen.findByRole("button", { name: "More for Casting" });
    await userEvent.click(screen.getByRole("button", { name: "Add skill" }));
    const dialog = await screen.findByRole("dialog", { name: "Add skill" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Add skill" }));
    expect(await within(dialog).findByText("Enter a name.")).toBeInTheDocument();
    expect(posts).toHaveLength(0);
  });
});

describe("Archive", () => {
  it("names the step and the workflow that require the skill, then archives it", async () => {
    await openSkills();
    await screen.findByRole("button", { name: "More for Casting" });

    await pick("Casting", "Archive");
    const dialog = await screen.findByRole("alertdialog", { name: "Archive Casting?" });
    expect(within(dialog).getByText("These steps require it, so only the owner can work them until you restore it or change the step:")).toBeInTheDocument();
    expect(within(dialog).getByText("Casting")).toBeInTheDocument();
    expect(within(dialog).getByText("Cast metal parts")).toBeInTheDocument();
    expect(within(dialog).getByText("The 4 people who hold it keep it on record.")).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole("button", { name: "Archive" }));
    // The dialog closes once the request is done; only then is the page readable again.
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await waitFor(() => expect(patches).toEqual([{ archived: true }]));
    expect(screen.queryByRole("button", { name: "More for Casting" })).not.toBeInTheDocument();
  });

  it("says no step requires a skill that none does, and Keep it leaves it alone", async () => {
    await openSkills();
    await screen.findByRole("button", { name: "More for Casting" });

    await pick("Resin handling", "Archive");
    const dialog = await screen.findByRole("alertdialog", { name: "Archive Resin handling?" });
    expect(within(dialog).getByText("No step requires it. It leaves the list and can't be given to anyone until you restore it.")).toBeInTheDocument();
    expect(within(dialog).queryByText(/only the owner can work them/)).not.toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole("button", { name: "Keep it" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(patches).toHaveLength(0);
    expect(screen.getByRole("button", { name: "More for Resin handling" })).toBeInTheDocument();
  });
});

describe("Empty and read-only", () => {
  const noSkills = () => server.use(http.get(`${FAKE_API_URL}/skills`, () => HttpResponse.json({ data: [] })));

  it("explains what skills are for when there are none, with Add skill for someone who may", async () => {
    noSkills();
    const panel = await openSkills(STAFF);

    expect(await within(panel).findByText("No skills yet.")).toBeInTheDocument();
    expect(within(panel).getByText("Skills let you say who may work a step, like Casting or Final QC.")).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole("button", { name: "Add skill" }));
    expect(await screen.findByRole("dialog", { name: "Add skill" })).toBeInTheDocument();
  });

  it("has no Add skill, menus or Show archived for someone with user.read only", async () => {
    noSkills();
    const panel = await openSkills(PEOPLE_READER);
    expect(await within(panel).findByText("No skills yet.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add skill" })).not.toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });

  it("shows the list with no menus and no Show archived to someone with user.read only", async () => {
    const panel = await openSkills(PEOPLE_READER);
    await within(panel).findByText("Casting · Cast metal parts");

    // Casting (Bekim) and Polishing (Dren) both have one running out.
    expect(within(panel).getAllByText("1 runs out soon")).toHaveLength(2);
    const casting = screen.getByText("Casting · Cast metal parts").closest("tr")!;
    expect(within(casting).getByText("1 runs out soon")).toBeInTheDocument();
    expect(within(panel).getByText("1 expired")).toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^More for / })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add skill" })).not.toBeInTheDocument();
  });
});
