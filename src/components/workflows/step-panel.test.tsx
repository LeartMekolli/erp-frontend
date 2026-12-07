import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { Change, DraftStep, Problem } from "@/lib/workflows/draft";
import { EMPTY_RULES, rulesOf, type SectionKey } from "@/lib/workflows/rules";

import { STEPS } from "../../../test/fake-erp-api/production";
import { testQueryClient } from "../../../test/render";

import { StepPanel, type StepPanelProps } from "./step-panel";

const draftStep = (key: string): DraftStep => {
  const saved = STEPS.find((step) => step.key === key)!;
  return { key, name: saved.name, stepType: saved.step_type, doneBy: saved.done_by, rules: rulesOf(saved), notes: [], saved };
};

const stepNames = new Map(STEPS.map((step) => [step.key, step.name] as const));

function panel(key: string, props: Partial<StepPanelProps> = {}) {
  const onChange = vi.fn<(change: Change) => void>();
  const onUndo = vi.fn<(cause: number) => void>();
  const onOpen = vi.fn<(section: SectionKey | null) => void>();
  const index = STEPS.findIndex((step) => step.key === key);
  render(
    <QueryClientProvider client={testQueryClient()}>
      <StepPanel
        step={draftStep(key)}
        index={index}
        count={STEPS.length}
        paid={false}
        problems={[]}
        changes={[]}
        editable
        phone={false}
        stepNames={stepNames}
        sectionErrors={new Map()}
        open={null}
        onOpen={onOpen}
        skills={new Map()}
        defects={[]}
        workflowId="workflow-1"
        onChange={onChange}
        onUndo={onUndo}
        {...props}
      />
    </QueryClientProvider>,
  );
  return { onChange, onUndo, onOpen };
}

