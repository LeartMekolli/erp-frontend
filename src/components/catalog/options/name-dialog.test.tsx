import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { NameDialog, type NameRefusal } from "./name-dialog";

function setup(props: { initial?: string; refusal?: NameRefusal | null; onSubmit?: (name: string) => Promise<void>; extra?: ReactNode } = {}) {
  const onSubmit = props.onSubmit ?? vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  render(
    <NameDialog
      title="New option group"
      label="Name"
      initial={props.initial ?? ""}
      submit="Create group"
      hint="Something a customer chooses."
      refusal={props.refusal ?? null}
      extra={props.extra}
      onSubmit={onSubmit}
      onClose={onClose}
    />,
  );
  return { onSubmit, onClose, dialog: within(screen.getByRole("dialog", { name: "New option group" })) };
}

describe("NameDialog", () => {
  it("sends the trimmed name and nothing before the button", async () => {
    const { onSubmit, dialog } = setup();
    expect(dialog.getByRole("button", { name: "Create group" })).toBeDisabled();
    await userEvent.type(dialog.getByLabelText("Name"), "  Engraving ");
    expect(onSubmit).not.toHaveBeenCalled();
    await userEvent.click(dialog.getByRole("button", { name: "Create group" }));
    expect(onSubmit).toHaveBeenCalledWith("Engraving");
  });

  it("keeps Save off until the name differs from the one it started with", async () => {
    const { dialog } = setup({ initial: "Finish" });
    expect(dialog.getByLabelText("Name")).toHaveValue("Finish");
    expect(dialog.getByRole("button", { name: "Create group" })).toBeDisabled();
    await userEvent.type(dialog.getByLabelText("Name"), "es");
    expect(dialog.getByRole("button", { name: "Create group" })).toBeEnabled();
  });

  it("shows the hint, and the caller's extra fields under the name", () => {
    const { dialog } = setup({ extra: <p>Extra field</p> });
    expect(dialog.getByText("Something a customer chooses.")).toBeInTheDocument();
    expect(dialog.getByText("Extra field")).toBeInTheDocument();
  });

  it("tells a refusal under the name once that name was sent, with its way out, and clears it when the name changes", async () => {
    const open = vi.fn();
    const refusal: NameRefusal = { text: "Finish already exists.", open: { label: "Open it", run: open } };
    const { dialog } = setup({ refusal });
    expect(dialog.queryByText("Finish already exists.")).not.toBeInTheDocument();

    await userEvent.type(dialog.getByLabelText("Name"), "Finish");
    await userEvent.click(dialog.getByRole("button", { name: "Create group" }));
    expect(await dialog.findByText("Finish already exists.")).toBeInTheDocument();
    expect(dialog.getByLabelText("Name")).toHaveAccessibleDescription(/Finish already exists\./);
    await userEvent.click(dialog.getByRole("button", { name: "Open it" }));
    expect(open).toHaveBeenCalledOnce();

    await userEvent.type(dialog.getByLabelText("Name"), "2");
    expect(dialog.queryByText("Finish already exists.")).not.toBeInTheDocument();
  });

  it("closes on Cancel", async () => {
    const { onClose, dialog } = setup();
    await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
