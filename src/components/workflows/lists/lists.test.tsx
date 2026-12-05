import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useStepTypes } from "@/lib/workflows/queries";

import { FAKE_API_URL, STAFF, WORKFLOW_READER } from "../../../../test/fake-erp-api/seed";
import { setScreenWidth } from "../../../../test/media";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";
import { WorkflowsPage } from "../workflows-page";

const navigation = vi.hoisted(() => ({ notFound: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: vi.fn() }),
  usePathname: () => "/workflows",
  notFound: navigation.notFound,
}));

let asked: string[] = [];
beforeEach(() => {
  navigation.notFound.mockReset();
  navigation.push.mockReset();
  asked = [];
  server.events.on("request:start", ({ request }) => {
    asked.push(new URL(request.url).pathname);
  });
  setScreenWidth(1280);
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.unstubAllGlobals();
});

const FAILED = (status: number) => HttpResponse.json({ type: "about:blank", title: "Error", status }, { status });

const openTab = async (name: string) => userEvent.click(await screen.findByRole("tab", { name: new RegExp(`^${name}`) }));
const menuOf = (name: string) => screen.getByRole("button", { name: `More for ${name}` });
const rowOf = (name: string) => menuOf(name).closest("tr")!;

async function pick(name: string, item: string) {
  await userEvent.click(menuOf(name));
  await userEvent.click(await screen.findByRole("menuitem", { name: item }));
}

async function showSteps() {
  renderAs(STAFF, <WorkflowsPage />);
  await openTab("Steps");
  await screen.findByRole("button", { name: "More for Final QC" });
}

async function showDefects() {
  renderAs(STAFF, <WorkflowsPage />);
  await openTab("Defects");
  await screen.findByRole("button", { name: "More for Crack" });
}

const status = () => screen.getByRole("combobox", { name: "Status" });

/** Lists the step types the Add step picker would offer, from the same cache the Steps tab writes to. */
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

describe("the tabs", () => {
  it("opens on Workflows, shows Steps and Defects when picked, and a reload opens Workflows again", async () => {
    const address = window.location.href;
    const { unmount } = renderAs(STAFF, <WorkflowsPage />);
    await screen.findByRole("link", { name: "Standard production" });
    expect(screen.getByRole("tab", { name: "Workflows 2" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "New workflow" })).toBeInTheDocument();

    await openTab("Steps");
    await screen.findByRole("button", { name: "More for Final QC" });
    expect(screen.getByRole("tab", { name: "Steps 5" })).toHaveAttribute("aria-selected", "true");
    const final = within(rowOf("Final QC"));
    expect(final.getByText("Standard production")).toBeInTheDocument();
    expect(final.getByText("Not priced")).toBeInTheDocument();
    expect(final.getByText("Active")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New step" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New workflow" })).not.toBeInTheDocument();
    expect(screen.getByText("5 steps")).toBeInTheDocument();

    await openTab("Defects");
    await screen.findByRole("button", { name: "More for Crack" });
    expect(screen.getByRole("button", { name: "New defect" })).toBeInTheDocument();

    expect(window.location.href).toBe(address);
    expect(navigation.push).not.toHaveBeenCalled();

    unmount();
    renderAs(STAFF, <WorkflowsPage />);
    await screen.findByRole("link", { name: "Standard production" });
    expect(screen.getByRole("tab", { name: /^Workflows/ })).toHaveAttribute("aria-selected", "true");
    expect(window.location.href).toBe(address);
  });

  it("asks erp-api for the steps and the defects only once their tab opens", async () => {
    renderAs(STAFF, <WorkflowsPage />);
    await screen.findByRole("link", { name: "Standard production" });
    expect(asked).not.toContain("/workflow/step-types");
    expect(asked).not.toContain("/workflow/defects");
    expect(screen.getByRole("tab", { name: "Steps" })).toBeInTheDocument();

    await openTab("Steps");
    await screen.findByRole("button", { name: "More for Final QC" });
    expect(asked).toContain("/workflow/step-types");
    expect(asked).not.toContain("/workflow/defects");
  });
});

