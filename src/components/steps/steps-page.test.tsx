import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { leaveArrivalNote, resetArrivalNotes } from "@/lib/navigation/arrival-note";
import { useStepTypes } from "@/lib/workflows/queries";

import { CLERK, FAKE_API_URL, PRICING_EDITOR, STAFF, WORKFLOW_EDITOR, WORKFLOW_READER } from "../../../test/fake-erp-api/seed";
import { fakeState } from "../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../test/media";
import { server } from "../../../test/msw";
import { renderAs } from "../../../test/render";

import { StepsPage } from "./steps-page";

const navigation = vi.hoisted(() => ({ notFound: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: vi.fn() }),
  usePathname: () => "/steps",
  notFound: navigation.notFound,
}));

beforeEach(() => {
  navigation.notFound.mockReset();
  navigation.push.mockReset();
  setScreenWidth(1280);
});
afterEach(() => {
  resetArrivalNotes();
  vi.unstubAllGlobals();
});

const FAILED = (status: number) => HttpResponse.json({ type: "about:blank", title: "Error", status }, { status });

const menuOf = (name: string) => screen.getByRole("button", { name: `More for ${name}` });
const rowOf = (name: string) => menuOf(name).closest("tr")!;
const nameButton = (name: string) => screen.getByRole("button", { name });
const status = () => screen.getByRole("combobox", { name: "Status" });

async function pick(name: string, item: string) {
  await userEvent.click(menuOf(name));
  await userEvent.click(await screen.findByRole("menuitem", { name: item }));
}

async function showSteps() {
  renderAs(STAFF, <StepsPage />);
  await screen.findByRole("button", { name: "More for Final QC" });
}

/** Lists the step types the Add step picker would offer, from the same cache the list writes to. */
function Pickable() {
  const types = useStepTypes(true);
  return (
    <ul aria-label="Pickable">
      {types.data?.map((type) => (
        <li key={type.id}>{type.name}</li>
      ))}
    </ul>
  );
}

