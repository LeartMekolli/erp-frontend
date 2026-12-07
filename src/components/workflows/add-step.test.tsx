import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WORKFLOW } from "../../../test/fake-erp-api/production";
import { FAKE_API_URL, STAFF, WORKFLOW_READER } from "../../../test/fake-erp-api/seed";
import { fakeState } from "../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../test/media";
import { server } from "../../../test/msw";
import { renderAs } from "../../../test/render";

import { WorkflowPage } from "./workflow-page";

const navigation = vi.hoisted(() => ({ id: "" }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: navigation.id }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => `/workflows/${navigation.id}`,
  notFound: vi.fn(),
}));

let creates = 0;
beforeEach(() => {
  navigation.id = WORKFLOW.id;
  setScreenWidth(1280);
  creates = 0;
  server.events.on("request:start", ({ request }) => {
    if (request.method === "POST" && new URL(request.url).pathname.endsWith("/workflow/step-types")) creates += 1;
  });
});
afterEach(() => server.events.removeAllListeners());

const row = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}\\b`) });

async function openForm() {
  await screen.findByRole("heading", { level: 1, name: "Standard production" });
  await userEvent.click(screen.getByRole("button", { name: "Add step" }));
  const form = await screen.findByRole("dialog", { name: "Add a step" });
  const combobox = within(form).getByRole("combobox", { name: "Step" });
  return { form, combobox, add: () => within(form).getByRole("button", { name: "Add step" }) };
}

const who = (form: HTMLElement, name: "A partner" | "In-house") => within(form).getByRole("button", { name });

describe("Add step", () => {
  it("lists the steps that match what is typed", async () => {
    renderAs(STAFF, <WorkflowPage />);
    const { form, combobox } = await openForm();
    await userEvent.type(combobox, "pol");
    expect(await within(form).findByRole("option", { name: /Polishing/ })).toBeInTheDocument();
    expect(within(form).queryByRole("option", { name: /Packing/ })).not.toBeInTheDocument();
  });

  it("offers no Create for a name that is on the list in another case", async () => {
    renderAs(STAFF, <WorkflowPage />);
    const { form, combobox } = await openForm();
    await userEvent.type(combobox, "polishing");
    expect(await within(form).findByRole("option", { name: /Polishing/ })).toBeInTheDocument();
    expect(within(form).queryByRole("option", { name: /Create/ })).not.toBeInTheDocument();
  });

  it("offers Create for a name that isn't there, and says a new step isn't priced", async () => {
    renderAs(STAFF, <WorkflowPage />);
    const { form, combobox } = await openForm();
    await userEvent.type(combobox, "Engr");
    expect(await within(form).findByRole("option", { name: "Create “Engr”" })).toBeInTheDocument();
    expect(within(form).getByText("No step on the list matches. A new step isn’t priced yet, so it always runs.")).toBeInTheDocument();
  });

  it("keeps Add off until a step is picked, and starts Who does it on that step's own setting", async () => {
    renderAs(STAFF, <WorkflowPage />);
    const { form, combobox, add } = await openForm();
    expect(add()).toBeDisabled();
    await userEvent.type(combobox, "pol");
    await userEvent.click(await within(form).findByRole("option", { name: /Polishing/ }));
    // Polishing's usual settings are in-house.
    expect(who(form, "In-house")).toHaveAttribute("aria-pressed", "true");
    expect(who(form, "A partner")).toHaveAttribute("aria-pressed", "false");
    expect(add()).toBeEnabled();

    await userEvent.click(who(form, "A partner"));
    expect(who(form, "A partner")).toHaveAttribute("aria-pressed", "true");
    expect(add()).toBeEnabled();
  });

  it("keeps Add off for a new name until who does it is chosen", async () => {
    renderAs(STAFF, <WorkflowPage />);
    const { form, combobox, add } = await openForm();
    await userEvent.type(combobox, "Engraving");
    await userEvent.click(await within(form).findByRole("option", { name: "Create “Engraving”" }));
    expect(add()).toBeDisabled();
    await userEvent.click(who(form, "In-house"));
    expect(add()).toBeEnabled();
  });

  it("brings the picked step's usual settings: its checks and defects, as In-house", async () => {
    renderAs(STAFF, <WorkflowPage />);
    const { form, combobox, add } = await openForm();
    await userEvent.type(combobox, "pol");
    await userEvent.click(await within(form).findByRole("option", { name: /Polishing/ }));
    await userEvent.click(add());

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a step" })).not.toBeInTheDocument());
    expect(row("Polishing")).toHaveTextContent("In-house");
    const checks = within(screen.getByRole("region", { name: "Checks" }));
    expect(checks.getByText("Surface smooth")).toBeInTheDocument();
    const fails = within(screen.getByRole("region", { name: "When a piece fails" }));
    expect(fails.getByText("Scratch")).toBeInTheDocument();
    expect(fails.getByText("Rework: back to Polishing")).toBeInTheDocument();
    expect(screen.getByText("12 minutes a piece")).toBeInTheDocument();
  });

  it("reads Adding… and keeps the button off while the step's settings load", async () => {
    // The settings never arrive, so the form stays as it is while it waits.
    server.use(http.get(`${FAKE_API_URL}/workflow/step-types/:id`, () => new Promise<Response>(() => {})));
    renderAs(STAFF, <WorkflowPage />);
    const { form, combobox, add } = await openForm();
    await userEvent.type(combobox, "pol");
    await userEvent.click(await within(form).findByRole("option", { name: /Polishing/ }));
    await userEvent.click(add());

    expect(await within(form).findByRole("button", { name: "Adding…" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /^Polishing\b/ })).not.toBeInTheDocument();
  });

  it("adds nothing and says why when the step's settings can't be read", async () => {
    server.use(
      http.get(`${FAKE_API_URL}/workflow/step-types/:id`, () =>
        HttpResponse.json({ type: "about:blank", title: "Internal Server Error", status: 500, detail: "The step couldn't be read." }, { status: 500 }),
      ),
    );
    renderAs(STAFF, <WorkflowPage />);
    const { form, combobox, add } = await openForm();
    await userEvent.type(combobox, "pol");
    await userEvent.click(await within(form).findByRole("option", { name: /Polishing/ }));
    await userEvent.click(add());

    expect(await within(form).findByRole("alert")).toHaveTextContent("The step couldn't be read.");
    expect(add()).toBeEnabled();
    expect(screen.queryByRole("button", { name: /^Polishing\b/ })).not.toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Steps" })).getAllByRole("listitem")).toHaveLength(4);
  });

  it("adds a step from the list at the end, marked New and open beside the outline", async () => {
    renderAs(STAFF, <WorkflowPage />);
    const { form, combobox, add } = await openForm();
    await userEvent.type(combobox, "pol");
    await userEvent.click(await within(form).findByRole("option", { name: /Polishing/ }));
    await userEvent.click(who(form, "In-house"));
    await userEvent.click(add());

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a step" })).not.toBeInTheDocument());
    const added = row("Polishing");
    expect(added).toHaveTextContent("In-house · Runs when priced");
    expect(added).toHaveTextContent("New");
    expect(added).toHaveAttribute("aria-current", "true");
    const items = within(screen.getByRole("region", { name: "Steps" })).getAllByRole("listitem");
    expect(items).toHaveLength(5);
    expect(items[4]).toContainElement(added);
    expect(creates).toBe(0);
  });

  it("adds the step it matches when a name is typed in full, with no click on the list", async () => {
    renderAs(STAFF, <WorkflowPage />);
    const { form, combobox, add } = await openForm();
    await userEvent.type(combobox, "POLISHING");
    await userEvent.click(who(form, "A partner"));
    await userEvent.click(add());
    await waitFor(() => expect(row("Polishing")).toHaveTextContent("Partner · Runs when priced"));
    expect(creates).toBe(0);
  });

  it("creates a step type once and adds it as a partner step that always runs", async () => {
    renderAs(STAFF, <WorkflowPage />);
    const { form, combobox, add } = await openForm();
    await userEvent.type(combobox, "Engraving");
    await userEvent.click(await within(form).findByRole("option", { name: "Create “Engraving”" }));
    await userEvent.click(who(form, "A partner"));
    await userEvent.click(add());

    await waitFor(() => expect(row("Engraving")).toHaveTextContent("Partner · Always runs"));
    expect(row("Engraving")).toHaveTextContent("New");
    expect(creates).toBe(1);
    expect(screen.queryByText(/There’s already a step called/)).not.toBeInTheDocument();
  });

  it("adds the existing step, with its usual settings, when erp-api says the name is taken, and says so", async () => {
    renderAs(STAFF, <WorkflowPage />);
    const { form, combobox, add } = await openForm();
    // Once the list is here, someone else makes the step: this page's list doesn't have it, so Create is offered.
    await within(form).findByRole("option", { name: /Polishing/ });
    const made = fakeState().workflows.createStepType({
      name: "Engraving",
      description: "Laser engraving",
      done_by: "workspace",
      checklist: [{ key: "legible", label: "Legible", kind: "yes_no", required: true, passing_answer: true }],
    });
    expect(made.ok).toBe(true);
    await userEvent.type(combobox, "Engraving");
    await userEvent.click(await within(form).findByRole("option", { name: "Create “Engraving”" }));
    await userEvent.click(who(form, "In-house"));
    await userEvent.click(add());

    await waitFor(() => expect(row("Engraving")).toHaveTextContent("In-house · Always runs"));
    expect(await screen.findByText("There’s already a step called Engraving, so it was added instead.")).toBeInTheDocument();
    // It is an existing step, so its settings came with it.
    expect(within(screen.getByRole("region", { name: "Checks" })).getByText("Legible")).toBeInTheDocument();
    expect(screen.getByText("Laser engraving")).toBeInTheDocument();
  });

  it("gives a step made from a new name no settings", async () => {
    renderAs(STAFF, <WorkflowPage />);
    const { form, combobox, add } = await openForm();
    await userEvent.type(combobox, "Engraving");
    await userEvent.click(await within(form).findByRole("option", { name: "Create “Engraving”" }));
    await userEvent.click(who(form, "A partner"));
    await userEvent.click(add());

    await waitFor(() => expect(row("Engraving")).toBeInTheDocument());
    expect(within(screen.getByRole("region", { name: "Checks" })).getByText("None")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "When a piece fails" })).getByText("None")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "What couldn't be added" })).not.toBeInTheDocument();
  });

  it("closes without a change on Escape and on Cancel", async () => {
    renderAs(STAFF, <WorkflowPage />);
    const { form, combobox } = await openForm();
    await userEvent.type(combobox, "pol");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a step" })).not.toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Add step" }));
    const again = await screen.findByRole("dialog", { name: "Add a step" });
    await userEvent.click(within(again).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a step" })).not.toBeInTheDocument());
    expect(form).not.toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Steps" })).getAllByRole("listitem")).toHaveLength(4);
  });

  it("adds the same step twice as two rows", async () => {
    renderAs(STAFF, <WorkflowPage />);
    for (let n = 0; n < 2; n += 1) {
      const { form, combobox, add } = await openForm();
      await userEvent.type(combobox, "polishing");
      await userEvent.click(who(form, "In-house"));
      await userEvent.click(add());
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a step" })).not.toBeInTheDocument());
    }
    expect(screen.getAllByRole("button", { name: /^Polishing\b/ })).toHaveLength(2);
    expect(within(screen.getByRole("region", { name: "Steps" })).getAllByRole("listitem")).toHaveLength(6);
  });

  it("has no Add step for someone who can only read", async () => {
    renderAs(WORKFLOW_READER, <WorkflowPage />);
    await screen.findByRole("heading", { level: 1, name: "Standard production" });
    expect(screen.queryByRole("button", { name: "Add step" })).not.toBeInTheDocument();
  });
});
