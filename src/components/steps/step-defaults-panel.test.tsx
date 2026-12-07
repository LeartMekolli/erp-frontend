import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "@/lib/api/client";
import { idempotencyHeader, newIdempotencyKey } from "@/lib/api/idempotency";
import type { ReplaceStepTypeBody } from "@/lib/api/schema-types";
import { useStepTypeList } from "@/lib/workflows/queries";

import { uuid } from "../../../test/fake-erp-api/orders-seed";
import { FAKE_API_URL, POLISHING_SKILL_ID, PRICING_EDITOR, STAFF, WORKFLOW_EDITOR, WORKFLOW_READER } from "../../../test/fake-erp-api/seed";
import { fakeState } from "../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../test/media";
import { server } from "../../../test/msw";
import { renderAs, signInAs } from "../../../test/render";

import { StepDefaultsPanel } from "./step-defaults-panel";

const POLISHING = uuid("b1b1b1b1", 5);
const SCRATCH = uuid("b3b3b3b3", 1);
const POROSITY = uuid("b3b3b3b3", 2);
const STEP_TYPE_URL = `${FAKE_API_URL}/workflow/step-types/:id`;

interface Sent {
  method: string;
  path: string;
  key: string | null;
  body: Record<string, unknown>;
}

/** The creates and saves of step types that were sent, in order. */
const sent: Sent[] = [];
const posts = () => sent.filter((one) => one.method === "POST");
const puts = () => sent.filter((one) => one.method === "PUT");