describe("StepsPage", () => {
  it("shows the heading, the New step button and every column from 1024px", async () => {
    await showSteps();
    expect(screen.getByRole("heading", { level: 1, name: "Steps" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New step" })).toBeInTheDocument();
    for (const name of ["Step", "Who usually", "Checks", "Defects", "How-to", "Used in", "Priced", "Status"]) {
      expect(screen.getByRole("columnheader", { name })).toBeInTheDocument();
    }
    expect(screen.getByText("5 steps")).toBeInTheDocument();

    const polishing = within(rowOf("Polishing"));
    expect(polishing.getByText("In-house")).toBeInTheDocument();
    expect(polishing.getByText("Nothing yet")).toBeInTheDocument();
    const final = within(rowOf("Final QC"));
    expect(final.getByText("A partner")).toBeInTheDocument();
    expect(final.getByText("Standard production")).toBeInTheDocument();
    expect(final.getByText("Not priced")).toBeInTheDocument();
    expect(final.getByText("Active")).toBeInTheDocument();
  });

  it("opens a step's panel from its name, and from anywhere else on its row", async () => {
    await showSteps();
    await userEvent.click(nameButton("Polishing"));
    expect(await screen.findByRole("heading", { level: 2, name: "Polishing" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Polishing"));

    await userEvent.click(within(rowOf("Final QC")).getByText("Standard production"));
    expect(await screen.findByRole("heading", { level: 2, name: "Final QC" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: /^Discard/ })).not.toBeInTheDocument();
  });

  it("opens an empty panel from New step", async () => {
    await showSteps();
    await userEvent.click(screen.getByRole("button", { name: "New step" }));
    expect(await screen.findByRole("heading", { level: 2, name: "New step" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("");
    expect(screen.getByRole("button", { name: "Create step" })).toBeInTheDocument();
  });

  it("keeps the address when a panel opens, and starts afresh with none", async () => {
    const address = window.location.href;
    const { unmount } = renderAs(STAFF, <StepsPage />);
    await screen.findByRole("button", { name: "More for Final QC" });
    expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
    await userEvent.click(nameButton("Polishing"));
    await screen.findByRole("heading", { level: 2, name: "Polishing" });
    expect(window.location.href).toBe(address);
    expect(navigation.push).not.toHaveBeenCalled();

    unmount();
    renderAs(STAFF, <StepsPage />);
    await screen.findByRole("button", { name: "More for Final QC" });
    expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
    expect(window.location.href).toBe(address);
  });

  it("asks before a row switches the panel away from unsaved changes, and before New does", async () => {
    await showSteps();
    await userEvent.click(nameButton("Polishing"));
    const name = await screen.findByRole("textbox", { name: "Name" });
    await waitFor(() => expect(name).toHaveValue("Polishing"));
    await userEvent.type(name, " plus");

    await userEvent.click(within(rowOf("Final QC")).getByText("Standard production"));
    expect(await screen.findByRole("dialog", { name: "Discard changes to Polishing?" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByRole("dialog", { name: /^Discard/ })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Polishing plus");

    await userEvent.click(screen.getByRole("button", { name: "New step" }));
    expect(await screen.findByRole("dialog", { name: "Discard changes to Polishing?" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(await screen.findByRole("heading", { level: 2, name: "New step" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("");
  });

  it("searches by name in any case, and says when nothing matches", async () => {
    await showSteps();
    await userEvent.type(screen.getByRole("searchbox", { name: "Search steps" }), "POL");
    expect(screen.getByText("Polishing")).toBeInTheDocument();
    expect(screen.queryByText("Final QC")).not.toBeInTheDocument();
    expect(screen.getByText("1 step")).toBeInTheDocument();

    await userEvent.clear(screen.getByRole("searchbox", { name: "Search steps" }));
    await userEvent.type(screen.getByRole("searchbox", { name: "Search steps" }), "xyz");
    expect(screen.getByText("No steps match “xyz”")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByText("5 steps")).toBeInTheDocument();
  });

  it("turns a step off when nothing uses it, and Status › Off then leaves only that step", async () => {
    await showSteps();
    await pick("Polishing", "Turn off");

    const dialog = await screen.findByRole("alertdialog", { name: "Turn off Polishing?" });
    expect(within(dialog).getByText("It can’t be added to workflows any more.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Turn off" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await waitFor(() => expect(within(rowOf("Polishing")).getByText("Nothing uses it")).toBeInTheDocument());
    expect(within(rowOf("Polishing")).getByText("Off")).toBeInTheDocument();
    await waitFor(() => expect(menuOf("Polishing")).toHaveFocus());

    await userEvent.selectOptions(status(), "Off");
    expect(screen.getByText("1 step")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "More for Print" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More for Polishing" })).toBeInTheDocument();

    await userEvent.selectOptions(status(), "Active");
    expect(screen.getByText("4 steps")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "More for Polishing" })).not.toBeInTheDocument();
  });

  it("takes a turned-off step out of what Add step offers, and turns it on again without asking", async () => {
    renderAs(STAFF, <><StepsPage /><Pickable /></>);
    const pickable = await screen.findByRole("list", { name: "Pickable" });
    await within(pickable).findByText("Polishing");
    await screen.findByRole("button", { name: "More for Polishing" });

    await pick("Polishing", "Turn off");
    await userEvent.click(within(await screen.findByRole("alertdialog", { name: "Turn off Polishing?" })).getByRole("button", { name: "Turn off" }));
    await waitFor(() => expect(within(pickable).queryByText("Polishing")).not.toBeInTheDocument());
    await waitFor(() => expect(within(rowOf("Polishing")).getByText("Off")).toBeInTheDocument());

    await pick("Polishing", "Turn on");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() => expect(within(pickable).getByText("Polishing")).toBeInTheDocument());
    await waitFor(() => expect(within(rowOf("Polishing")).getByText("Active")).toBeInTheDocument());
  });

  it("explains an empty list, and points to New step only for someone who can make one", async () => {
    server.use(http.get(`${FAKE_API_URL}/workflow/step-types`, () => HttpResponse.json({ data: [] })));
    const { unmount } = renderAs(STAFF, <StepsPage />);
    expect(await screen.findByText("No steps yet")).toBeInTheDocument();
    expect(screen.getByText(/A step is one stage a piece goes through/)).toHaveTextContent("Make the first with New step.");
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    unmount();

    renderAs(WORKFLOW_READER, <StepsPage />);
    expect(await screen.findByText("No steps yet")).toBeInTheDocument();
    expect(screen.getByText(/A step is one stage a piece goes through/)).not.toHaveTextContent("New step");
  });

  it("says so, with Try again, when the steps can't be loaded", async () => {
    server.use(http.get(`${FAKE_API_URL}/workflow/step-types`, () => FAILED(500)));
    renderAs(STAFF, <StepsPage />);
    expect(await screen.findByText("Steps couldn’t be loaded.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("shows no New step and no ⋯ menu to someone who can only read, who can still open a step", async () => {
    renderAs(WORKFLOW_READER, <StepsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Final QC" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Final QC" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New step" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^More for/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(navigation.notFound).not.toHaveBeenCalled();
  });

  it("is not found without workflow.read", async () => {
    renderAs(CLERK, <StepsPage />);
    await waitFor(() => expect(navigation.notFound).toHaveBeenCalled());
  });

  describe("prices", () => {
    /** A seeded pricing step's id: print, finish, polishing, final_qc or packing. */
    function idOf(key: string): string {
      const answer = fakeState().pricing.list();
      if (!answer.ok) throw new Error("the fake has no steps");
      return answer.body.data.find((step) => step.key === key)!.id;
    }

    it("says Priced, no default price, with an icon, for a priced step that has no default", async () => {
      await showSteps();
      const words = await within(rowOf("Finish")).findByText("Priced, no default price");
      expect(words.parentElement!.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
      expect(within(rowOf("Polishing")).queryByText("Priced, no default price")).not.toBeInTheDocument();
      expect(within(rowOf("Final QC")).getByText("Not priced")).toBeInTheDocument();
    });

    it("keeps the Priced column as before without pricing.read", async () => {
      renderAs(WORKFLOW_EDITOR, <StepsPage />);
      await screen.findByRole("button", { name: "More for Final QC" });
      expect(within(rowOf("Final QC")).getByText("Not priced")).toBeInTheDocument();
      expect(screen.queryByText("Priced, no default price")).not.toBeInTheDocument();
    });

    it("shows a step's Price section in its panel", async () => {
      await showSteps();
      await userEvent.click(nameButton("Finish"));
      expect(await screen.findByRole("heading", { level: 3, name: "Price" })).toBeInTheDocument();
      expect(screen.getByText("Prices save on their own.")).toBeInTheDocument();
      expect(await screen.findByText("Silver 925 price")).toBeInTheDocument();
    });

    it("opens a step's panel for someone with pricing.write but not workflow.write, and Start pricing works", async () => {
      renderAs(PRICING_EDITOR, <StepsPage />);
      await userEvent.click(await screen.findByRole("button", { name: "Packing" }));
      expect(await screen.findByRole("heading", { level: 2, name: "Packing" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "New step" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
      await userEvent.click(await screen.findByRole("button", { name: "Start pricing" }));
      expect(await screen.findByRole("dialog", { name: "Start pricing Packing" })).toBeInTheDocument();
    });

    it("opens the step Open in Steps handed over, once: a reload opens none", async () => {
      leaveArrivalNote("/steps", { step: idOf("finish") });
      const { unmount } = renderAs(STAFF, <StepsPage />);
      expect(await screen.findByRole("heading", { level: 2, name: "Finish" })).toBeInTheDocument();
      expect(window.location.href).not.toContain("?");
      unmount();

      renderAs(STAFF, <StepsPage />);
      await screen.findByRole("button", { name: "More for Final QC" });
      expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
    });
  });

  it("moves the usual settings and Priced under the name at 768px", async () => {
    setScreenWidth(768);
    await showSteps();
    for (const name of ["Who usually", "Checks", "Defects", "How-to", "Priced"]) expect(screen.queryByRole("columnheader", { name })).not.toBeInTheDocument();
    for (const name of ["Step", "Used in", "Status"]) expect(screen.getByRole("columnheader", { name })).toBeInTheDocument();
    expect(within(rowOf("Polishing")).getByText("In-house · 1 check · 1 defect · Priced")).toBeInTheDocument();
    expect(within(rowOf("Final QC")).getByText("A partner · No checks · No defects · Not priced")).toBeInTheDocument();
  });

  it("stacks each step's name, usual settings, Used in and status in one cell with its menu below 640px", async () => {
    setScreenWidth(375);
    await showSteps();
    const cells = rowOf("Final QC").querySelectorAll("td");
    expect(cells).toHaveLength(2);
    const stacked = within(cells[0]! as HTMLElement);
    expect(stacked.getByText("Final QC")).toBeInTheDocument();
    expect(stacked.getByText("A partner · No checks · No defects")).toBeInTheDocument();
    expect(stacked.getByText("Standard production")).toBeInTheDocument();
    expect(stacked.getByText("Not priced")).toBeInTheDocument();
    expect(stacked.getByText("Active")).toBeInTheDocument();
    expect(within(cells[1]! as HTMLElement).getByRole("button", { name: "More for Final QC" })).toBeInTheDocument();
  });
});