describe("StepPanel", () => {
  it("reads Final QC in words: who, when it runs, where it sits, its failures and its photo rules", () => {
    panel("final_qc");
    expect(screen.getByRole("heading", { level: 2, name: "Final QC" })).toBeInTheDocument();
    const who = screen.getByRole("group", { name: "Who does it" });
    expect(within(who).getByRole("button", { name: "In-house" })).toHaveAttribute("aria-pressed", "true");
    expect(within(who).getByRole("button", { name: "A partner" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("Always: nobody prices it")).toBeInTheDocument();
    expect(screen.getByText("Step 3 of 4")).toBeInTheDocument();
    expect(screen.queryByText("Partner paid")).not.toBeInTheDocument();

    const checks = within(screen.getByRole("region", { name: "Checks" }));
    expect(checks.getByText("None")).toBeInTheDocument();

    const fails = within(screen.getByRole("region", { name: "When a piece fails" }));
    expect(fails.getByText("Porosity")).toBeInTheDocument();
    expect(fails.getByText("Rework: back to Finish")).toBeInTheDocument();
    expect(fails.getByText("May go back to")).toBeInTheDocument();
    expect(fails.getByText("Finish")).toBeInTheDocument();

    const photos = within(screen.getByRole("region", { name: "Photos, comments and sampling" }));
    expect(photos.getByText("To fail")).toBeInTheDocument();
    expect(photos.getByText("A comment")).toBeInTheDocument();

    const customer = within(screen.getByRole("region", { name: "Customer and timing" }));
    expect(customer.getByText("Customers see")).toBeInTheDocument();
    expect(customer.getByText("Nothing")).toBeInTheDocument();
    expect(customer.getByText("Not set")).toBeInTheDocument();
    expect(customer.getByText("How-to (SOP)")).toBeInTheDocument();

    expect(within(screen.getByRole("region", { name: "Who may do it" })).getByText("Anyone")).toBeInTheDocument();
    expect(screen.queryByText(/go into the next version unchanged/)).not.toBeInTheDocument();
  });

  it("says where partners are paid, and shows a step's checks", () => {
    panel("finish", { paid: true });
    expect(screen.getByText("Partner paid")).toBeInTheDocument();
    expect(screen.getByText("When a piece passes this step")).toBeInTheDocument();
    const checks = within(screen.getByRole("region", { name: "Checks" }));
    expect(checks.getByText("Surface smooth")).toBeInTheDocument();
    expect(checks.getByText("Yes/No: Yes passes · Required")).toBeInTheDocument();
  });

  it("reads a step added in this draft from the draft's own rules: none yet", () => {
    const added: DraftStep = { key: "engraving", name: "Engraving", stepType: { id: "t1", key: "engraving", name: "Engraving", description: null, priced: false }, doneBy: "workspace", rules: structuredClone(EMPTY_RULES), notes: [], saved: null };
    panel("final_qc", { step: added, index: 4, count: 5 });
    expect(within(screen.getByRole("region", { name: "Checks" })).getByText("None")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "When a piece fails" })).getByText("None")).toBeInTheDocument();
    expect(screen.queryByText(/A new step starts with no checks/)).not.toBeInTheDocument();
  });

  it("reads the draft's rules, not the saved step's", () => {
    const step = draftStep("finish");
    panel("finish", { step: { ...step, rules: { ...step.rules, checklist: [] } } });
    expect(within(screen.getByRole("region", { name: "Checks" })).getByText("None")).toBeInTheDocument();
  });

  it("says a partner step's people are the partner's, with no Edit", () => {
    panel("finish");
    expect(within(screen.getByRole("region", { name: "Who may do it" })).getByText("A partner’s own team does this step.")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Who may do it" })).queryByRole("button")).not.toBeInTheDocument();
  });

  it("lets a broken skill rule on a partner step be fixed: its section has Edit then", () => {
    const problem: Problem = { stepKey: "finish", kind: "skill_on_partner", text: "Only in-house steps can require a skill, and this one does.", section: "skill", cause: 0 };
    panel("finish", { problems: [problem], changes: [{ kind: "who", key: "finish", doneBy: "partner" }] });
    expect(within(screen.getByRole("region", { name: "Who may do it" })).getByRole("button", { name: "Edit" })).toBeEnabled();
  });

  it("offers Fix in the section of a broken rule beside the undo, and opens that section", async () => {
    const problem: Problem = { stepKey: "final_qc", kind: "rework_later", text: "Porosity goes back to Finish, which now comes after it.", section: "failing", cause: 0 };
    const { onOpen } = panel("final_qc", { problems: [problem], changes: [{ kind: "move", key: "finish", to: 2 }] });
    await userEvent.click(screen.getByRole("button", { name: "Fix in When a piece fails" }));
    expect(onOpen).toHaveBeenCalledWith("failing");
  });

  it("has no Fix button for a problem no section owns", () => {
    const problem: Problem = { stepKey: "finish", kind: "payout_in_house", text: "Partners are paid when Finish passes, so it has to stay a partner step.", section: null, cause: 0 };
    panel("finish", { problems: [problem], changes: [{ kind: "who", key: "finish", doneBy: "workspace" }] });
    expect(screen.queryByRole("button", { name: /^Fix in/ })).not.toBeInTheDocument();
  });

  it("disables Move up on the first step", () => {
    panel("print");
    expect(screen.getByRole("button", { name: "Move up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move down" })).toBeEnabled();
  });

  it("disables Move down on the last step", () => {
    panel("packing");
    expect(screen.getByRole("button", { name: "Move down" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move up" })).toBeEnabled();
  });

  it("sends a move to the next place, a removal and a switch", async () => {
    const { onChange } = panel("finish");
    await userEvent.click(screen.getByRole("button", { name: "Move down" }));
    expect(onChange).toHaveBeenLastCalledWith({ kind: "move", key: "finish", to: 2 });
    await userEvent.click(screen.getByRole("button", { name: "Move up" }));
    expect(onChange).toHaveBeenLastCalledWith({ kind: "move", key: "finish", to: 0 });
    await userEvent.click(screen.getByRole("button", { name: "In-house" }));
    expect(onChange).toHaveBeenLastCalledWith({ kind: "who", key: "finish", doneBy: "workspace" });
    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(onChange).toHaveBeenLastCalledWith({ kind: "remove", key: "finish" });
  });

  it("does nothing when the pressed side of the switch is pressed again", async () => {
    const { onChange } = panel("finish");
    await userEvent.click(screen.getByRole("button", { name: "A partner" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("renames through a dialog and leaves the name alone when it didn't change", async () => {
    const { onChange } = panel("packing");
    await userEvent.click(screen.getByRole("button", { name: "Rename" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename step" });
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("Packing");
    await userEvent.clear(name);
    await userEvent.type(name, "Boxing");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(onChange).toHaveBeenCalledWith({ kind: "rename", key: "packing", name: "Boxing" });
  });

  it("states the problem and undoes the change that caused it", async () => {
    const problem: Problem = { stepKey: "final_qc", kind: "rework_later", text: "Porosity goes back to Finish, which now comes after it.", section: "failing", cause: 0 };
    const { onUndo } = panel("final_qc", { problems: [problem], changes: [{ kind: "move", key: "finish", to: 2 }] });
    expect(screen.getByRole("alert")).toHaveTextContent("Porosity goes back to Finish, which now comes after it.");
    await userEvent.click(screen.getByRole("button", { name: "Undo the move" }));
    expect(onUndo).toHaveBeenCalledWith(0);
  });

  it("words the undo after what the change was", () => {
    const problem: Problem = { stepKey: "finish", kind: "payout_in_house", text: "Partners are paid when Finish passes, so it has to stay a partner step.", section: null, cause: 0 };
    panel("finish", { problems: [problem], changes: [{ kind: "who", key: "finish", doneBy: "workspace" }] });
    expect(screen.getByRole("button", { name: "Undo the switch" })).toBeInTheDocument();
  });

  it("offers Pay here on a partner step that isn't where partners are paid, and says where they are", async () => {
    const { onChange } = panel("finish", { payoutName: "Packing" });
    expect(screen.getByText("Partner paid")).toBeInTheDocument();
    expect(screen.getByText("When Packing passes")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Pay here" }));
    expect(onChange).toHaveBeenCalledWith({ kind: "payout", key: "finish" });
  });

  it("says nowhere yet when no step is paid", () => {
    panel("finish");
    expect(screen.getByText("Nowhere yet")).toBeInTheDocument();
  });

  it("has no Pay here where partners are already paid", () => {
    panel("finish", { paid: true });
    expect(screen.queryByRole("button", { name: "Pay here" })).not.toBeInTheDocument();
  });

  it("has no Pay here, and no Partner paid, on an in-house step", () => {
    panel("print");
    expect(screen.queryByRole("button", { name: "Pay here" })).not.toBeInTheDocument();
    expect(screen.queryByText("Partner paid")).not.toBeInTheDocument();
  });

  it("has no Pay here for someone who can't edit, but still says where partners are paid", () => {
    panel("finish", { editable: false, payoutName: "Packing" });
    expect(screen.getByText("When Packing passes")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pay here" })).not.toBeInTheDocument();
  });

  it("offers Choose another partner step beside the undo of a payout problem", async () => {
    const problem: Problem = { stepKey: "finish", kind: "payout_in_house", text: "Partners are paid when Finish passes, so it has to stay a partner step.", section: null, cause: 0 };
    const onChoosePartner = vi.fn();
    panel("finish", { problems: [problem], changes: [{ kind: "who", key: "finish", doneBy: "workspace" }], onChoosePartner });
    await userEvent.click(screen.getByRole("button", { name: "Choose another partner step" }));
    expect(onChoosePartner).toHaveBeenCalledTimes(1);
  });

  it("is only words for someone who can't edit: no buttons, no switch", () => {
    panel("finish", { editable: false, paid: true });
    // Reading is allowed: the saved how-to still opens.
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Finish SOP.pdf"]);
    expect(screen.queryByRole("group", { name: "Who does it" })).not.toBeInTheDocument();
    expect(screen.getByText("Partner")).toBeInTheDocument();
  });

  it("shows the step's own description under its name, labelled as the step's usual settings", () => {
    const step = draftStep("print");
    panel("print", { step: { ...step, stepType: { ...step.stepType, description: "Clear coat" } } });
    expect(screen.getByText("Clear coat")).toBeInTheDocument();
    expect(screen.getByText("From the step's usual settings")).toBeInTheDocument();
  });

  it("shows no description line for a step type without one", () => {
    panel("print");
    expect(screen.queryByText("From the step's usual settings")).not.toBeInTheDocument();
  });

  it("says what the step's usual settings couldn't bring, above its sections", () => {
    const notes = ["Porosity is turned off, so it wasn't added.", "Polisher wasn't added: partner steps have no skill."];
    panel("print", { step: { ...draftStep("print"), notes } });
    const box = screen.getByRole("status", { name: "What couldn't be added" });
    for (const note of notes) expect(within(box).getByText(note)).toBeInTheDocument();
    expect(box.compareDocumentPosition(screen.getByRole("region", { name: "Checks" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows no notes box for a step that brought everything", () => {
    panel("print");
    expect(screen.queryByRole("status", { name: "What couldn't be added" })).not.toBeInTheDocument();
  });

  it("puts the four buttons into a More menu on a phone", async () => {
    const { onChange } = panel("finish", { phone: true });
    expect(screen.queryByRole("button", { name: "Rename" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Move down" }));
    expect(onChange).toHaveBeenCalledWith({ kind: "move", key: "finish", to: 2 });
  });
});
