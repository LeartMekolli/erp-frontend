import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CLERK, FAKE_API_URL, STAFF, WORKFLOW_READER } from "../../../test/fake-erp-api/seed";
import { setScreenWidth } from "../../../test/media";
import { server } from "../../../test/msw";
import { renderAs } from "../../../test/render";

import { WorkflowsPage } from "./workflows-page";

const navigation = vi.hoisted(() => ({ notFound: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: vi.fn() }),
  usePathname: () => "/workflows",
  notFound: navigation.notFound,
}));

beforeEach(() => {
  navigation.notFound.mockReset();
  navigation.push.mockReset();
  setScreenWidth(1280);
});

const row = (name: string) => screen.getByRole("link", { name }).closest("tr")!;

const emptyList = () => server.use(http.get(`${FAKE_API_URL}/workflow/workflows`, () => HttpResponse.json({ data: [] })));

describe("WorkflowsPage", () => {
  it("lists the workflows by name with their steps, what uses them and their version", async () => {
    renderAs(STAFF, <WorkflowsPage />);
    expect(await screen.findByRole("heading", { level: 1, name: "Workflows" })).toBeInTheDocument();
    await screen.findByRole("link", { name: "Standard production" });

    const names = screen.getAllByRole("link").map((link) => link.textContent);
    expect(names.indexOf("Cast metal parts")).toBeLessThan(names.indexOf("Standard production"));

    const standard = within(row("Standard production"));
    expect(standard.getByText("4")).toBeInTheDocument();
    // Its category, and Luna logo stand, which has it as its own workflow.
    expect(standard.getByText("Printed parts and 1 product")).toBeInTheDocument();
    expect(standard.getByText(/^Version 1 · saved \d{1,2} \w{3}$/)).toBeInTheDocument();
    expect(standard.getByText("In use")).toBeInTheDocument();
    for (const name of ["Workflow", "Used in", "Steps", "Status"]) expect(screen.getByRole("columnheader", { name })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Used by" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Version" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Standard production" })).toHaveAttribute("href", expect.stringMatching(/^\/workflows\/[0-9a-f-]{36}$/));

    const cast = within(row("Cast metal parts"));
    expect(cast.getByText("None yet")).toBeInTheDocument();
    expect(cast.getByText("Not saved yet")).toBeInTheDocument();
    // The Cast metal parts category goes through it, so it is in use: the name is in the link and in the "Used in" column.
    expect(cast.getAllByText("Cast metal parts")).toHaveLength(2);
    expect(cast.getByText("In use")).toBeInTheDocument();

    expect(screen.getByText("2 workflows")).toBeInTheDocument();
  });

  it("has no tabs and only a New workflow button", async () => {
    renderAs(STAFF, <WorkflowsPage />);
    expect(await screen.findByRole("heading", { level: 1, name: "Workflows" })).toBeInTheDocument();
    await screen.findByRole("link", { name: "Standard production" });
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^New / }).map((button) => button.textContent)).toEqual(["New workflow"]);
  });

  it("clamps a long name to two lines that wrap anywhere, instead of cutting it to one", async () => {
    renderAs(STAFF, <WorkflowsPage />);
    const link = await screen.findByRole("link", { name: "Standard production" });
    expect(link.className).toContain("line-clamp-2");
    expect(link.className).toContain("[overflow-wrap:anywhere]");
    expect(link.className).not.toContain("truncate");
    // The cell keeps `max-w-0`, so a long name is cut to the column and never widens the table.
    expect(link.closest("td")!.className).toContain("max-w-0");
    expect(link).toHaveAttribute("title", "Standard production");
  });

  it("opens a workflow from anywhere on its row", async () => {
    renderAs(STAFF, <WorkflowsPage />);
    await screen.findByRole("link", { name: "Standard production" });
    const href = screen.getByRole("link", { name: "Standard production" }).getAttribute("href");
    await userEvent.click(within(row("Standard production")).getByText("Printed parts and 1 product"));
    expect(navigation.push).toHaveBeenCalledWith(href);
  });

  it("makes a workflow from a name and opens it", async () => {
    renderAs(STAFF, <WorkflowsPage />);
    await screen.findByRole("link", { name: "Standard production" });
    await userEvent.click(screen.getByRole("button", { name: "New workflow" }));

    const dialog = await screen.findByRole("dialog", { name: "New workflow" });
    expect(within(dialog).getByText("The steps a kind of product goes through. You add them next.")).toBeInTheDocument();
    const create = within(dialog).getByRole("button", { name: "Create workflow" });
    expect(create).toBeDisabled();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "   ");
    expect(create).toBeDisabled();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Engraved rings");
    expect(create).toBeEnabled();
    await userEvent.click(create);

    await waitFor(() => expect(navigation.push).toHaveBeenCalledTimes(1));
    const href = navigation.push.mock.calls[0]![0] as string;
    expect(href).toMatch(/^\/workflows\/[0-9a-f-]{36}$/);
    expect(href).not.toBe(screen.getByRole("link", { name: "Standard production" }).getAttribute("href"));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("warns about a name another workflow has, in any case, and still makes it", async () => {
    renderAs(STAFF, <WorkflowsPage />);
    await screen.findByRole("link", { name: "Standard production" });
    await userEvent.click(screen.getByRole("button", { name: "New workflow" }));

    const dialog = await screen.findByRole("dialog", { name: "New workflow" });
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await userEvent.type(name, " standard PRODUCTION ");
    const warning = "There's already a workflow called Standard production. You can still use the name.";
    expect(within(dialog).getByText(warning)).toBeInTheDocument();
    expect(name).toHaveAccessibleDescription(warning);
    expect(name).not.toHaveAttribute("aria-invalid", "true");

    await userEvent.type(name, "s");
    expect(within(dialog).queryByText(warning)).not.toBeInTheDocument();
    await userEvent.type(name, "{Backspace}");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create workflow" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledTimes(1));
  });

  it("closes the dialog with Cancel and makes nothing", async () => {
    renderAs(STAFF, <WorkflowsPage />);
    await screen.findByRole("link", { name: "Standard production" });
    await userEvent.click(screen.getByRole("button", { name: "New workflow" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("offers no New workflow to someone who can only read", async () => {
    renderAs(WORKFLOW_READER, <WorkflowsPage />);
    await screen.findByRole("link", { name: "Standard production" });
    expect(screen.queryByRole("button", { name: "New workflow" })).not.toBeInTheDocument();
    expect(navigation.notFound).not.toHaveBeenCalled();
  });

  it("is not found without workflow.read", async () => {
    renderAs(CLERK, <WorkflowsPage />);
    await waitFor(() => expect(navigation.notFound).toHaveBeenCalled());
  });

  it("says so, with Try again, when the workflows can't be loaded", async () => {
    server.use(http.get(`${FAKE_API_URL}/workflow/workflows`, () => HttpResponse.json({ type: "about:blank", title: "Error", status: 500 }, { status: 500 })));
    renderAs(STAFF, <WorkflowsPage />);
    expect(await screen.findByText("Workflows couldn't be loaded.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("explains an empty list, and points to Catalog only for someone who can make one", async () => {
    emptyList();
    const { unmount } = renderAs(STAFF, <WorkflowsPage />);
    expect(await screen.findByText("No workflows yet")).toBeInTheDocument();
    expect(screen.getByText(/A workflow is the steps a kind of product goes through, in order\./)).toHaveTextContent(
      "A workflow is the steps a kind of product goes through, in order. Make one, then pick which categories use it in Catalog.",
    );
    unmount();

    renderAs(WORKFLOW_READER, <WorkflowsPage />);
    expect(await screen.findByText("No workflows yet")).toBeInTheDocument();
    expect(screen.getByText(/A workflow is the steps a kind of product goes through, in order\./)).toHaveTextContent(
      /^A workflow is the steps a kind of product goes through, in order\.$/,
    );
  });
});
