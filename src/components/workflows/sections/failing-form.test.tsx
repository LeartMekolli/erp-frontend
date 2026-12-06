import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkflowStep } from "@/lib/api/schema-types";

import { DEFECTS, STEPS, WORKFLOW } from "../../../../test/fake-erp-api/production";
import { STAFF } from "../../../../test/fake-erp-api/seed";
import { fakeState } from "../../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../../test/media";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";

import { WorkflowPage } from "../workflow-page";

const navigation = vi.hoisted(() => ({ id: "" }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: navigation.id }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => `/workflows/${navigation.id}`,
  notFound: vi.fn(),
}));

interface Sent {
  steps: { key: string; checklist: { key: string }[]; defects: { defect_id: string; outcome: string; rework_to?: string }[]; rework_targets: string[] }[];
}

/** The bodies of the saves that were sent, in order. */
const sent: Sent[] = [];
let creates = 0;

beforeEach(() => {
  navigation.id = WORKFLOW.id;
  setScreenWidth(1280);
  sent.length = 0;
  creates = 0;
  server.events.on("request:start", ({ request }) => {
    const path = new URL(request.url).pathname;
    if (request.method === "PUT" && path.endsWith("/steps")) void request.clone().json().then((body: Sent) => sent.push(body));
    if (request.method === "POST" && path.endsWith("/workflow/defects")) creates += 1;
  });
});
afterEach(() => server.events.removeAllListeners());

type Form = ReturnType<typeof within>;

