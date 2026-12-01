import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { UNSAVED_WORKFLOW_ID, WORKFLOW } from "../../../test/fake-erp-api/production";
import { CLERK, STAFF, WORKFLOW_READER } from "../../../test/fake-erp-api/seed";
import { setScreenWidth } from "../../../test/media";
import { renderAs } from "../../../test/render";

import { WorkflowPage } from "./workflow-page";

const navigation = vi.hoisted(() => ({ id: "", notFound: vi.fn() }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: navigation.id }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => `/workflows/${navigation.id}`,
  notFound: navigation.notFound,
}));

beforeEach(() => {
  navigation.id = WORKFLOW.id;
  navigation.notFound.mockReset();
  setScreenWidth(1280);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The outline's row button for a step: its name is the step's name followed by its second line. */
const row = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}\\b`) });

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
      expect(within(row(step)).getByText(step).className).toContain("truncate");
    }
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
      expect(stepRegion().queryByRole("button")).not.toBeInTheDocument();
      expect(stepRegion().queryByRole("group", { name: "Who does it" })).not.toBeInTheDocument();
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
});
