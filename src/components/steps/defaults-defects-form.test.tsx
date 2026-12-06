import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { DefaultDefect } from "@/lib/workflows/defaults";
import { useDefects, useStepTypeList } from "@/lib/workflows/queries";

import { uuid } from "../../../test/fake-erp-api/orders-seed";
import { STAFF } from "../../../test/fake-erp-api/seed";
import { renderAs } from "../../../test/render";

import { DefaultsDefectsForm } from "./defaults-defects-form";

const SCRATCH = uuid("b3b3b3b3", 1);
const OLD_CRACK = uuid("b3b3b3b3", 4);
const FINISH = uuid("b1b1b1b1", 2);

const FRAME = { editing: true, canEdit: true, quiet: false, errors: [], onEdit: vi.fn(), read: null };

const scratch: DefaultDefect = { defect_id: SCRATCH, name: "Scratch", outcome: "rework", rework_to_step_type_id: null };

/** The form, once the defects and the step types it reads have loaded from the fake API. */
function Form({ value, onDone, stepTypeId }: { value: DefaultDefect[]; onDone: (value: DefaultDefect[]) => void; stepTypeId?: string | null }) {
  const defects = useDefects();
  const stepTypes = useStepTypeList();
  if (!defects.data || !stepTypes.data) return null;
  return <DefaultsDefectsForm frame={FRAME} value={value} defects={defects.data} stepTypes={stepTypes.data} stepTypeId={stepTypeId} onDone={onDone} onCancel={vi.fn()} />;
}

async function show(value: DefaultDefect[], stepTypeId?: string | null) {
  const onDone = vi.fn<(value: DefaultDefect[]) => void>();
  renderAs(STAFF, <Form value={value} onDone={onDone} stepTypeId={stepTypeId} />);
  const form = within(await screen.findByRole("form", { name: "When a piece fails" }));
  return { form, onDone };
}

describe("DefaultsDefectsForm", () => {
  it("sends a rework back to a step, and Scrap clears where it goes back to", async () => {
    const { form, onDone } = await show([scratch]);
    const goesBack = form.getByRole("combobox", { name: "Scratch: goes back to" });
    expect(goesBack).toHaveValue("");
    // The first option is "This step"; the others are the steps.
    expect(within(goesBack).getByRole("option", { name: "This step" })).toBeInTheDocument();

    await userEvent.selectOptions(goesBack, "Finish");
    expect(goesBack).toHaveValue(FINISH);

    await userEvent.click(within(form.getByRole("group", { name: "Scratch: what usually happens" })).getByRole("button", { name: "Scrap" }));
    expect(form.queryByRole("combobox", { name: "Scratch: goes back to" })).not.toBeInTheDocument();

    await userEvent.click(form.getByRole("button", { name: "Done" }));
    expect(onDone).toHaveBeenCalledWith([{ defect_id: SCRATCH, name: "Scratch", outcome: "scrap", rework_to_step_type_id: null }]);
  });

  it("doesn't list the panel's own step as another step to go back to", async () => {
    const { form } = await show([scratch], FINISH);
    const goesBack = form.getByRole("combobox", { name: "Scratch: goes back to" });
    expect(within(goesBack).getByRole("option", { name: "This step" })).toBeInTheDocument();
    expect(within(goesBack).queryByRole("option", { name: "Finish" })).not.toBeInTheDocument();
    expect(within(goesBack).getByRole("option", { name: "Polishing" })).toBeInTheDocument();
  });

  it("keeps the step a rework goes back to when Done is pressed", async () => {
    const { form, onDone } = await show([scratch]);
    await userEvent.selectOptions(form.getByRole("combobox", { name: "Scratch: goes back to" }), "Finish");
    await userEvent.click(form.getByRole("button", { name: "Done" }));
    expect(onDone).toHaveBeenCalledWith([{ defect_id: SCRATCH, name: "Scratch", outcome: "rework", rework_to_step_type_id: FINISH }]);
  });

  it("marks a turned-off defect Off and keeps it", async () => {
    const oldCrack: DefaultDefect = { defect_id: OLD_CRACK, name: "Old crack", outcome: "scrap", rework_to_step_type_id: null };
    const { form, onDone } = await show([oldCrack]);
    expect(await form.findByText("Off")).toBeInTheDocument();
    await userEvent.click(form.getByRole("button", { name: "Done" }));
    expect(onDone).toHaveBeenCalledWith([oldCrack]);
  });

  it("removes a defect from the list", async () => {
    const { form, onDone } = await show([scratch]);
    await userEvent.click(form.getByRole("button", { name: "Remove Scratch" }));
    await userEvent.click(form.getByRole("button", { name: "Done" }));
    expect(onDone).toHaveBeenCalledWith([]);
  });

  it("says a defect made by name is made now, even if the form is cancelled", async () => {
    const { form, onDone } = await show([]);
    await userEvent.click(form.getByRole("button", { name: "Add defect" }));
    await userEvent.type(await screen.findByRole("combobox", { name: "Defect" }), "Deep scratch");
    await userEvent.click(await screen.findByRole("option", { name: "Create “Deep scratch”" }));

    expect(await form.findByText("Deep scratch is created now, even if you cancel.")).toBeInTheDocument();
    // A new defect usually reworks at the same step.
    expect(form.getByRole("combobox", { name: "Deep scratch: goes back to" })).toHaveValue("");

    await userEvent.click(form.getByRole("button", { name: "Done" }));
    expect(onDone).toHaveBeenCalledWith([expect.objectContaining({ name: "Deep scratch", outcome: "rework", rework_to_step_type_id: null })]);
  });
});
