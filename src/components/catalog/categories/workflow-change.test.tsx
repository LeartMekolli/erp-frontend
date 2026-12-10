import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LUNA_LOGO_ID } from "../../../../test/fake-erp-api/catalog-items";
import { STAFF } from "../../../../test/fake-erp-api/seed";
import { setScreenWidth } from "../../../../test/media";
import { renderAs, WithMe } from "../../../../test/render";

import { WorkflowChange, type WorkflowChangeProps } from "./workflow-change";

afterEach(() => {
  vi.unstubAllGlobals();
});

function setup(props: Partial<WorkflowChangeProps> = {}) {
  setScreenWidth(1280);
  const onSave = vi.fn<WorkflowChangeProps["onSave"]>().mockResolvedValue(undefined);
  renderAs(
    STAFF,
    <WithMe>
      <WorkflowChange current={{ id: "w-1", name: "Standard production" }} onSave={onSave} {...props} />
    </WithMe>,
  );
  return onSave;
}

describe("WorkflowChange", () => {
  it("shows the current workflow's name, and None for no workflow", async () => {
    setup({ current: null });
    expect(await screen.findByText("None")).toBeInTheDocument();
  });

  it("has no Change when the person can't change it", async () => {
    setup({ canChange: false });
    expect(await screen.findByText("Standard production")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change workflow" })).not.toBeInTheDocument();
  });

  it("shows what the caller puts beside Change", async () => {
    setup({ extra: <button type="button">Use the category&apos;s</button> });
    expect(await screen.findByRole("button", { name: "Use the category's" })).toBeInTheDocument();
  });

  it("hands the picked workflow to onSave and closes once it is saved", async () => {
    const onSave = setup({ notAffected: [{ id: LUNA_LOGO_ID, name: "Luna logo stand", active: true }] });
    await userEvent.click(await screen.findByRole("button", { name: "Change workflow" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Change workflow" }));
    expect(dialog.getByText("Luna logo stand has its own workflow: not affected")).toBeInTheDocument();
    await dialog.findByRole("option", { name: "Cast metal parts" });
    await userEvent.selectOptions(dialog.getByLabelText("New workflow"), "Cast metal parts");
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0]![0]).toMatch(/^[0-9a-f-]{36}$/);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Change workflow" })).not.toBeInTheDocument());
  });

  it("keeps the dialog open with erp-api's words when the save is refused for another reason", async () => {
    const onSave = setup();
    onSave.mockRejectedValue({ type: "about:blank", title: "Not Found", status: 404, detail: "Workflow not found" });
    await userEvent.click(await screen.findByRole("button", { name: "Change workflow" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Change workflow" }));
    await dialog.findByRole("option", { name: "Cast metal parts" });
    await userEvent.selectOptions(dialog.getByLabelText("New workflow"), "Cast metal parts");
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("Workflow not found");
  });
});