const row = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}\\b`) });
const sectionOf = (name: string) => within(screen.getByRole("region", { name }));
const defectId = (key: string) => DEFECTS.find((defect) => defect.key === key)!.defect_id;

/** Porosity's usual settings send a rework back to this step type (set before the page loads its defects). */
function putPorosityBackTo(stepKey: string) {
  const type = STEPS.find((step) => step.key === stepKey)!.step_type;
  const put = fakeState().workflows.replaceDefect(defectId("porosity"), {
    name: "Porosity",
    description: "Small holes or voids in a cast surface.",
    outcome: "rework",
    rework_to_step_type_id: type.id,
  });
  expect(put.ok).toBe(true);
}

async function openPage() {
  renderAs(STAFF, <WorkflowPage />);
  await screen.findByRole("heading", { level: 1, name: "Standard production" });
}

async function openFailing(): Promise<Form> {
  await userEvent.click(sectionOf("When a piece fails").getByRole("button", { name: "Edit" }));
  return within(screen.getByRole("form", { name: "When a piece fails" }));
}

async function editFailing(step: string): Promise<Form> {
  await openPage();
  await userEvent.click(row(step));
  return openFailing();
}

/** Opens Add defect once the defects have loaded (Crack is on no step), and returns its box. */
async function openAdd(form: Form) {
  await userEvent.click(form.getByRole("button", { name: "Add defect" }));
  await screen.findByRole("option", { name: "Crack" });
  return screen.getByRole("combobox", { name: "Defect" });
}

/** What Add defect's list offers now (the form's own selects have options too, so only the list is looked at). */
const offered = () => within(screen.getByRole("listbox")).queryAllByRole("option");

const outcomeOf =(form: Form, name: string, outcome: "Rework" | "Scrap" | "Continue") => within(form.getByRole("group", { name: `${name}: what happens` })).getByRole("button", { name: outcome });
const done = (form: Form) => userEvent.click(form.getByRole("button", { name: "Done" }));

async function saveAs(version: number) {
  await userEvent.click(screen.getByRole("button", { name: `Save as version ${version}` }));
  await waitFor(() => expect(sent).toHaveLength(1));
  return sent[0]!;
}

describe("When a piece fails form", () => {
  describe("Add defect", () => {
    it("filters the list as you type and adds the pick with its usual outcome, a rework at this step", async () => {
      const form = await editFailing("Print");
      const box = await openAdd(form);
      await userEvent.type(box, "por");
      expect(screen.queryByRole("option", { name: "Crack" })).not.toBeInTheDocument();
      await userEvent.click(await screen.findByRole("option", { name: "Porosity" }));

      expect(outcomeOf(form, "Porosity", "Rework")).toHaveAttribute("aria-pressed", "true");
      expect(form.getByRole("combobox", { name: "Porosity: goes back to" })).toHaveValue("print");
      await done(form);
      expect(sectionOf("When a piece fails").getByText("Rework: back to Print")).toBeInTheDocument();
      const body = await saveAs(2);
      expect(body.steps.find((step) => step.key === "print")!.defects).toEqual([{ defect_id: defectId("porosity"), outcome: "rework", rework_to: "print" }]);
    });

    it("adds a defect whose usual outcome is Scrap as Scrap", async () => {
      const form = await editFailing("Print");
      await openAdd(form);
      await userEvent.click(screen.getByRole("option", { name: "Crack" }));

      expect(outcomeOf(form, "Crack", "Scrap")).toHaveAttribute("aria-pressed", "true");
      expect(form.queryByRole("combobox", { name: "Crack: goes back to" })).not.toBeInTheDocument();
    });

    it("sends a rework back to its usual step when that step is earlier, and offers it in May go back to", async () => {
      // Porosity's usual settings send a rework back to Print.
      putPorosityBackTo("print");
      const form = await editFailing("Packing");
      await openAdd(form);
      await userEvent.click(screen.getByRole("option", { name: "Porosity" }));

      expect(outcomeOf(form, "Porosity", "Rework")).toHaveAttribute("aria-pressed", "true");
      expect(form.getByRole("combobox", { name: "Porosity: goes back to" })).toHaveValue("print");
      expect(form.getByText("· used by Porosity").parentElement).toHaveTextContent("Print");
      expect(form.queryByRole("button", { name: "Remove Print from May go back to" })).not.toBeInTheDocument();
      expect(screen.queryByText(/goes back to this step/)).not.toBeInTheDocument();
    });

    it("sends a rework back to this step, and says why, when its usual step isn't earlier", async () => {
      // Porosity's usual settings send a rework back to Packing, which comes after Print.
      putPorosityBackTo("packing");
      const form = await editFailing("Print");
      await openAdd(form);
      await userEvent.click(screen.getByRole("option", { name: "Porosity" }));

      expect(outcomeOf(form, "Porosity", "Rework")).toHaveAttribute("aria-pressed", "true");
      expect(form.getByRole("combobox", { name: "Porosity: goes back to" })).toHaveValue("print");
      expect(form.getByText("Porosity goes back to this step: Packing isn't earlier in this workflow.")).toBeInTheDocument();
    });

    it("keeps the note on the step after Done, and Undo takes it away with the defect", async () => {
      putPorosityBackTo("packing");
      const form = await editFailing("Print");
      await openAdd(form);
      await userEvent.click(screen.getByRole("option", { name: "Porosity" }));
      await done(form);

      const note = screen.getByRole("status", { name: "What couldn't be added" });
      expect(within(note).getByText("Porosity goes back to this step: Packing isn't earlier in this workflow.")).toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Undo" }));
      expect(screen.queryByText("Porosity goes back to this step: Packing isn't earlier in this workflow.")).not.toBeInTheDocument();
    });

    it("leaves no note on the step for a defect removed before Done", async () => {
      putPorosityBackTo("packing");
      const form = await editFailing("Print");
      await openAdd(form);
      await userEvent.click(screen.getByRole("option", { name: "Porosity" }));
      await userEvent.click(form.getByRole("button", { name: "Remove Porosity" }));
      expect(form.queryByText(/goes back to this step/)).not.toBeInTheDocument();
      await done(form);

      expect(screen.queryByRole("status", { name: "What couldn't be added" })).not.toBeInTheDocument();
    });

    it("says in the screen reader text that a defect's description is from the defect's usual settings", async () => {
      const form = await editFailing("Print");
      await openAdd(form);
      await userEvent.click(screen.getByRole("option", { name: "Porosity" }));

      expect(form.getByText("From the defect's usual settings:", { exact: false })).toBeInTheDocument();
    });

    it("shows a defect's description as a hint under its name", async () => {
      const form = await editFailing("Print");
      await openAdd(form);
      await userEvent.click(screen.getByRole("option", { name: "Porosity" }));

      expect(form.getByText("Small holes or voids in a cast surface.")).toBeInTheDocument();
    });

    it("creates a name that isn't on the list once, and adds it as a rework at this step", async () => {
      const form = await editFailing("Print");
      const box = await openAdd(form);
      await userEvent.type(box, "Bubbles");
      await userEvent.click(await screen.findByRole("option", { name: "Create “Bubbles”" }));

      expect(await form.findByRole("group", { name: "Bubbles: what happens" })).toBeInTheDocument();
      expect(outcomeOf(form, "Bubbles", "Rework")).toHaveAttribute("aria-pressed", "true");
      expect(form.getByRole("combobox", { name: "Bubbles: goes back to" })).toHaveValue("print");
      expect(creates).toBe(1);
      expect(screen.queryByRole("option", { name: /Create/ })).not.toBeInTheDocument();
    });

    it("offers nothing for a defect the step has already, in any case", async () => {
      const form = await editFailing("Final QC");
      const box = await openAdd(form);
      expect(screen.queryByRole("option", { name: "Porosity" })).not.toBeInTheDocument();
      await userEvent.type(box, "porosity");
      expect(offered()).toHaveLength(0);
      expect(screen.getByText("Porosity is already on this step.")).toBeInTheDocument();
      expect(creates).toBe(0);
    });

    it("says so when the name turned out to exist, and adds that defect instead", async () => {
      const form = await editFailing("Print");
      const box = await openAdd(form);
      // Someone else makes it after this page loaded its list.
      const made = fakeState().workflows.createDefect({ name: "Voids" });
      expect(made.ok).toBe(true);
      await userEvent.type(box, "Voids");
      await userEvent.click(await screen.findByRole("option", { name: "Create “Voids”" }));

      expect(await screen.findByText("There’s already a defect called Voids, so it was added instead.")).toBeInTheDocument();
      expect(await form.findByRole("group", { name: "Voids: what happens" })).toBeInTheDocument();
    });
  });

  describe("outcomes", () => {
    it("asks where a rework goes back to from this step and the ones before it, and refuses none", async () => {
      const form = await editFailing("Final QC");
      const select = form.getByRole("combobox", { name: "Porosity: goes back to" });
      expect(within(select).getAllByRole("option").map((option) => option.textContent)).toEqual(["Pick a step", "Print", "Finish", "Final QC"]);
      expect(select).toHaveValue("finish");

      await userEvent.click(outcomeOf(form, "Porosity", "Scrap"));
      expect(form.queryByRole("combobox", { name: "Porosity: goes back to" })).not.toBeInTheDocument();
      expect(form.queryByText(/used by Porosity/)).not.toBeInTheDocument();
      await userEvent.click(outcomeOf(form, "Porosity", "Rework"));

      expect(form.getByText("Pick where it goes back to")).toBeInTheDocument();
      expect(form.getByRole("combobox", { name: "Porosity: goes back to" })).toBeInvalid();
      expect(form.getByRole("button", { name: "Done" })).toBeDisabled();

      await userEvent.selectOptions(form.getByRole("combobox", { name: "Porosity: goes back to" }), "Print");
      expect(form.queryByText("Pick where it goes back to")).not.toBeInTheDocument();
      expect(form.getByRole("button", { name: "Done" })).toBeEnabled();
      await done(form);
      expect(sectionOf("When a piece fails").getByText("Rework: back to Print")).toBeInTheDocument();
    });

    it("refuses a step that now comes after, until it is fixed", async () => {
      await openPage();
      await userEvent.click(row("Finish"));
      await userEvent.click(screen.getByRole("button", { name: "Move down" }));
      await userEvent.click(row("Final QC"));
      const form = await openFailing();

      expect(form.getByRole("combobox", { name: "Porosity: goes back to" })).toHaveValue("");
      expect(form.getByText("Porosity can only go back to this step or an earlier one.")).toBeInTheDocument();
      expect(form.getByText("Finish can only be this step or an earlier one.")).toBeInTheDocument();
      expect(form.getByRole("button", { name: "Done" })).toBeDisabled();

      await userEvent.selectOptions(form.getByRole("combobox", { name: "Porosity: goes back to" }), "Print");
      expect(form.queryByText("Porosity can only go back to this step or an earlier one.")).not.toBeInTheDocument();
      expect(form.getByRole("button", { name: "Done" })).toBeDisabled();

      await userEvent.click(form.getByRole("button", { name: "Remove Finish from May go back to" }));
      expect(form.queryByText("Finish can only be this step or an earlier one.")).not.toBeInTheDocument();
      expect(form.getByRole("button", { name: "Done" })).toBeEnabled();
      await done(form);
      expect(sectionOf("When a piece fails").getByText("Rework: back to Print")).toBeInTheDocument();
    });
  });

  describe("May go back to", () => {
    it("locks a step a defect uses, adds a step from the menu and keeps step order", async () => {
      const form = await editFailing("Final QC");
      expect(form.getByText(/used by Porosity/)).toBeInTheDocument();
      expect(form.queryByRole("button", { name: "Remove Finish from May go back to" })).not.toBeInTheDocument();

      await userEvent.click(form.getByRole("button", { name: "Add a step" }));
      expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual(["Print", "Final QC"]);
      await userEvent.click(screen.getByRole("menuitem", { name: "Print" }));
      expect(form.getByRole("button", { name: "Remove Print from May go back to" })).toBeInTheDocument();

      await done(form);
      expect(within(screen.getByRole("list", { name: "Changes" })).getByText("Final QC: when a piece fails changed")).toBeInTheDocument();
      const body = await saveAs(2);
      expect(body.steps.find((step) => step.key === "final_qc")!.rework_targets).toEqual(["print", "finish"]);
    });

    it("takes an added step away with its ×, leaving nothing to save", async () => {
      const form = await editFailing("Final QC");
      await userEvent.click(form.getByRole("button", { name: "Add a step" }));
      await userEvent.click(await screen.findByRole("menuitem", { name: "Print" }));
      await userEvent.click(form.getByRole("button", { name: "Remove Print from May go back to" }));
      expect(form.queryByRole("button", { name: "Remove Print from May go back to" })).not.toBeInTheDocument();
      await done(form);
      expect(screen.queryByRole("region", { name: "Unsaved changes" })).not.toBeInTheDocument();
    });
  });

  describe("a defect turned off after the step took it", () => {
    function withOldCrack(): WorkflowStep[] {
      const steps = structuredClone(STEPS);
      const crack = DEFECTS.find((defect) => defect.key === "old_crack")!;
      steps.find((step) => step.key === "final_qc")!.defects.push({ defect_id: crack.defect_id, key: crack.key, name: crack.name, description: null, outcome: "continue", rework_to: null });
      return steps;
    }

    beforeEach(() => {
      fakeState().workflows.writeVersionAsIs(WORKFLOW.id, withOldCrack());
    });

    it("reads Off, kept on this step, with its outcome", async () => {
      const form = await editFailing("Final QC");
      expect(await form.findByText("Off, kept on this step")).toBeInTheDocument();
      expect(outcomeOf(form, "Old crack", "Continue")).toHaveAttribute("aria-pressed", "true");
      const box = await openAdd(form);
      await userEvent.type(box, "old crack");
      expect(offered()).toHaveLength(0);
      expect(screen.getByText("Old crack is already on this step.")).toBeInTheDocument();
    });

    it("is never offered to a step that doesn't have it, and no name Create makes it again", async () => {
      const form = await editFailing("Print");
      const box = await openAdd(form);
      expect(screen.queryByRole("option", { name: "Old crack" })).not.toBeInTheDocument();
      await userEvent.type(box, "old crack");
      expect(offered()).toHaveLength(0);
      expect(screen.getByText("Old crack is turned off. Turn it on in the Defects list to add it.")).toBeInTheDocument();
      expect(creates).toBe(0);
    });

    it("can be removed, and Undo brings it back", async () => {
      const form = await editFailing("Final QC");
      await userEvent.click(form.getByRole("button", { name: "Remove Old crack" }));
      await done(form);
      expect(sectionOf("When a piece fails").queryByText("Old crack")).not.toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Undo" }));
      expect(sectionOf("When a piece fails").getByText("Old crack")).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "Unsaved changes" })).not.toBeInTheDocument();
    });

    it("stays in what is saved when only the checks were edited", async () => {
      await openPage();
      await userEvent.click(row("Final QC"));
      await userEvent.click(sectionOf("Checks").getByRole("button", { name: "Edit" }));
      const form = within(screen.getByRole("form", { name: "Checks" }));
      await userEvent.click(form.getByRole("button", { name: "Add check" }));
      await userEvent.click(form.getByRole("button", { name: /^Text/ }));
      await userEvent.type(form.getByRole("textbox", { name: "Label" }), "Notes");
      await userEvent.click(form.getByRole("button", { name: "Keep check" }));
      await done(form);

      const body = await saveAs(3);
      expect(body.steps.find((step) => step.key === "final_qc")!.defects).toEqual([
        { defect_id: defectId("porosity"), outcome: "rework", rework_to: "finish" },
        { defect_id: defectId("old_crack"), outcome: "continue" },
      ]);
    });
  });
});
