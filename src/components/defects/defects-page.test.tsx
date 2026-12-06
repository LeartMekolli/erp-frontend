import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "@/lib/api/client";
import { idempotencyHeader, newIdempotencyKey } from "@/lib/api/idempotency";

import { uuid } from "../../../test/fake-erp-api/orders-seed";
import { CLERK, FAKE_API_URL, STAFF, WORKFLOW_READER } from "../../../test/fake-erp-api/seed";
import { setScreenWidth } from "../../../test/media";
import { server } from "../../../test/msw";
import { renderAs, signInAs } from "../../../test/render";

import { DefectsPage } from "./defects-page";

const navigation = vi.hoisted(() => ({ notFound: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: vi.fn() }),
  usePathname: () => "/defects",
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

const FAILED = (status: number) => HttpResponse.json({ type: "about:blank", title: "Error", status }, { status });

const menuOf = (name: string) => screen.getByRole("button", { name: `More for ${name}` });
const rowOf = (name: string) => menuOf(name).closest("tr")!;
const status = () => screen.getByRole("combobox", { name: "Status" });

async function showDefects() {
  renderAs(STAFF, <DefectsPage />);
  await screen.findByRole("button", { name: "More for Crack" });
}

/** Sets Porosity's usual outcome to a rework at Polishing, before the page loads: the fake has no Casting step. */
async function porosityReworksAtPolishing() {
  signInAs(STAFF);
  const { response } = await api.PUT("/workflow/defects/{id}", {
    params: { path: { id: POROSITY }, header: idempotencyHeader(newIdempotencyKey()) },
    body: { name: "Porosity", description: null, outcome: "rework", rework_to_step_type_id: POLISHING },
  });
  expect(response.status).toBe(200);
}

describe("DefectsPage", () => {
  it("lists every defect, turned-off ones too, with what usually happens and where each is used", async () => {
    await showDefects();
    expect(screen.getByRole("heading", { level: 1, name: "Defects" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New defect" })).toBeInTheDocument();
    for (const name of ["Defect", "What usually happens", "Used in", "Status"]) expect(screen.getByRole("columnheader", { name })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Priced" })).not.toBeInTheDocument();

    const names = screen.getAllByRole("button", { name: /^More for/ }).map((button) => button.getAttribute("aria-label"));
    expect(names).toEqual(["More for Crack", "More for Old crack", "More for Porosity", "More for Scratch"]);
    expect(screen.getByText("4 defects")).toBeInTheDocument();

    expect(within(rowOf("Crack")).getByText("Scrap")).toBeInTheDocument();
    expect(within(rowOf("Crack")).getByText("Nothing yet")).toBeInTheDocument();
    expect(within(rowOf("Porosity")).getByText("Rework at this step")).toBeInTheDocument();
    expect(within(rowOf("Porosity")).getByText("Final QC in Standard production")).toBeInTheDocument();
    expect(within(rowOf("Scratch")).getByText("Finish in Standard production, Polishing (usual)")).toBeInTheDocument();
    expect(within(rowOf("Old crack")).getByText("Off")).toBeInTheDocument();
    expect(within(rowOf("Old crack")).getByText("Nothing uses it")).toBeInTheDocument();
  });

  it("says Rework at {step} when the usual rework goes to another step", async () => {
    await porosityReworksAtPolishing();
    await showDefects();
    expect(within(rowOf("Porosity")).getByText("Rework at Polishing")).toBeInTheDocument();
  });

  it("opens a defect's panel from its name, and from anywhere else on its row", async () => {
    await showDefects();
    await userEvent.click(screen.getByRole("button", { name: "Scratch" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Scratch" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Scratch"));

    await userEvent.click(within(rowOf("Porosity")).getByText("Final QC in Standard production"));
    expect(await screen.findByRole("heading", { level: 2, name: "Porosity" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: /^Discard/ })).not.toBeInTheDocument();
  });

  it("opens an empty panel from New defect, and asks before a row drops what was typed", async () => {
    await showDefects();
    await userEvent.click(screen.getByRole("button", { name: "New defect" }));
    expect(await screen.findByRole("heading", { level: 2, name: "New defect" })).toBeInTheDocument();
    const name = screen.getByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("");
    await userEvent.type(name, "Bubbles");

    await userEvent.click(within(rowOf("Scratch")).getByText("Finish in Standard production, Polishing (usual)"));
    expect(await screen.findByRole("dialog", { name: "Discard this new defect?" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Bubbles");

    await userEvent.click(within(rowOf("Scratch")).getByText("Finish in Standard production, Polishing (usual)"));
    await userEvent.click(await screen.findByRole("button", { name: "Discard" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Scratch" })).toBeInTheDocument();
  });

  it("keeps the address when a panel opens", async () => {
    const address = window.location.href;
    await showDefects();
    await userEvent.click(screen.getByRole("button", { name: "Crack" }));
    await screen.findByRole("heading", { level: 2, name: "Crack" });
    expect(window.location.href).toBe(address);
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("turns a used defect off, naming where it stays, and turns it on again", async () => {
    await showDefects();
    await userEvent.click(menuOf("Scratch"));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Turn off" }));
    expect(screen.queryByRole("menuitem", { name: "Rename" })).not.toBeInTheDocument();
    const dialog = await screen.findByRole("alertdialog", { name: "Turn off Scratch?" });
    expect(dialog).toHaveTextContent("It can’t be added to workflows any more. Where it’s used now, it stays: Finish in Standard production, Polishing (usual).");
    await userEvent.click(within(dialog).getByRole("button", { name: "Turn off" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await waitFor(() => expect(within(rowOf("Scratch")).getByText("Off")).toBeInTheDocument());

    await userEvent.click(menuOf("Scratch"));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Turn on" }));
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
    renderAs(STAFF, <DefectsPage />);
    expect(await screen.findByText("No defects yet")).toBeInTheDocument();
    expect(screen.getByText(/A defect is a reason a piece fails a check, such as Scratch\./)).toBeInTheDocument();
  });

  it("says so, with Try again, when the defects can't be loaded", async () => {
    server.use(http.get(`${FAKE_API_URL}/workflow/defects`, () => FAILED(500)));
    renderAs(STAFF, <DefectsPage />);
    expect(await screen.findByText("Defects couldn’t be loaded.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("shows no New defect and no ⋯ menu to someone who can only read", async () => {
    renderAs(WORKFLOW_READER, <DefectsPage />);
    await screen.findByRole("button", { name: "Crack" });
    expect(screen.queryByRole("button", { name: "New defect" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^More for/ })).not.toBeInTheDocument();
    expect(navigation.notFound).not.toHaveBeenCalled();
  });

  it("is not found without workflow.read", async () => {
    renderAs(CLERK, <DefectsPage />);
    await waitFor(() => expect(navigation.notFound).toHaveBeenCalled());
  });

  it("stacks each defect's name, outcome, Used in and status in one cell below 640px", async () => {
    setScreenWidth(375);
    await showDefects();
    const cells = rowOf("Scratch").querySelectorAll("td");
    expect(cells).toHaveLength(2);
    const stacked = within(cells[0]! as HTMLElement);
    expect(stacked.getByText("Rework at this step")).toBeInTheDocument();
    expect(stacked.getByText("Finish in Standard production, Polishing (usual)")).toBeInTheDocument();
    expect(stacked.getByText("Active")).toBeInTheDocument();
  });
});
