import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFECTS, UNSAVED_WORKFLOW_ID, WORKFLOW } from "../../../test/fake-erp-api/production";
import { CLERK, FAKE_API_URL, STAFF, WORKFLOW_READER } from "../../../test/fake-erp-api/seed";
import { fakeState } from "../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../test/media";
import { server } from "../../../test/msw";
import { renderAs } from "../../../test/render";

import { WorkflowPage } from "./workflow-page";

const navigation = vi.hoisted(() => ({ id: "", notFound: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: navigation.id }),
  useRouter: () => ({ push: navigation.push, replace: vi.fn() }),
  usePathname: () => `/workflows/${navigation.id}`,
  notFound: navigation.notFound,
}));

beforeEach(() => {
  navigation.id = WORKFLOW.id;
  navigation.notFound.mockReset();
  navigation.push.mockReset();
  setScreenWidth(1280);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The outline's row button for a step: its name is the step's name followed by its second line. */
// A step's row in the outline; the panel can have buttons that start with the step's name too ("Finish SOP.pdf").
const row = (name: string) => within(screen.getByRole("region", { name: "Steps" })).getByRole("button", { name: new RegExp(`^${name}\\b`) });

describe("WorkflowPage", () => {
  it("shows the workflow's name, its version and what uses it, with the first step open beside the outline", async () => {
    renderAs(STAFF, <WorkflowPage />);
    expect(await screen.findByRole("heading", { level: 1, name: "Standard production" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText(/^Version 1 · saved \d{1,2} \w{3} · Used by Printed parts$/)).toBeInTheDocument();

    const steps = within(screen.getByRole("region", { name: "Steps" }));
    expect(steps.getAllByRole("listitem")).toHaveLength(4);
    expect(row("Print")).toHaveTextContent("In-house · Runs when priced");
    expect(row("Print")).not.toHaveTextContent("Partner paid here");
    expect(row("Finish")).toHaveTextContent("Partner · Runs when priced · Partner paid here");
    expect(row("Final QC")).toHaveTextContent("In-house · Always runs");

    expect(row("Print")).toHaveAttribute("aria-current", "true");
    expect(row("Finish")).not.toHaveAttribute("aria-current");
    expect(within(screen.getByRole("region", { name: "Step" })).getByRole("heading", { name: "Print" })).toBeInTheDocument();
  });

  it("opens the step that is clicked", async () => {
    renderAs(STAFF, <WorkflowPage />);
    await screen.findByRole("heading", { level: 1, name: "Standard production" });
    await userEvent.click(row("Final QC"));
    expect(row("Final QC")).toHaveAttribute("aria-current", "true");
    expect(row("Print")).not.toHaveAttribute("aria-current");
    expect(within(screen.getByRole("region", { name: "Step" })).getByRole("heading", { name: "Final QC" })).toBeInTheDocument();
  });

  it("lets a long name wrap in the title and keeps every row to its own line", async () => {
    renderAs(STAFF, <WorkflowPage />);
    await screen.findByRole("heading", { level: 1, name: "Standard production" });
    const long = "W".repeat(200);
    await userEvent.click(screen.getByRole("button", { name: "Rename workflow" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename workflow" });
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.click(name);
    await userEvent.paste(long);
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    const title = await screen.findByRole("heading", { level: 1, name: long });
    expect(title.className).toContain("[overflow-wrap:anywhere]");
    for (const step of ["Print", "Finish", "Final QC", "Packing"]) {
      expect(within(row(step)).getByText(step).className).toContain("truncate");    }
  });

  it("renames the workflow from the title row", async () => {
    renderAs(STAFF, <WorkflowPage />);
    await screen.findByRole("heading", { level: 1, name: "Standard production" });
    await userEvent.click(screen.getByRole("button", { name: "Rename workflow" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename workflow" });
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("Standard production");
    // Its own name is never "taken"; another workflow's is, as a warning only.
    expect(within(dialog).queryByText(/There's already a workflow/)).not.toBeInTheDocument();
    await userEvent.clear(name);
    await userEvent.type(name, "Cast metal parts");
    expect(await within(dialog).findByText("There's already a workflow called Cast metal parts. You can still use the name.")).toBeInTheDocument();
    await userEvent.clear(name);
    await userEvent.type(name, "Printing");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Printing" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("says a workflow with no version has no steps, and what to do about it", async () => {
    navigation.id = UNSAVED_WORKFLOW_ID;
    renderAs(STAFF, <WorkflowPage />);
    expect(await screen.findByRole("heading", { level: 1, name: "Cast metal parts" })).toBeInTheDocument();
    expect(screen.getByText("Not saved yet · Not used yet")).toBeInTheDocument();
    expect(screen.getByText("No steps yet")).toBeInTheDocument();
    expect(screen.getByText("Add the steps, in order. You can drag them around after.")).toBeInTheDocument();
    expect(screen.getByText("Pick a step on the left to see what it carries.")).toBeInTheDocument();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
  });

  it("gives someone who can only read no Rename and no handles", async () => {
    renderAs(WORKFLOW_READER, <WorkflowPage />);
    expect(await screen.findByRole("heading", { level: 1, name: "Standard production" })).toBeInTheDocument();
    expect(row("Print")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Rename workflow" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Drag / })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add step" })).not.toBeInTheDocument();
    expect(navigation.notFound).not.toHaveBeenCalled();
  });

  it("shows a handle on every row for someone who can edit", async () => {
    renderAs(STAFF, <WorkflowPage />);
    await screen.findByRole("heading", { level: 1, name: "Standard production" });
    expect(screen.getAllByRole("button", { name: /^Drag / })).toHaveLength(4);
  });

  it("is not found for an id that isn't a workflow", async () => {
    navigation.id = "00000000-0000-4000-8000-000000000000";
    renderAs(STAFF, <WorkflowPage />);
    await waitFor(() => expect(navigation.notFound).toHaveBeenCalled());
  });

  it("is not found without workflow.read", async () => {
    renderAs(CLERK, <WorkflowPage />);
    await waitFor(() => expect(navigation.notFound).toHaveBeenCalled());
  });

  describe("changing steps", () => {
    const stepRegion = () => within(screen.getByRole("region", { name: "Step" }));
    const outline = () => within(screen.getByRole("region", { name: "Steps" }));
    /** The steps' names in the order the outline shows them. */
    const order = () => outline().getAllByRole("listitem").map((item) => item.querySelector("[title]")?.getAttribute("title"));

    async function open() {
      renderAs(STAFF, <WorkflowPage />);
      await screen.findByRole("heading", { level: 1, name: "Standard production" });
    }

    it("moves Finish down: it says Moved, Final QC says Fix and explains, and the undo restores the order", async () => {
      await open();
      await userEvent.click(row("Finish"));
      await userEvent.click(screen.getByRole("button", { name: "Move down" }));

      expect(order()).toEqual(["Print", "Final QC", "Finish", "Packing"]);
      expect(row("Finish")).toHaveTextContent("Moved");
      expect(row("Finish")).toHaveAttribute("aria-current", "true");
      expect(row("Final QC")).toHaveTextContent("Fix");

      await userEvent.click(row("Final QC"));
      expect(stepRegion().getByText("Porosity goes back to Finish, which now comes after it.")).toBeInTheDocument();
      await userEvent.click(stepRegion().getByRole("button", { name: "Undo the move" }));

      expect(order()).toEqual(["Print", "Finish", "Final QC", "Packing"]);
      expect(row("Final QC")).not.toHaveTextContent("Fix");
      expect(row("Finish")).not.toHaveTextContent("Moved");
      expect(screen.queryByText(/which now comes after it/)).not.toBeInTheDocument();
    });

    it("keeps focus on the moved step's Move down button", async () => {
      await open();
      await userEvent.click(row("Finish"));
      await userEvent.click(screen.getByRole("button", { name: "Move down" }));
      expect(screen.getByRole("button", { name: "Move down" })).toHaveFocus();
    });

    it("moves focus to Move up when a step reaches the end, and to Move down when it reaches the start", async () => {
      await open();
      await userEvent.click(row("Final QC"));
      await userEvent.click(screen.getByRole("button", { name: "Move down" }));
      expect(order()).toEqual(["Print", "Finish", "Packing", "Final QC"]);
      expect(screen.getByRole("button", { name: "Move down" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Move up" })).toHaveFocus();

      await userEvent.click(row("Finish"));
      await userEvent.click(screen.getByRole("button", { name: "Move up" }));
      expect(order()).toEqual(["Finish", "Print", "Packing", "Final QC"]);
      expect(screen.getByRole("button", { name: "Move up" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Move down" })).toHaveFocus();
    });

    it("puts focus on the step that opens after a removal", async () => {
      await open();
      await userEvent.click(row("Finish"));
      await userEvent.click(screen.getByRole("button", { name: "Remove" }));
      expect(row("Final QC")).toHaveAttribute("aria-current", "true");
      expect(screen.getByRole("region", { name: "Step" }).firstElementChild).toHaveFocus();
    });

    it("disables Move up on the first step and Move down on the last", async () => {
      await open();
      expect(screen.getByRole("button", { name: "Move up" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Move down" })).toBeEnabled();
      await userEvent.click(row("Packing"));
      expect(screen.getByRole("button", { name: "Move down" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Move up" })).toBeEnabled();
    });

    it("stops a partner step becoming in-house while partners are paid there, and undoes the switch", async () => {
      await open();
      await userEvent.click(row("Finish"));
      await userEvent.click(within(screen.getByRole("group", { name: "Who does it" })).getByRole("button", { name: "In-house" }));

      expect(stepRegion().getByText("Partners are paid when Finish passes, so it has to stay a partner step.")).toBeInTheDocument();
      expect(row("Finish")).toHaveTextContent("In-house");
      expect(row("Finish")).toHaveTextContent("Fix");
      await userEvent.click(stepRegion().getByRole("button", { name: "Undo the switch" }));

      expect(row("Finish")).toHaveTextContent("Partner · Runs when priced · Partner paid here");
      expect(row("Finish")).not.toHaveTextContent("Fix");
    });

    it("says the payout step is gone above the outline when it is removed, and undoes the removal from there", async () => {
      await open();
      await userEvent.click(row("Finish"));
      await userEvent.click(screen.getByRole("button", { name: "Remove" }));

      expect(order()).toEqual(["Print", "Final QC", "Packing"]);
      // The step that took its place opens, and carries its own problem.
      expect(row("Final QC")).toHaveAttribute("aria-current", "true");
      expect(stepRegion().getByText("Porosity goes back to Finish, which isn't in the workflow anymore.")).toBeInTheDocument();
      expect(outline().getByText("Partners were paid when Finish passed, and it’s gone from the workflow.")).toBeInTheDocument();

      await userEvent.click(outline().getByRole("button", { name: "Undo the removal" }));
      expect(order()).toEqual(["Print", "Finish", "Final QC", "Packing"]);
      expect(screen.queryByText(/gone from the workflow/)).not.toBeInTheDocument();
      expect(row("Finish")).toHaveTextContent("Partner paid here");
    });

    it("renames a step in the outline and its panel only", async () => {
      await open();
      await userEvent.click(row("Packing"));
      await userEvent.click(screen.getByRole("button", { name: "Rename" }));
      const dialog = await screen.findByRole("dialog", { name: "Rename step" });
      const name = within(dialog).getByRole("textbox", { name: "Name" });
      await userEvent.clear(name);
      await userEvent.type(name, "Boxing");
      await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

      expect(await screen.findByRole("button", { name: /^Boxing\b/ })).toBeInTheDocument();
      expect(order()).toEqual(["Print", "Finish", "Final QC", "Boxing"]);
      expect(stepRegion().getByRole("heading", { name: "Boxing" })).toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 1, name: "Standard production" })).toBeInTheDocument();
    });

    it("moves a step with the keyboard alone: Space on its handle, an arrow, Space", async () => {
      // jsdom measures every box as empty, so give each row a place of its own for the drag to jump between.
      const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        const item = this.closest("li");
        const at = item?.parentElement ? [...item.parentElement.children].indexOf(item) : 0;
        const top = at * 60;
        return { x: 0, y: top, top, bottom: top + 56, left: 0, right: 400, width: 400, height: 56, toJSON: () => ({}) };
      });
      try {
        await open();
        act(() => screen.getByRole("button", { name: "Drag Finish" }).focus());
        await userEvent.keyboard(" ");
        // What is heard goes by the steps' names and places, never their keys.
        expect(await screen.findByText("Picked up Finish, step 2 of 4.")).toBeInTheDocument();
        await userEvent.keyboard("{ArrowDown}");
        expect(await screen.findByText("Finish is over Final QC, step 3.")).toBeInTheDocument();
        await userEvent.keyboard(" ");
        expect(await screen.findByText("Finish moved to step 3.")).toBeInTheDocument();
        await waitFor(() => expect(order()).toEqual(["Print", "Final QC", "Finish", "Packing"]));
      } finally {
        rect.mockRestore();
      }
    });

    it("gives someone who can only read the step in words, with no buttons", async () => {
      renderAs(WORKFLOW_READER, <WorkflowPage />);
      await screen.findByRole("heading", { level: 1, name: "Standard production" });
      await userEvent.click(row("Finish"));
      expect(stepRegion().getByText("Partner")).toBeInTheDocument();
      // Reading is allowed: the saved how-to still opens. Nothing changes the workflow.
      expect(stepRegion().getAllByRole("button").map((button) => button.textContent)).toEqual(["Finish SOP.pdf"]);
      expect(stepRegion().queryByRole("button", { name: "Pay here" })).not.toBeInTheDocument();
      expect(stepRegion().queryByRole("group", { name: "Who does it" })).not.toBeInTheDocument();
    });
  });

  describe("editing one section at a time", () => {
    const sectionOf = (name: string) => within(screen.getByRole("region", { name }));
    const edit = (name: string) => sectionOf(name).getByRole("button", { name: "Edit" });

    async function open() {
      renderAs(STAFF, <WorkflowPage />);
      await screen.findByRole("heading", { level: 1, name: "Standard production" });
    }

    async function renamePacking() {
      await userEvent.click(row("Packing"));
      await userEvent.click(screen.getByRole("button", { name: "Rename" }));
      const dialog = await screen.findByRole("dialog", { name: "Rename step" });
      const name = within(dialog).getByRole("textbox", { name: "Name" });
      await userEvent.clear(name);
      await userEvent.type(name, "Boxing");
      await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
      await screen.findByRole("button", { name: /^Boxing\b/ });
    }

    it("shows a partner step's five sections, Edit on all but Who may do it, and waits while one is open", async () => {
      await open();
      await renamePacking();
      await userEvent.click(row("Finish"));
      for (const title of ["Checks", "When a piece fails", "Photos, comments and sampling", "Who may do it", "Customer and timing"]) {
        expect(screen.getByRole("region", { name: title })).toBeInTheDocument();
      }
      expect(sectionOf("Who may do it").queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
      for (const title of ["Checks", "When a piece fails", "Photos, comments and sampling", "Customer and timing"]) expect(edit(title)).toBeEnabled();

      await userEvent.click(edit("Checks"));
      const checks = sectionOf("Checks");
      expect(checks.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
      expect(checks.getByRole("button", { name: "Done" })).toBeInTheDocument();
      for (const title of ["When a piece fails", "Photos, comments and sampling", "Customer and timing"]) expect(edit(title)).toBeDisabled();
      expect(screen.getByRole("button", { name: "Move up" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Remove" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Add step" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Drag Print" })).toBeDisabled();
      // The save bar's copy is the one announced; the outline's is visual only.
      const bar = within(screen.getByRole("region", { name: "Unsaved changes" }));
      expect(bar.getByText("Finish editing Checks first.")).toBeInTheDocument();
      const note = within(screen.getByRole("region", { name: "Steps" })).getByText("Finish editing Checks first.");
      expect(note).toHaveAttribute("aria-hidden", "true");
      expect(screen.getAllByText("Finish editing Checks first.")).toHaveLength(2);
      expect(screen.getByRole("button", { name: "Save as version 2" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Discard" })).toBeDisabled();
    });

    it("lists the changes in words for a screen reader", async () => {
      await open();
      await renamePacking();
      expect(within(screen.getByRole("list", { name: "Changes" })).getByText("Boxing: renamed")).toBeInTheDocument();
    });

    it("puts the read view back on Cancel and adds nothing to the draft", async () => {
      await open();
      await userEvent.click(row("Finish"));
      await userEvent.click(edit("Checks"));
      await userEvent.click(sectionOf("Checks").getByRole("button", { name: "Cancel" }));

      expect(sectionOf("Checks").getByText("Surface smooth")).toBeInTheDocument();
      expect(edit("Checks")).toHaveFocus();
      expect(screen.queryByRole("region", { name: "Unsaved changes" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Add step" })).toBeEnabled();
    });

    it("asks before another step is opened, keeps the form on Keep editing and drops it on Stop editing", async () => {
      await open();
      await userEvent.click(row("Finish"));
      await userEvent.click(edit("Checks"));

      await userEvent.click(row("Print"));
      const ask = await screen.findByRole("dialog", { name: "Stop editing Checks?" });
      expect(within(ask).getByText("What you typed in Checks will be lost. Your other changes stay.")).toBeInTheDocument();
      await userEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(row("Finish")).toHaveAttribute("aria-current", "true");
      expect(sectionOf("Checks").getByRole("button", { name: "Done" })).toBeInTheDocument();

      await userEvent.click(row("Print"));
      await userEvent.click(within(await screen.findByRole("dialog", { name: "Stop editing Checks?" })).getByRole("button", { name: "Stop editing" }));
      await waitFor(() => expect(row("Print")).toHaveAttribute("aria-current", "true"));
      expect(screen.queryByRole("button", { name: "Done" })).not.toBeInTheDocument();
      expect(screen.queryByText("Finish editing Checks first.")).not.toBeInTheDocument();
      expect(within(screen.getByRole("region", { name: "Step" })).getByRole("heading", { name: "Print" })).toBeInTheDocument();
    });

    it("shows erp-api's refusal under the section it names, and the step's row says Fix", async () => {
      server.use(
        http.put(`${FAKE_API_URL}/workflow/workflows/:id/steps`, () =>
          HttpResponse.json(
            {
              type: "urn:problem:validation",
              title: "Validation failed",
              status: 400,
              errors: [{ path: "steps.2.checklist.0.label", message: "Label is too long" }],
            },
            { status: 400 },
          ),
        ),
      );
      await open();
      await renamePacking();
      await userEvent.click(screen.getByRole("button", { name: "Save as version 2" }));

      await userEvent.click(row("Final QC"));
      expect(await sectionOf("Checks").findByText("Label is too long")).toBeInTheDocument();
      expect(sectionOf("When a piece fails").queryByText("Label is too long")).not.toBeInTheDocument();
      expect(row("Final QC")).toHaveTextContent("Fix");
      // It stays read only until someone presses Edit.
      expect(edit("Checks")).toBeEnabled();
    });

    it("opens the first refused step when it isn't the one on screen, with its message under the section", async () => {
      server.use(
        http.put(`${FAKE_API_URL}/workflow/workflows/:id/steps`, () =>
          HttpResponse.json(
            {
              type: "urn:problem:validation",
              title: "Validation failed",
              status: 400,
              errors: [
                { path: "steps.2.checklist.0.label", message: "Label is too long" },
                { path: "steps.1.fail.min_photos", message: "Too many photos" },
              ],
            },
            { status: 400 },
          ),
        ),
      );
      await open();
      await renamePacking();
      expect(row("Boxing")).toHaveAttribute("aria-current", "true");
      await userEvent.click(screen.getByRole("button", { name: "Save as version 2" }));

      // Nothing was clicked: the first refused step in the outline's order (Finish, at place 1) opens by itself.
      await waitFor(() => expect(row("Finish")).toHaveAttribute("aria-current", "true"));
      expect(row("Boxing")).not.toHaveAttribute("aria-current");
      expect(within(screen.getByRole("region", { name: "Step" })).getByRole("heading", { name: "Finish" })).toBeInTheDocument();
      expect(await sectionOf("Photos, comments and sampling").findByText("Too many photos")).toBeInTheDocument();
      expect(edit("Photos, comments and sampling")).toBeEnabled();
    });

    it("clears the refusal of the step that was edited and leaves the other steps' refusals", async () => {
      server.use(
        http.put(`${FAKE_API_URL}/workflow/workflows/:id/steps`, () =>
          HttpResponse.json(
            {
              type: "urn:problem:validation",
              title: "Validation failed",
              status: 400,
              errors: [
                { path: "steps.2.checklist.0.label", message: "Label is too long" },
                { path: "steps.1.fail.min_photos", message: "Too many photos" },
              ],
            },
            { status: 400 },
          ),
        ),
      );
      await open();
      await renamePacking();
      await userEvent.click(screen.getByRole("button", { name: "Save as version 2" }));
      await waitFor(() => expect(row("Finish")).toHaveAttribute("aria-current", "true"));
      expect(row("Finish")).toHaveTextContent("Fix");
      expect(row("Final QC")).toHaveTextContent("Fix");

      // Finish is the open step: renaming it fixes what was refused about it, and nothing else.
      await userEvent.click(screen.getByRole("button", { name: "Rename" }));
      const dialog = await screen.findByRole("dialog", { name: "Rename step" });
      const name = within(dialog).getByRole("textbox", { name: "Name" });
      await userEvent.clear(name);
      await userEvent.type(name, "Polish");
      await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

      await screen.findByRole("button", { name: /^Polish\b/ });
      expect(row("Polish")).not.toHaveTextContent("Fix");
      expect(screen.queryByText("Too many photos")).not.toBeInTheDocument();
      expect(row("Final QC")).toHaveTextContent("Fix");
      await userEvent.click(row("Final QC"));
      expect(await sectionOf("Checks").findByText("Label is too long")).toBeInTheDocument();
    });

    it("asks before the Workflows link is followed while a section is open, and keeps the form on Keep editing", async () => {
      await open();
      await userEvent.click(row("Finish"));
      await userEvent.click(edit("Checks"));

      await userEvent.click(screen.getByRole("link", { name: "Workflows" }));
      const ask = await screen.findByRole("dialog", { name: "Stop editing Checks?" });
      expect(within(ask).getByText("What you typed in Checks will be lost. Your other changes stay.")).toBeInTheDocument();
      expect(navigation.push).not.toHaveBeenCalled();
      await userEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));

      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(sectionOf("Checks").getByRole("button", { name: "Done" })).toBeInTheDocument();
      expect(navigation.push).not.toHaveBeenCalled();

      await userEvent.click(screen.getByRole("link", { name: "Workflows" }));
      await userEvent.click(within(await screen.findByRole("dialog", { name: "Stop editing Checks?" })).getByRole("button", { name: "Stop editing" }));
      await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/workflows"));
    });

    it("opens When a piece fails from the broken rule's Fix button", async () => {
      await open();
      await userEvent.click(row("Finish"));
      await userEvent.click(screen.getByRole("button", { name: "Move down" }));
      await userEvent.click(row("Final QC"));

      await userEvent.click(within(screen.getByRole("region", { name: "Step" })).getByRole("button", { name: "Fix in When a piece fails" }));
      const failing = sectionOf("When a piece fails");
      expect(failing.getByRole("button", { name: "Done" })).toBeInTheDocument();
      expect(within(screen.getByRole("region", { name: "Unsaved changes" })).getByText("Finish editing When a piece fails first.")).toBeInTheDocument();
    });

    it("gives someone who can only read no Edit anywhere", async () => {
      renderAs(WORKFLOW_READER, <WorkflowPage />);
      await screen.findByRole("heading", { level: 1, name: "Standard production" });
      await userEvent.click(row("Finish"));
      expect(screen.getByRole("region", { name: "Checks" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    });
  });

  it("opens a step in a sheet over the outline at 768 and gives focus back to its row on Esc", async () => {
    setScreenWidth(768);
    renderAs(STAFF, <WorkflowPage />);
    await screen.findByRole("heading", { level: 1, name: "Standard production" });
    expect(screen.queryByRole("region", { name: "Step" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await userEvent.click(row("Final QC"));
    const sheet = await screen.findByRole("dialog", { name: "Final QC" });
    expect(within(sheet).getByRole("heading", { name: "Final QC" })).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(row("Final QC")).toHaveFocus());
  });

  it("closes only the open section on Esc in the sheet at 768, without asking, then closes the sheet on the next Esc", async () => {
    setScreenWidth(768);
    renderAs(STAFF, <WorkflowPage />);
    await screen.findByRole("heading", { level: 1, name: "Standard production" });
    await userEvent.click(row("Finish"));
    const sheet = await screen.findByRole("dialog", { name: "Finish" });
    const checks = () => within(within(sheet).getByRole("region", { name: "Checks" }));
    await userEvent.click(checks().getByRole("button", { name: "Edit" }));
    expect(checks().getByRole("button", { name: "Done" })).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(checks().queryByRole("button", { name: "Done" })).not.toBeInTheDocument());
    expect(screen.getByRole("dialog", { name: "Finish" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Stop editing Checks?" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Unsaved changes" })).not.toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});

describe("adding a step with its usual settings", () => {
  it("says a turned-off defect wasn't added, and Undo takes the step and the note away", async () => {
    const defectOf = (key: string) => DEFECTS.find((defect) => defect.key === key)!.defect_id;
    const types = fakeState().workflows.stepTypes();
    if (!types.ok) throw new Error("the fake has no step types");
    const polishing = types.body.data.find((type) => type.name === "Polishing")!;
    // erp-api refuses naming a turned-off defect, so Porosity joins Polishing's usual settings while it is on, then is turned off.
    const put = fakeState().workflows.replaceStepType(polishing.id, {
      name: "Polishing",
      done_by: "workspace",
      expected_minutes: "12",
      checklist: [{ key: "surface_smooth", label: "Surface smooth", kind: "yes_no", required: true, passing_answer: true }],
      defects: [
        { defect_id: defectOf("scratch"), outcome: "rework", rework_to_step_type_id: null },
        { defect_id: defectOf("porosity"), outcome: "rework", rework_to_step_type_id: null },
      ],
    });
    expect(put.ok).toBe(true);
    expect(fakeState().workflows.updateDefect(defectOf("porosity"), { active: false }).ok).toBe(true);

    renderAs(STAFF, <WorkflowPage />);
    await screen.findByRole("heading", { level: 1, name: "Standard production" });
    await userEvent.click(screen.getByRole("button", { name: "Add step" }));
    const form = await screen.findByRole("dialog", { name: "Add a step" });
    await userEvent.type(within(form).getByRole("combobox", { name: "Step" }), "pol");
    await userEvent.click(await within(form).findByRole("option", { name: /Polishing/ }));
    await userEvent.click(within(form).getByRole("button", { name: "Add step" }));

    const note = await screen.findByRole("status", { name: "What couldn't be added" });
    expect(within(note).getByText("Porosity is turned off, so it wasn't added.")).toBeInTheDocument();
    const fails = within(screen.getByRole("region", { name: "When a piece fails" }));
    expect(fails.getByText("Scratch")).toBeInTheDocument();
    expect(fails.queryByText("Porosity")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.queryByRole("button", { name: /^Polishing\b/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Porosity is turned off, so it wasn't added.")).not.toBeInTheDocument();
  });

  it("reads the step type's settings again when the step is added a second time after Undo", async () => {
    const types = fakeState().workflows.stepTypes();
    if (!types.ok) throw new Error("the fake has no step types");
    const polishing = types.body.data.find((type) => type.name === "Polishing")!;
    const settings = (minutes: string) => ({
      name: "Polishing",
      done_by: "workspace" as const,
      expected_minutes: minutes,
      checklist: [{ key: "surface_smooth", label: "Surface smooth", kind: "yes_no" as const, required: true, passing_answer: true }],
      defects: [],
    });
    expect(fakeState().workflows.replaceStepType(polishing.id, settings("12")).ok).toBe(true);

    renderAs(STAFF, <WorkflowPage />);
    await screen.findByRole("heading", { level: 1, name: "Standard production" });
    async function addPolishing() {
      await userEvent.click(screen.getByRole("button", { name: "Add step" }));
      const form = await screen.findByRole("dialog", { name: "Add a step" });
      await userEvent.type(within(form).getByRole("combobox", { name: "Step" }), "pol");
      await userEvent.click(await within(form).findByRole("option", { name: /Polishing/ }));
      await userEvent.click(within(form).getByRole("button", { name: "Add step" }));
    }

    await addPolishing();
    expect(await screen.findByText("12 minutes a piece")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.queryByRole("button", { name: /^Polishing\b/ })).not.toBeInTheDocument();

    expect(fakeState().workflows.replaceStepType(polishing.id, settings("20")).ok).toBe(true);
    await addPolishing();
    expect(await screen.findByText("20 minutes a piece")).toBeInTheDocument();
    expect(screen.queryByText("12 minutes a piece")).not.toBeInTheDocument();
  });
});
