import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WORKFLOW } from "../../../test/fake-erp-api/production";
import { FAKE_API_URL, STAFF, WORKFLOW_READER } from "../../../test/fake-erp-api/seed";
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

  it("keeps Add off until a step and who does it are both chosen", async () => {
    renderAs(STAFF, <WorkflowPage />);
    const { form, combobox, add } = await openForm();
    expect(add()).toBeDisabled();
    await userEvent.type(combobox, "pol");
    await userEvent.click(await within(form).findByRole("option", { name: /Polishing/ }));
    expect(add()).toBeDisabled();
    await userEvent.click(who(form, "In-house"));
    expect(who(form, "In-house")).toHaveAttribute("aria-pressed", "true");
    expect(add()).toBeEnabled();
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

  it("adds the existing step when erp-api says the name is taken, and says so", async () => {
    server.use(
      http.post(`${FAKE_API_URL}/workflow/step-types`, () =>
        HttpResponse.json(
          {
            type: "about:blank",
            title: "Conflict",
            status: 409,
            code: "name_taken",
            detail: "A step with this name already exists",
            step_type: { id: "0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f", key: "engraving", name: "Engraving", priced: true, active: true },
          },
          { status: 409 },
        ),
      ),
    );
    renderAs(STAFF, <WorkflowPage />);
    const { form, combobox, add } = await openForm();
    await userEvent.type(combobox, "Engraving");
    await userEvent.click(await within(form).findByRole("option", { name: "Create “Engraving”" }));
    await userEvent.click(who(form, "In-house"));
    await userEvent.click(add());

    await waitFor(() => expect(row("Engraving")).toHaveTextContent("In-house · Runs when priced"));
    expect(await screen.findByText("There’s already a step called Engraving, so it was added instead.")).toBeInTheDocument();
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
