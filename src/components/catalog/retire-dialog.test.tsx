import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { RetireDialog } from "./retire-dialog";

function setup(refusal: Record<string, unknown> | null = null) {
  const onConfirm = vi.fn();
  const onClose = vi.fn();
  render(<RetireDialog open name="Silver 925" kind="material" refusal={refusal} onConfirm={onConfirm} onClose={onClose} />);
  return { onConfirm, onClose };
}

describe("RetireDialog", () => {
  it("asks first, with Keep it as the safe choice", async () => {
    const { onConfirm, onClose } = setup();
    const dialog = screen.getByRole("dialog", { name: "Retire Silver 925?" });
    expect(within(dialog).getByText("It disappears from lists and pickers. Orders and quotes already made keep it.")).toBeInTheDocument();
    const buttons = within(dialog).getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual(["Keep it", "Retire"]);

    await userEvent.click(within(dialog).getByRole("button", { name: "Retire" }));
    expect(onConfirm).toHaveBeenCalledOnce();
    await userEvent.click(within(dialog).getByRole("button", { name: "Keep it" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps it on Esc", async () => {
    const { onConfirm, onClose } = setup();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("names what still uses it, grouped, and offers no Retire", async () => {
    const { onConfirm, onClose } = setup({
      products: [
        { id: "1", name: "Cast ring", active: true },
        { id: "2", name: "Nameplate", active: true },
      ],
      option_values: [{ id: "3", name: "Silver 925", active: true }],
      step_types: [],
      partners: [],
    });
    const dialog = screen.getByRole("dialog", { name: "Silver 925 is still used, so it can't be retired:" });
    const lines = within(dialog)
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(lines).toEqual(["Products: Cast ring, Nameplate", "Option values: Silver 925"]);
    expect(within(dialog).queryByRole("button", { name: "Retire" })).not.toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole("button", { name: "Got it" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("says how many when erp-api sends a count", () => {
    setup({ products: 2 });
    expect(screen.getByText("Products: 2 products")).toBeInTheDocument();
  });

  it("says so when the refusal names nothing", () => {
    setup({});
    expect(screen.getByText("Something still uses this material.")).toBeInTheDocument();
  });
});
