import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "@/lib/api/client";
import { idempotencyHeader, newIdempotencyKey } from "@/lib/api/idempotency";

import { uuid } from "../../../../test/fake-erp-api/orders-seed";
import { FAKE_API_URL, STAFF, WORKFLOW_READER } from "../../../../test/fake-erp-api/seed";
import { fakeState } from "../../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../../test/media";
import { server } from "../../../../test/msw";
import { renderAs, signInAs } from "../../../../test/render";
import { WorkflowsPage } from "../workflows-page";

import { DefectsTable } from "./defects-table";
import { StepsTable } from "./steps-table";

const navigation = vi.hoisted(() => ({ notFound: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: vi.fn() }),
  usePathname: () => "/workflows",
  notFound: navigation.notFound,
}));

const POLISHING = uuid("b1b1b1b1", 5);
const POROSITY = uuid("b3b3b3b3", 2);

beforeEach(() => {
  navigation.notFound.mockReset();
  navigation.push.mockReset();
  setScreenWidth(1280);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const menuOf = (name: string) => screen.getByRole("button", { name: `More for ${name}` });
const rowOf = (name: string) => menuOf(name).closest("tr")!;
const status = () => screen.getByRole("combobox", { name: "Status" });

async function pick(name: string, item: string) {
  await userEvent.click(menuOf(name));
  await userEvent.click(await screen.findByRole("menuitem", { name: item }));
}

describe("the Workflows page", () => {
  it("has no tabs, and its one black button is New workflow", async () => {
    renderAs(STAFF, <WorkflowsPage />);
    await screen.findByRole("link", { name: "Standard production" });
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New workflow" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New step" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New defect" })).not.toBeInTheDocument();
  });

  it("searches by name in any case, filters by Status, and the count follows", async () => {
    // Both seeded workflows have a category, so a third has nothing using it.
    fakeState().workflows.create({ name: "Engraved rings" });
    renderAs(STAFF, <WorkflowsPage />);
    await screen.findByRole("link", { name: "Standard production" });
    expect(screen.getByText("3 workflows")).toBeInTheDocument();

    const search = screen.getByRole("searchbox", { name: "Search workflows" });
    await userEvent.type(search, "CAST");
    expect(screen.getByRole("link", { name: "Cast metal parts" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Standard production" })).not.toBeInTheDocument();
    expect(screen.getByText("1 workflow")).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    expect(search).toHaveValue("");
    expect(screen.getByRole("link", { name: "Standard production" })).toBeInTheDocument();

    await userEvent.selectOptions(status(), "Not used");
    expect(screen.getByRole("link", { name: "Engraved rings" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Standard production" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Cast metal parts" })).not.toBeInTheDocument();
    expect(within(rowOf("Engraved rings")).getByText("Not used")).toBeInTheDocument();

    await userEvent.selectOptions(status(), "In use");
    expect(screen.queryByRole("link", { name: "Engraved rings" })).not.toBeInTheDocument();
    expect(within(rowOf("Cast metal parts")).getByText("In use")).toBeInTheDocument();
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

  it("moves a workflow's steps under its name at 768px", async () => {
    setScreenWidth(768);
    renderAs(STAFF, <WorkflowsPage />);
    await screen.findByRole("link", { name: "Standard production" });
    expect(screen.queryByRole("columnheader", { name: "Steps" })).not.toBeInTheDocument();
    expect(within(rowOf("Standard production")).getByText("4 steps · Version 1")).toBeInTheDocument();
    expect(within(rowOf("Cast metal parts")).getByText("No steps yet · Not saved yet")).toBeInTheDocument();
  });

  it("stacks a workflow's name, Used in and steps below 640px", async () => {
    setScreenWidth(375);
    renderAs(STAFF, <WorkflowsPage />);
    await screen.findByRole("link", { name: "Standard production" });
    const cells = rowOf("Standard production").querySelectorAll("td");
    expect(cells).toHaveLength(2);
    const stacked = within(cells[0]! as HTMLElement);
    expect(stacked.getByRole("link", { name: "Standard production" })).toBeInTheDocument();
    expect(stacked.getByText("Printed parts and 1 product")).toBeInTheDocument();
    expect(stacked.getByText("4 steps")).toBeInTheDocument();
    expect(stacked.getByText("In use")).toBeInTheDocument();
  });
});

describe("StepsTable", () => {
  it("opens a step with onOpen from its name, its row and Enter, and has only Turn off in its menu", async () => {
    const onOpen = vi.fn();
    renderAs(STAFF, <StepsTable canWrite onOpen={onOpen} />);
    await screen.findByRole("button", { name: "More for Final QC" });

    await userEvent.click(screen.getByRole("button", { name: "Final QC" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    const id = onOpen.mock.calls[0]![0] as string;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);

    await userEvent.click(within(rowOf("Final QC")).getByText("Standard production"));
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(onOpen).toHaveBeenLastCalledWith(id);

    screen.getByRole("button", { name: "Final QC" }).focus();
    await userEvent.keyboard("{Enter}");
    expect(onOpen).toHaveBeenCalledTimes(3);

    // A click on the menu or its items doesn't open the row.
    await userEvent.click(menuOf("Final QC"));
    expect(onOpen).toHaveBeenCalledTimes(3);
    expect(await screen.findByRole("menuitem", { name: "Turn off" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Rename" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("menuitem", { name: "Turn off" }));
    expect(onOpen).toHaveBeenCalledTimes(3);
  });

  it("shows the usual settings in their own columns", async () => {
    renderAs(STAFF, <StepsTable canWrite onOpen={vi.fn()} />);
    await screen.findByRole("button", { name: "More for Final QC" });
    for (const name of ["Step", "Who usually", "Checks", "Defects", "How-to", "Used in", "Priced", "Status"]) {
      expect(screen.getByRole("columnheader", { name })).toBeInTheDocument();
    }
    const polishing = within(rowOf("Polishing")).getAllByRole("cell");
    // Step, Who usually, Checks, Defects, How-to, Used in, Priced, Status, Actions.
    expect(polishing[1]).toHaveTextContent("In-house");
    expect(polishing[2]).toHaveTextContent("1");
    expect(polishing[3]).toHaveTextContent("1");
    expect(polishing[4]).toHaveTextContent("None");
    expect(within(rowOf("Final QC")).getAllByRole("cell")[1]).toHaveTextContent("A partner");
  });

  it("refuses to turn off a step that is used, naming where, with only Close, and lists workflows only", async () => {
    renderAs(STAFF, <StepsTable canWrite onOpen={vi.fn()} />);
    await screen.findByRole("button", { name: "More for Finish" });
    await pick("Finish", "Turn off");
    await userEvent.click(within(await screen.findByRole("alertdialog", { name: "Turn off Finish?" })).getByRole("button", { name: "Turn off" }));

    const dialog = await screen.findByRole("alertdialog", { name: "Finish is still used" });
    expect(within(dialog).getByText("Take it out of these first, then turn it off.")).toBeInTheDocument();
    expect(within(dialog).getByText("Workflows")).toBeInTheDocument();
    expect(within(dialog).getByText("Finish in Standard production")).toBeInTheDocument();
    expect(within(dialog).queryByText("Chains")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("Options")).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/usual settings/)).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Turn off" })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(within(rowOf("Finish")).getByText("Active")).toBeInTheDocument();
    await waitFor(() => expect(menuOf("Finish")).toHaveFocus());
  });

  it("says whose usual settings send reworks to a step being turned off, and turns it off anyway", async () => {
    // The fake has no Casting step, so Porosity reworks at Polishing, which no workflow uses.
    signInAs(STAFF);
    const { response } = await api.PUT("/workflow/defects/{id}", {
      params: { path: { id: POROSITY }, header: idempotencyHeader(newIdempotencyKey()) },
      body: { name: "Porosity", description: null, outcome: "rework", rework_to_step_type_id: POLISHING },
    });
    expect(response.status).toBe(200);

    renderAs(STAFF, <StepsTable canWrite onOpen={vi.fn()} />);
    await screen.findByRole("button", { name: "More for Polishing" });
    await pick("Polishing", "Turn off");

    const dialog = await screen.findByRole("alertdialog", { name: "Turn off Polishing?" });
    expect(dialog).toHaveTextContent("Porosity's usual settings send reworks here; they'll go back to the same step instead");
    await userEvent.click(within(dialog).getByRole("button", { name: "Turn off" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await waitFor(() => expect(within(rowOf("Polishing")).getByText("Off")).toBeInTheDocument());
  });

  it("has no rework note for a step nobody's usual settings rework at", async () => {
    renderAs(STAFF, <StepsTable canWrite onOpen={vi.fn()} />);
    await screen.findByRole("button", { name: "More for Polishing" });
    await pick("Polishing", "Turn off");
    const dialog = await screen.findByRole("alertdialog", { name: "Turn off Polishing?" });
    expect(dialog).not.toHaveTextContent(/send reworks here/);
  });

  it("answers an in_use 409 with workflows only, even if erp-api sends more", async () => {
    server.use(
      http.patch(`${FAKE_API_URL}/workflow/step-types/:id`, () =>
        HttpResponse.json(
          {
            type: "about:blank",
            title: "Conflict",
            status: 409,
            code: "in_use",
            used_by: {
              workflows: [{ workflow: { id: uuid("c1c1c1c1", 1), name: "Standard production" }, step: { key: "polishing", name: "Polishing" } }],
              step_types: [{ id: uuid("c2c2c2c2", 1), key: "x", name: "Other" }],
              defects: [{ id: POROSITY, key: "porosity", name: "Porosity" }],
            },
          },
          { status: 409 },
        ),
      ),
    );
    renderAs(STAFF, <StepsTable canWrite onOpen={vi.fn()} />);
    await screen.findByRole("button", { name: "More for Polishing" });
    await pick("Polishing", "Turn off");
    await userEvent.click(within(await screen.findByRole("alertdialog", { name: "Turn off Polishing?" })).getByRole("button", { name: "Turn off" }));

    const dialog = await screen.findByRole("alertdialog", { name: "Polishing is still used" });
    expect(within(dialog).getByText("Workflows")).toBeInTheDocument();
    expect(within(dialog).getByText("Polishing in Standard production")).toBeInTheDocument();
    expect(within(dialog).queryByText("Other")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("Porosity")).not.toBeInTheDocument();
  });

  it("shows no ⋯ menu to someone who can only read, who can still open a row", async () => {
    const onOpen = vi.fn();
    renderAs(WORKFLOW_READER, <StepsTable canWrite={false} onOpen={onOpen} />);
    await userEvent.click(await screen.findByRole("button", { name: "Final QC" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /^More for/ })).not.toBeInTheDocument();
  });
});

describe("DefectsTable", () => {
  it("opens a defect with onOpen from its name and its row, and has only Turn off in its menu", async () => {
    const onOpen = vi.fn();
    renderAs(STAFF, <DefectsTable canWrite onOpen={onOpen} />);
    await screen.findByRole("button", { name: "More for Crack" });

    await userEvent.click(screen.getByRole("button", { name: "Scratch" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    await userEvent.click(within(rowOf("Scratch")).getByText("Rework at this step"));
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(onOpen.mock.calls[1]![0]).toBe(onOpen.mock.calls[0]![0]);

    await userEvent.click(menuOf("Scratch"));
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole("menuitem", { name: "Turn off" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Rename" })).not.toBeInTheDocument();
  });

  it("filters by Status", async () => {
    renderAs(STAFF, <DefectsTable canWrite onOpen={vi.fn()} />);
    await screen.findByRole("button", { name: "More for Crack" });
    await userEvent.selectOptions(status(), "Off");
    expect(screen.getByText("1 defect")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More for Old crack" })).toBeInTheDocument();
  });
});