describe("the Workflows tab", () => {
  it("searches by name in any case, filters by Status, and the count follows", async () => {
    renderAs(STAFF, <WorkflowsPage />);
    await screen.findByRole("link", { name: "Standard production" });
    expect(screen.getByText("2 workflows")).toBeInTheDocument();

    const search = screen.getByRole("searchbox", { name: "Search workflows" });
    await userEvent.type(search, "CAST");
    expect(screen.getByRole("link", { name: "Cast metal parts" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Standard production" })).not.toBeInTheDocument();
    expect(screen.getByText("1 workflow")).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    expect(search).toHaveValue("");
    expect(screen.getByRole("link", { name: "Standard production" })).toBeInTheDocument();

    await userEvent.selectOptions(status(), "Not used");
    expect(screen.getByRole("link", { name: "Cast metal parts" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Standard production" })).not.toBeInTheDocument();
    expect(within(rowOf("Cast metal parts")).getByText("Not used")).toBeInTheDocument();

    await userEvent.selectOptions(status(), "In use");
    expect(screen.queryByRole("link", { name: "Cast metal parts" })).not.toBeInTheDocument();
    expect(within(rowOf("Standard production")).getByText("In use")).toBeInTheDocument();
  });

  it("says when nothing matches, with the way back", async () => {
    renderAs(STAFF, <WorkflowsPage />);
    await screen.findByRole("link", { name: "Standard production" });
    await userEvent.type(screen.getByRole("searchbox", { name: "Search workflows" }), "xyz");
    expect(screen.getByText("No workflows match “xyz”")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("link", { name: "Standard production" })).toBeInTheDocument();
  });

  it("renames a workflow in place from its ⋯ menu, and gives focus back to it", async () => {
    renderAs(STAFF, <WorkflowsPage />);
    await screen.findByRole("link", { name: "Standard production" });
    await pick("Cast metal parts", "Rename");

    const dialog = await screen.findByRole("dialog", { name: "Rename workflow" });
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("Cast metal parts");
    await userEvent.clear(name);
    await userEvent.type(name, "Cast and plated parts");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByRole("link", { name: "Cast and plated parts" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Cast metal parts" })).not.toBeInTheDocument();
    await waitFor(() => expect(menuOf("Cast and plated parts")).toHaveFocus());
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("opens a workflow from its menu, and a click on the menu doesn't open the row", async () => {
    renderAs(STAFF, <WorkflowsPage />);
    await screen.findByRole("link", { name: "Standard production" });
    const href = screen.getByRole("link", { name: "Standard production" }).getAttribute("href");

    await userEvent.click(menuOf("Standard production"));
    expect(navigation.push).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole("menuitem", { name: "Open" }));
    expect(navigation.push).toHaveBeenCalledTimes(1);
    expect(navigation.push).toHaveBeenCalledWith(href);
  });

  it("offers no ⋯ menu to someone who can only read", async () => {
    renderAs(WORKFLOW_READER, <WorkflowsPage />);
    await screen.findByRole("link", { name: "Standard production" });
    expect(screen.queryByRole("button", { name: /^More for/ })).not.toBeInTheDocument();
  });
});

describe("the Steps tab", () => {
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
    renderAs(STAFF, <><WorkflowsPage /><Pickable /></>);
    const pickable = await screen.findByRole("list", { name: "Pickable" });
    await within(pickable).findByText("Polishing");
    await openTab("Steps");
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

  it("refuses to turn off a step that is used, naming where, with only Close", async () => {
    await showSteps();
    await pick("Finish", "Turn off");
    await userEvent.click(within(await screen.findByRole("alertdialog", { name: "Turn off Finish?" })).getByRole("button", { name: "Turn off" }));

    const dialog = await screen.findByRole("alertdialog", { name: "Finish is still used" });
    expect(within(dialog).getByText("Take it out of these first, then turn it off.")).toBeInTheDocument();
    expect(within(dialog).getByText("Workflows")).toBeInTheDocument();
    expect(within(dialog).getByText("Finish in Standard production")).toBeInTheDocument();
    expect(within(dialog).queryByText("Chains")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("Options")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Turn off" })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(within(rowOf("Finish")).getByText("Active")).toBeInTheDocument();
    await waitFor(() => expect(menuOf("Finish")).toHaveFocus());
  });

  it("renames a step in the list only: the workflow keeps its own name for it", async () => {
    await showSteps();
    await pick("Final QC", "Rename");

    const dialog = await screen.findByRole("dialog", { name: "Rename Final QC" });
    expect(within(dialog).getByText("Workflows that use it keep their own name for it.")).toBeInTheDocument();
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Inspection");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await screen.findByRole("button", { name: "More for Inspection" });
    expect(screen.queryByRole("button", { name: "More for Final QC" })).not.toBeInTheDocument();
    const row = within(rowOf("Inspection"));
    expect(row.getByText("Standard production")).toBeInTheDocument();
    expect(row.getByText("Called “Final QC” in Standard production")).toBeInTheDocument();
  });

  it("refuses a name another step has, in any case, and keeps the dialog open", async () => {
    await showSteps();
    await pick("Final QC", "Rename");
    const dialog = await screen.findByRole("dialog", { name: "Rename Final QC" });
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "packing");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await within(dialog).findByText("There’s already a step called Packing.")).toBeInTheDocument();
    expect(name).toHaveAccessibleDescription(expect.stringContaining("There’s already a step called Packing."));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "More for Final QC" })).toBeInTheDocument();
  });

  it("makes a new step: a row used nowhere yet, not priced, and the count follows", async () => {
    await showSteps();
    await userEvent.click(screen.getByRole("button", { name: "New step" }));
    const dialog = await screen.findByRole("dialog", { name: "New step" });
    const create = within(dialog).getByRole("button", { name: "Create step" });
    expect(create).toBeDisabled();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Engraving");
    expect(create).toBeEnabled();
    await userEvent.click(create);

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const row = within(rowOf("Engraving"));
    expect(row.getByText("Nothing yet")).toBeInTheDocument();
    expect(row.getByText("Not priced")).toBeInTheDocument();
    expect(row.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("6 steps")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "New step" })).toHaveFocus());
  });

  it("says a step exists when its name is taken, in any case, and adds nothing", async () => {
    await showSteps();
    await userEvent.click(screen.getByRole("button", { name: "New step" }));
    const dialog = await screen.findByRole("dialog", { name: "New step" });
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "print");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create step" }));

    expect(await within(dialog).findByText("There’s already a step called Print.")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("5 steps")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "More for print" })).not.toBeInTheDocument();
  });

  it("explains an empty list, and points to New step only for someone who can make one", async () => {
    server.use(http.get(`${FAKE_API_URL}/workflow/step-types`, () => HttpResponse.json({ data: [] })));
    const { unmount } = renderAs(STAFF, <WorkflowsPage />);
    await openTab("Steps");
    expect(await screen.findByText("No steps yet")).toBeInTheDocument();
    expect(screen.getByText(/A step is one stage a piece goes through/)).toHaveTextContent("Make the first with New step.");
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    unmount();

    renderAs(WORKFLOW_READER, <WorkflowsPage />);
    await openTab("Steps");
    expect(await screen.findByText("No steps yet")).toBeInTheDocument();
    expect(screen.getByText(/A step is one stage a piece goes through/)).not.toHaveTextContent("New step");
  });

  it("says so, with Try again, when the steps can't be loaded", async () => {
    server.use(http.get(`${FAKE_API_URL}/workflow/step-types`, () => FAILED(500)));
    renderAs(STAFF, <WorkflowsPage />);
    await openTab("Steps");
    expect(await screen.findByText("Steps couldn’t be loaded.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("shows no New step and no ⋯ menu to someone who can only read", async () => {
    renderAs(WORKFLOW_READER, <WorkflowsPage />);
    await openTab("Steps");
    await screen.findByText("Final QC");
    expect(screen.queryByRole("button", { name: "New step" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^More for/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New workflow" })).not.toBeInTheDocument();
  });
});

describe("the Defects tab", () => {
  it("lists every defect by name, turned-off ones too, with the steps that allow it", async () => {
    await showDefects();
    const names = screen.getAllByRole("button", { name: /^More for/ }).map((button) => button.getAttribute("aria-label"));
    expect(names).toEqual(["More for Crack", "More for Old crack", "More for Porosity", "More for Scratch"]);
    expect(screen.getByText("4 defects")).toBeInTheDocument();
    expect(within(rowOf("Crack")).getByText("Nothing yet")).toBeInTheDocument();
    expect(within(rowOf("Porosity")).getByText("Final QC in Standard production")).toBeInTheDocument();
    expect(within(rowOf("Scratch")).getByText("Finish in Standard production, Polishing (usual)")).toBeInTheDocument();
    expect(within(rowOf("Old crack")).getByText("Off")).toBeInTheDocument();
    expect(within(rowOf("Old crack")).getByText("Nothing uses it")).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Priced" })).not.toBeInTheDocument();
  });

  it("makes a new defect, with its hint, used nowhere yet", async () => {
    await showDefects();
    await userEvent.click(screen.getByRole("button", { name: "New defect" }));
    const dialog = await screen.findByRole("dialog", { name: "New defect" });
    expect(within(dialog).getByText("A reason a piece fails. Steps choose which ones they allow.")).toBeInTheDocument();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Bubbles");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create defect" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(within(rowOf("Bubbles")).getByText("Nothing yet")).toBeInTheDocument();
    expect(screen.getByText("5 defects")).toBeInTheDocument();
  });

  it("refuses to rename a defect to a name another has, naming it, and keeps the dialog open", async () => {
    await showDefects();
    await pick("Scratch", "Rename");
    const dialog = await screen.findByRole("dialog", { name: "Rename Scratch" });
    expect(within(dialog).queryByText("Workflows that use it keep their own name for it.")).not.toBeInTheDocument();
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "porosity");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await within(dialog).findByText("There’s already a defect called Porosity.")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "More for Scratch" })).toBeInTheDocument();
  });

  it("renames a defect", async () => {
    await showDefects();
    await pick("Scratch", "Rename");
    const dialog = await screen.findByRole("dialog", { name: "Rename Scratch" });
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Scuff");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByRole("button", { name: "More for Scuff" })).toBeInTheDocument();
    expect(within(rowOf("Scuff")).getByText("Finish in Standard production, Polishing (usual)")).toBeInTheDocument();
  });

  it("turns a used defect off, naming where it stays, and turns it on again", async () => {
    await showDefects();
    await pick("Scratch", "Turn off");
    const dialog = await screen.findByRole("alertdialog", { name: "Turn off Scratch?" });
    expect(dialog).toHaveTextContent("It can’t be added to workflows any more. Where it’s used now, it stays: Finish in Standard production, Polishing (usual).");
    await userEvent.click(within(dialog).getByRole("button", { name: "Turn off" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await waitFor(() => expect(within(rowOf("Scratch")).getByText("Off")).toBeInTheDocument());    expect(within(rowOf("Scratch")).getByText("Finish in Standard production, Polishing (usual)")).toBeInTheDocument();

    await pick("Scratch", "Turn on");
    await waitFor(() => expect(within(rowOf("Scratch")).getByText("Active")).toBeInTheDocument());
  });

  it("filters by Status and searches", async () => {
    await showDefects();
    await userEvent.selectOptions(status(), "Off");
    expect(screen.getByText("1 defect")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More for Old crack" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "More for Crack" })).not.toBeInTheDocument();

    await userEvent.selectOptions(status(), "Any");
    await userEvent.type(screen.getByRole("searchbox", { name: "Search defects" }), "CRACK");
    expect(screen.getByText("2 defects")).toBeInTheDocument();
    await userEvent.selectOptions(status(), "Active");
    expect(screen.getByText("1 defect")).toBeInTheDocument();
    await userEvent.selectOptions(status(), "Off");
    await userEvent.clear(screen.getByRole("searchbox", { name: "Search defects" }));
    await userEvent.type(screen.getByRole("searchbox", { name: "Search defects" }), "scratch");
    expect(screen.getByText("No defects match “scratch”")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByText("4 defects")).toBeInTheDocument();
  });

  it("explains an empty list", async () => {
    server.use(http.get(`${FAKE_API_URL}/workflow/defects`, () => HttpResponse.json({ data: [] })));
    renderAs(STAFF, <WorkflowsPage />);
    await openTab("Defects");
    expect(await screen.findByText("No defects yet")).toBeInTheDocument();
    expect(screen.getByText(/A defect is a reason a piece fails a check, such as Scratch\./)).toBeInTheDocument();
  });

  it("says so, with Try again, when the defects can't be loaded", async () => {
    server.use(http.get(`${FAKE_API_URL}/workflow/defects`, () => FAILED(500)));
    renderAs(STAFF, <WorkflowsPage />);
    await openTab("Defects");
    expect(await screen.findByText("Defects couldn’t be loaded.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("shows no New defect and no ⋯ menu to someone who can only read", async () => {
    renderAs(WORKFLOW_READER, <WorkflowsPage />);
    await openTab("Defects");
    await screen.findByText("Crack");
    expect(screen.queryByRole("button", { name: "New defect" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^More for/ })).not.toBeInTheDocument();
  });
});

describe("screen sizes", () => {
  it("shows every column from 1024px", async () => {
    await showSteps();
    for (const name of ["Step", "Used in", "Priced", "Status"]) expect(screen.getByRole("columnheader", { name })).toBeInTheDocument();
    expect(within(rowOf("Print")).getByText("Yes")).toBeInTheDocument();
  });

  it("moves Priced under the name at 768px", async () => {
    setScreenWidth(768);
    await showSteps();
    expect(screen.queryByRole("columnheader", { name: "Priced" })).not.toBeInTheDocument();
    for (const name of ["Step", "Used in", "Status"]) expect(screen.getByRole("columnheader", { name })).toBeInTheDocument();
    const row = within(rowOf("Print"));
    expect(row.getByText("Priced")).toBeInTheDocument();
    expect(within(rowOf("Final QC")).getByText("Not priced")).toBeInTheDocument();
  });

  it("moves a workflow's steps under its name at 768px", async () => {
    setScreenWidth(768);
    renderAs(STAFF, <WorkflowsPage />);
    await screen.findByRole("link", { name: "Standard production" });
    expect(screen.queryByRole("columnheader", { name: "Steps" })).not.toBeInTheDocument();
    expect(within(rowOf("Standard production")).getByText("4 steps · Version 1")).toBeInTheDocument();
    expect(within(rowOf("Cast metal parts")).getByText("No steps yet · Not saved yet")).toBeInTheDocument();
  });

  it("stacks each step's name, Used in and status in one cell with its menu below 640px", async () => {
    setScreenWidth(375);
    await showSteps();
    const row = rowOf("Final QC");
    const cells = row.querySelectorAll("td");
    expect(cells).toHaveLength(2);
    const stacked = within(cells[0]! as HTMLElement);
    expect(stacked.getByText("Final QC")).toBeInTheDocument();
    expect(stacked.getByText("Standard production")).toBeInTheDocument();
    expect(stacked.getByText("Not priced")).toBeInTheDocument();
    expect(stacked.getByText("Active")).toBeInTheDocument();
    expect(within(cells[1]! as HTMLElement).getByRole("button", { name: "More for Final QC" })).toBeInTheDocument();
  });

  it("stacks each defect and each workflow below 640px", async () => {
    setScreenWidth(375);
    await showDefects();
    const defect = rowOf("Scratch").querySelectorAll("td");
    expect(defect).toHaveLength(2);
    expect(within(defect[0]! as HTMLElement).getByText("Finish in Standard production, Polishing (usual)")).toBeInTheDocument();
    expect(within(defect[0]! as HTMLElement).getByText("Active")).toBeInTheDocument();
  });

  it("stacks a workflow's name, Used in and steps below 640px", async () => {
    setScreenWidth(375);
    renderAs(STAFF, <WorkflowsPage />);
    await screen.findByRole("link", { name: "Standard production" });
    const cells = rowOf("Standard production").querySelectorAll("td");
    expect(cells).toHaveLength(2);
    const stacked = within(cells[0]! as HTMLElement);
    expect(stacked.getByRole("link", { name: "Standard production" })).toBeInTheDocument();
    expect(stacked.getByText("Printed parts")).toBeInTheDocument();
    expect(stacked.getByText("4 steps")).toBeInTheDocument();
    expect(stacked.getByText("In use")).toBeInTheDocument();
  });
});