beforeEach(() => {
  setScreenWidth(1280);
  sent.length = 0;
  server.events.on("request:start", ({ request }) => {
    const path = new URL(request.url).pathname;
    if ((request.method === "POST" || request.method === "PUT") && /^\/workflow\/step-types(\/[^/]+)?$/.test(path)) {
      void request
        .clone()
        .json()
        .then((body: Record<string, unknown>) => sent.push({ method: request.method, path, key: request.headers.get("idempotency-key"), body }));
    }
  });
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const FAILED = (status: number) => HttpResponse.json({ type: "about:blank", title: "Error", status }, { status });

/** The list's names, so a test can see that a created step is on it. */
function Names() {
  const types = useStepTypeList();
  return (
    <ul aria-label="Steps on the list">
      {types.data?.map((type) => (
        <li key={type.id}>{type.name}</li>
      ))}
    </ul>
  );
}

/** What the Steps page does with the panel: it holds which step is open, and the panel asks to close or switch. */
function Host({
  initial,
  canWrite = true,
  canPrice = false,
  seesPrices = false,
}: {
  initial: string | null;
  canWrite?: boolean;
  canPrice?: boolean;
  seesPrices?: boolean;
}) {
  const [id, setId] = useState<string | null>(initial);
  return (
    <>
      <StepDefaultsPanel stepTypeId={id} canWrite={canWrite} canPrice={canPrice} seesPrices={seesPrices} onClose={() => setId(null)} onOpen={setId} />
      <Names />
    </>
  );
}

const region = (name: string) => within(screen.getByRole("region", { name }));
const nameField = () => screen.findByRole("textbox", { name: "Name" });
const heading = (name: string) => screen.findByRole("heading", { level: 2, name });

async function type(field: HTMLElement, text: string) {
  await userEvent.clear(field);
  await userEvent.type(field, text);
}

/** Polishing's usual settings as the seed has them: in-house, one check, Scratch reworking at the same step, 12 minutes. */
const POLISHING_DEFAULTS: ReplaceStepTypeBody = {
  name: "Polishing",
  description: null,
  done_by: "workspace",
  required_skill_id: null,
  expected_minutes: "12",
  checklist: [{ key: "surface_smooth", label: "Surface smooth", kind: "yes_no", required: true, passing_answer: true }],
  defects: [{ defect_id: SCRATCH, outcome: "rework", rework_to_step_type_id: null }],
  pass: { min_photos: 0, comment_required: false },
  fail: { min_photos: 0, comment_required: false },
  customer: { visible: false },
  sampling: null,
  sop_file_version_id: null,
};

/** Sets up state in the fake API: Polishing's usual settings, with some of them changed. Sign in first. */
async function setPolishing(changes: Partial<ReplaceStepTypeBody>) {
  const { response } = await api.PUT("/workflow/step-types/{id}", {
    params: { path: { id: POLISHING }, header: idempotencyHeader(newIdempotencyKey()) },
    body: { ...POLISHING_DEFAULTS, ...changes },
  });
  expect(response.status).toBe(200);
}

/** Polishing's panel, once it has loaded; returns its Name field. */
async function openPolishing() {
  renderAs(STAFF, <Host initial={POLISHING} />);
  const name = await nameField();
  await waitFor(() => expect(name).toHaveValue("Polishing"));
  return name;
}

describe("StepDefaultsPanel", () => {
  describe("a new step", () => {
    it("creates it with one POST carrying the name, description, who does it and its checks, then shows it with Save", async () => {
      renderAs(STAFF, <Host initial="new" />);
      await heading("New step");
      await userEvent.type(await nameField(), "Lacquering");
      await userEvent.type(screen.getByRole("textbox", { name: "Description" }), "Clear coat");
      await userEvent.click(within(screen.getByRole("group", { name: "Who usually does it" })).getByRole("button", { name: "In-house" }));

      await userEvent.click(region("Checks").getByRole("button", { name: "Edit" }));
      const form = within(screen.getByRole("form", { name: "Checks" }));
      await userEvent.click(form.getByRole("button", { name: "Add check" }));
      await userEvent.click(form.getByRole("button", { name: /^Yes\/No/ }));
      await userEvent.type(form.getByRole("textbox", { name: "Label" }), "Coat even");
      await userEvent.click(form.getByRole("button", { name: "Keep check" }));
      await userEvent.click(form.getByRole("button", { name: "Done" }));

      await userEvent.click(screen.getByRole("button", { name: "Create step" }));
      await waitFor(() => expect(posts()).toHaveLength(1));
      const { body } = posts()[0]!;
      expect(body).toMatchObject({
        name: "Lacquering",
        description: "Clear coat",
        done_by: "workspace",
        checklist: [{ key: "coat_even", label: "Coat even", kind: "yes_no", required: true, passing_answer: true }],
      });
      expect(body).not.toHaveProperty("sop_file_version_id");

      // The panel shows the step that was made, with Save, and the list has it.
      expect(await heading("Lacquering")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Create step" })).not.toBeInTheDocument();
      expect(within(screen.getByRole("list", { name: "Steps on the list" })).getByText("Lacquering")).toBeInTheDocument();
    });

    it("sends one POST with one Idempotency-Key when Create is pressed twice", async () => {
      renderAs(STAFF, <Host initial="new" />);
      await userEvent.type(await nameField(), "Lacquering");
      await userEvent.dblClick(screen.getByRole("button", { name: "Create step" }));

      await heading("Lacquering");
      expect(posts()).toHaveLength(1);
      expect(posts()[0]!.key).toEqual(expect.any(String));
    });

    it("turns Create off while offline, says so, and keeps what was typed", async () => {
      renderAs(STAFF, <Host initial="new" />);
      await userEvent.type(await nameField(), "Lacquering");
      await userEvent.type(screen.getByRole("textbox", { name: "Description" }), "Clear coat");

      const offline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      act(() => {
        window.dispatchEvent(new Event("offline"));
      });
      expect(screen.getByRole("button", { name: "Create step" })).toBeDisabled();
      expect(screen.getByText("You're offline. Check your connection and try again.")).toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Lacquering");
      expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue("Clear coat");

      offline.mockReturnValue(true);
      act(() => {
        window.dispatchEvent(new Event("online"));
      });
      expect(screen.getByRole("button", { name: "Create step" })).toBeEnabled();
      expect(posts()).toHaveLength(0);
    });

    it("asks to enter a name instead of sending a blank one", async () => {
      renderAs(STAFF, <Host initial="new" />);
      await nameField();
      await userEvent.click(screen.getByRole("button", { name: "Create step" }));
      expect(await screen.findByText("Enter a name.")).toBeInTheDocument();
      expect(posts()).toHaveLength(0);
    });
  });

  describe("saving an existing step", () => {
    it("sends every default Polishing had when only its name changed", async () => {
      signInAs(STAFF);
      // Every default is set, so a field the panel dropped from the body would show here.
      await setPolishing({
        description: "Smooths the surface",
        required_skill_id: POLISHING_SKILL_ID,
        expected_minutes: "12",
        defects: [
          { defect_id: SCRATCH, outcome: "rework", rework_to_step_type_id: null },
          { defect_id: POROSITY, outcome: "scrap", rework_to_step_type_id: null },
        ],
        pass: { min_photos: 1, comment_required: true },
        fail: { min_photos: 2, comment_required: true },
        customer: { visible: true, name: "Polishing your piece", email: true },
        sampling: { inspect: 1, of_every: 5 },
      });
      sent.length = 0;

      renderAs(STAFF, <Host initial={POLISHING} />);
      const name = await nameField();
      await waitFor(() => expect(name).toHaveValue("Polishing"));
      await type(name, "Polish");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => expect(puts()).toHaveLength(1));
      expect(puts()[0]!.path).toBe(`/workflow/step-types/${POLISHING}`);
      expect(Object.keys(puts()[0]!.body).sort()).toEqual(Object.keys(POLISHING_DEFAULTS).sort());
      expect(puts()[0]!.body).toMatchObject({
        name: "Polish",
        description: "Smooths the surface",
        done_by: "workspace",
        required_skill_id: POLISHING_SKILL_ID,
        expected_minutes: "12",
        checklist: [{ key: "surface_smooth", label: "Surface smooth", kind: "yes_no", required: true, passing_answer: true }],
        defects: [
          { defect_id: SCRATCH, outcome: "rework", rework_to_step_type_id: null },
          { defect_id: POROSITY, outcome: "scrap", rework_to_step_type_id: null },
        ],
        pass: { min_photos: 1, comment_required: true },
        fail: { min_photos: 2, comment_required: true },
        customer: { visible: true, name: "Polishing your piece", email: true },
        sampling: { inspect: 1, of_every: 5 },
        sop_file_version_id: null,
      });
      expect(await screen.findByText("Saved.")).toBeInTheDocument();
      expect(await heading("Polish")).toBeInTheDocument();
    });

    it("clears the skill when who usually does it becomes a partner, so erp-api doesn't refuse it", async () => {
      signInAs(STAFF);
      await setPolishing({ required_skill_id: POLISHING_SKILL_ID });
      sent.length = 0;

      renderAs(STAFF, <Host initial={POLISHING} />);
      await nameField();
      expect(await region("Who may do it").findByText("Requires Polishing")).toBeInTheDocument();
      await userEvent.click(within(screen.getByRole("group", { name: "Who usually does it" })).getByRole("button", { name: "A partner" }));
      expect(region("Who may do it").getByText("A partner’s own team does this step.")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => expect(puts()).toHaveLength(1));
      expect(puts()[0]!.body).toMatchObject({ done_by: "partner", required_skill_id: null });
      expect(await screen.findByText("Saved.")).toBeInTheDocument();
    });

    it("brings the skill back when who usually does it goes from a partner back to in-house", async () => {
      signInAs(STAFF);
      await setPolishing({ required_skill_id: POLISHING_SKILL_ID });
      sent.length = 0;

      renderAs(STAFF, <Host initial={POLISHING} />);
      await nameField();
      expect(await region("Who may do it").findByText("Requires Polishing")).toBeInTheDocument();
      const who = within(screen.getByRole("group", { name: "Who usually does it" }));
      await userEvent.click(who.getByRole("button", { name: "A partner" }));
      expect(region("Who may do it").getByText("A partner’s own team does this step.")).toBeInTheDocument();
      await userEvent.click(who.getByRole("button", { name: "In-house" }));
      expect(region("Who may do it").getByText("Requires Polishing")).toBeInTheDocument();

      await userEvent.type(screen.getByRole("textbox", { name: "Description" }), "Smooths the surface");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(puts()).toHaveLength(1));
      expect(puts()[0]!.body).toMatchObject({ done_by: "workspace", required_skill_id: POLISHING_SKILL_ID });
      expect(await screen.findByText("Saved.")).toBeInTheDocument();
    });

    it("shows a turned-off defect kept in the defaults as Off, and Save keeps it", async () => {
      signInAs(STAFF);
      // Porosity goes into Polishing's defaults while it is on, then is turned off: erp-api allows a saved one to stay.
      await setPolishing({
        defects: [
          { defect_id: SCRATCH, outcome: "rework", rework_to_step_type_id: null },
          { defect_id: POROSITY, outcome: "scrap", rework_to_step_type_id: null },
        ],
      });
      const off = await api.PATCH("/workflow/defects/{id}", { params: { path: { id: POROSITY }, header: idempotencyHeader(newIdempotencyKey()) }, body: { active: false } });
      expect(off.response.status).toBe(200);
      sent.length = 0;

      renderAs(STAFF, <Host initial={POLISHING} />);
      await nameField();
      const fails = region("When a piece fails");
      expect(fails.getByText("Porosity")).toBeInTheDocument();
      expect(fails.getByText("Scratch")).toBeInTheDocument();
      expect(await fails.findByText("Off")).toBeInTheDocument();

      await userEvent.type(screen.getByRole("textbox", { name: "Description" }), "Smooths the surface");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(puts()).toHaveLength(1));
      expect(puts()[0]!.body).toMatchObject({
        defects: [
          { defect_id: SCRATCH, outcome: "rework", rework_to_step_type_id: null },
          { defect_id: POROSITY, outcome: "scrap", rework_to_step_type_id: null },
        ],
      });
      expect(await screen.findByText("Saved.")).toBeInTheDocument();
    });
  });

  describe("when erp-api refuses", () => {
    it("shows a 400 on a check under Checks", async () => {
      server.use(
        http.put(STEP_TYPE_URL, () =>
          HttpResponse.json({ type: "urn:problem:validation", title: "Validation failed", status: 400, errors: [{ path: "checklist.0.label", message: "Label is too long" }] }, { status: 400 }),
        ),
      );
      const name = await openPolishing();
      await type(name, "Polish");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(await region("Checks").findByText("Label is too long")).toBeInTheDocument();
      expect(region("When a piece fails").queryByText("Label is too long")).not.toBeInTheDocument();
    });

    it("shows a 400 on the name or description under that field", async () => {
      server.use(
        http.put(STEP_TYPE_URL, () =>
          HttpResponse.json(
            { type: "urn:problem:validation", title: "Validation failed", status: 400, errors: [{ path: "name", message: "Name is too long" }, { path: "description", message: "Description is too long" }] },
            { status: 400 },
          ),
        ),
      );
      const name = await openPolishing();
      await type(name, "Polish");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(await screen.findByText("Name is too long")).toBeInTheDocument();
      expect(screen.getByText("Description is too long")).toBeInTheDocument();
    });

    it("shows a taken name under Name with Open, and asks before switching with changes", async () => {
      const name = await openPolishing();
      await type(name, "Finish");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      const open = await screen.findByRole("button", { name: "Open Finish" });
      expect(screen.getByText("There’s already a step called Finish.")).toBeInTheDocument();
      await userEvent.click(open);

      expect(await screen.findByRole("dialog", { name: "Discard changes to Polishing?" })).toBeInTheDocument();
      // Still Polishing's panel (behind the prompt) until Discard is pressed.
      expect(screen.getByRole("textbox", { name: "Name", hidden: true })).toHaveValue("Finish");
      await userEvent.click(screen.getByRole("button", { name: "Discard" }));

      expect(await heading("Finish")).toBeInTheDocument();
      expect(await screen.findByRole("textbox", { name: "Name" })).toHaveValue("Finish");
      expect(screen.queryByRole("dialog", { name: /^Discard/ })).not.toBeInTheDocument();
    });

    it("keeps editing when Keep editing is pressed on that prompt", async () => {
      const name = await openPolishing();
      await type(name, "Finish");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await userEvent.click(await screen.findByRole("button", { name: "Open Finish" }));
      await userEvent.click(await screen.findByRole("button", { name: "Keep editing" }));

      expect(await screen.findByRole("textbox", { name: "Name" })).toHaveValue("Finish");
      expect(screen.queryByRole("dialog", { name: /^Discard/ })).not.toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 2, name: "Polishing" })).toBeInTheDocument();
    });

    it("answers a name that a new step shares with another with Open, and asks to discard a new step", async () => {
      renderAs(STAFF, <Host initial="new" />);
      await userEvent.type(await nameField(), "Finish");
      await userEvent.click(screen.getByRole("button", { name: "Create step" }));

      await userEvent.click(await screen.findByRole("button", { name: "Open Finish" }));
      expect(await screen.findByRole("dialog", { name: "Discard this new step?" })).toBeInTheDocument();
    });

    it("says something was removed on a 404, and keeps what was typed", async () => {
      server.use(http.put(STEP_TYPE_URL, () => FAILED(404)));
      const name = await openPolishing();
      await type(name, "Polish");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(await screen.findByText("Something here was removed; reload the list")).toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Polish");
    });

    it("says something was removed when the step itself is gone", async () => {
      server.use(http.get(STEP_TYPE_URL, () => FAILED(404)));
      renderAs(STAFF, <Host initial={POLISHING} />);
      expect(await screen.findByText("Something here was removed; reload the list")).toBeInTheDocument();
    });
  });

  describe("discarding", () => {
    it("asks on Esc with changes: Keep editing keeps the text, Discard closes", async () => {
      await openPolishing();
      await userEvent.type(screen.getByRole("textbox", { name: "Description" }), "Smooths the surface");
      await userEvent.keyboard("{Escape}");

      expect(await screen.findByRole("dialog", { name: "Discard changes to Polishing?" })).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Keep editing" }));
      expect(await screen.findByRole("textbox", { name: "Description" })).toHaveValue("Smooths the surface");
      expect(screen.queryByRole("dialog", { name: /^Discard/ })).not.toBeInTheDocument();

      await userEvent.keyboard("{Escape}");
      await userEvent.click(await screen.findByRole("button", { name: "Discard" }));
      await waitFor(() => expect(screen.queryByRole("textbox", { name: "Name" })).not.toBeInTheDocument());
    });

    it("closes without asking when nothing changed", async () => {
      await openPolishing();
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("textbox", { name: "Name" })).not.toBeInTheDocument());
    });

    it("counts a section still open as a change", async () => {
      await openPolishing();
      await userEvent.click(region("Checks").getByRole("button", { name: "Edit" }));
      // The panel's own Cancel is the last one: the section's is inside its form, higher up.
      await userEvent.click(screen.getAllByRole("button", { name: "Cancel" }).at(-1)!);
      expect(await screen.findByRole("dialog", { name: "Discard changes to Polishing?" })).toBeInTheDocument();
    });

    it("asks 'Discard this new step?' for a new step with something typed", async () => {
      renderAs(STAFF, <Host initial="new" />);
      await userEvent.type(await nameField(), "Lacq");
      await userEvent.keyboard("{Escape}");
      expect(await screen.findByRole("dialog", { name: "Discard this new step?" })).toBeInTheDocument();
    });
  });

  describe("the how-to", () => {
    it("is off on a new step, with the reason", async () => {
      renderAs(STAFF, <Host initial="new" />);
      await nameField();
      await userEvent.click(region("Customer and timing").getByRole("button", { name: "Edit" }));
      expect(screen.getByRole("button", { name: "Upload a how-to" })).toBeDisabled();
      expect(screen.getByText("Create the step first, then add its how-to")).toBeInTheDocument();
    });

    // A real upload through the fake API's storage takes longer than a plain click.
    it("says an uploaded how-to is saved with Save, sends it with Save, then opens it as a link, also without write access", async () => {
      const { rerender } = renderAs(STAFF, <Host initial={POLISHING} />);
      await nameField();
      await userEvent.click(region("Customer and timing").getByRole("button", { name: "Edit" }));
      const form = within(screen.getByRole("form", { name: "Customer and timing" }));
      await userEvent.upload(form.getByLabelText("How-to file"), new File(["how to"], "polishing-how-to.pdf", { type: "application/pdf" }));
      expect(await form.findByText("Saved with Save", {}, { timeout: 4_000 })).toBeInTheDocument();
      await userEvent.click(form.getByRole("button", { name: "Done" }));

      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(puts()).toHaveLength(1));
      expect(puts()[0]!.body.sop_file_version_id).toEqual(expect.any(String));

      await region("Customer and timing").findByRole("button", { name: /polishing-how-to\.pdf/ });
      const open = vi.spyOn(window, "open").mockReturnValue(null);
      rerender(<Host initial={POLISHING} canWrite={false} />);
      expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
      await userEvent.click(region("Customer and timing").getByRole("button", { name: /polishing-how-to\.pdf/ }));
      await waitFor(() => expect(open).toHaveBeenLastCalledWith(expect.stringContaining("http"), "_blank", "noopener,noreferrer"));
    }, 15_000);
  });

  describe("the price", () => {
    /** A seeded pricing step's id: print, finish, polishing, final_qc or packing. */
    function idOf(key: string): string {
      const answer = fakeState().pricing.list();
      if (!answer.ok) throw new Error("the fake has no steps");
      return answer.body.data.find((step) => step.key === key)!.id;
    }

    const price = () => region("Price");

    it("shows an existing step's Price section under its own heading, and says prices save on their own", async () => {
      renderAs(STAFF, <Host initial={POLISHING} canPrice seesPrices />);
      await nameField();
      expect(await screen.findByRole("heading", { level: 3, name: "Price" })).toBeInTheDocument();
      expect(screen.getByText("Prices save on their own.")).toBeInTheDocument();
      expect(await price().findByText("Default price")).toBeInTheDocument();
    });

    it("shows no Price section on a new step", async () => {
      renderAs(STAFF, <Host initial="new" canPrice seesPrices />);
      await nameField();
      expect(screen.queryByRole("heading", { level: 3, name: "Price" })).not.toBeInTheDocument();
      expect(screen.queryByText("Prices save on their own.")).not.toBeInTheDocument();
    });

    it("shows no Price section without pricing.read, and the rest of the panel as before", async () => {
      renderAs(WORKFLOW_EDITOR, <Host initial={POLISHING} />);
      const name = await nameField();
      await waitFor(() => expect(name).toHaveValue("Polishing"));
      expect(screen.queryByRole("heading", { level: 3, name: "Price" })).not.toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "Price" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    });

    it("lets someone with pricing.write but not workflow.write start pricing, with the other sections read only", async () => {
      renderAs(PRICING_EDITOR, <Host initial={idOf("packing")} canWrite={false} canPrice seesPrices />);
      const name = await nameField();
      await waitFor(() => expect(name).toHaveValue("Packing"));
      expect(name).toHaveAttribute("readonly");
      expect(region("Checks").queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();

      expect(await price().findByText("Not priced: it runs, but quotes never charge it.")).toBeInTheDocument();
      await userEvent.click(price().getByRole("button", { name: "Start pricing" }));
      expect(await screen.findByRole("dialog", { name: "Start pricing Packing" })).toBeInTheDocument();
    });

    /** Finish's panel with its Silver 925 price open in the editor and a digit typed into it. */
    async function editFinishPrice() {
      renderAs(STAFF, <Host initial={idOf("finish")} canPrice seesPrices />);
      await nameField();
      await userEvent.click(await price().findByRole("button", { name: "Edit Silver 925 price" }));
      await userEvent.type(await screen.findByRole("textbox", { name: "Fixed per piece amount" }), "1");
    }

    it("asks before closing with only the price editor changed", async () => {
      await editFinishPrice();
      await userEvent.keyboard("{Escape}");

      expect(await screen.findByRole("dialog", { name: "Discard changes to Finish?" })).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Keep editing" }));
      expect(screen.queryByRole("dialog", { name: /^Discard/ })).not.toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "Fixed per piece amount" })).toBeInTheDocument();

      await userEvent.keyboard("{Escape}");
      await userEvent.click(await screen.findByRole("button", { name: "Discard" }));
      await waitFor(() => expect(screen.queryByRole("textbox", { name: "Name" })).not.toBeInTheDocument());
    });

    it("asks once when a section and the price editor both hold changes", async () => {
      await editFinishPrice();
      await userEvent.type(screen.getByRole("textbox", { name: "Description" }), "Fine work");
      await userEvent.keyboard("{Escape}");

      expect(await screen.findByRole("dialog", { name: "Discard changes to Finish?" })).toBeInTheDocument();
      expect(screen.getAllByText(/^Discard changes to/)).toHaveLength(1);
      expect(screen.queryByText("Leave without saving?")).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Discard" }));
      await waitFor(() => expect(screen.queryByRole("textbox", { name: "Name" })).not.toBeInTheDocument());
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("closes without asking once the price editor is cancelled", async () => {
      await editFinishPrice();
      await userEvent.click(within(screen.getByRole("form", { name: /^Finish:/ })).getByRole("button", { name: "Cancel" }));
      // The editor holds a typed change, so its own prompt asks first.
      expect(await screen.findByRole("alertdialog", { name: "Leave without saving?" })).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Discard changes" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog", { name: "Leave without saving?" })).not.toBeInTheDocument());
      expect(screen.queryByRole("textbox", { name: "Fixed per piece amount" })).not.toBeInTheDocument();
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("textbox", { name: "Name" })).not.toBeInTheDocument());
    });
  });

  describe("without Edit workflows", () => {
    it("shows the same panel with no Edit, Upload, Create or Save", async () => {
      renderAs(WORKFLOW_READER, <Host initial={POLISHING} canWrite={false} />);
      const name = await nameField();
      await waitFor(() => expect(name).toHaveValue("Polishing"));
      expect(name).toHaveAttribute("readonly");
      expect(screen.getByRole("textbox", { name: "Description" })).toHaveAttribute("readonly");
      expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Upload/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Create step" })).not.toBeInTheDocument();
      expect(screen.queryByRole("group", { name: "Who usually does it" })).not.toBeInTheDocument();
      expect(screen.getByText("In-house")).toBeInTheDocument();
      expect(region("Checks").getByText("Surface smooth")).toBeInTheDocument();
    });
  });
});
