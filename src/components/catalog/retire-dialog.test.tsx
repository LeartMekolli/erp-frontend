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

  it("names the blocking rules by their words instead of counting them", () => {
    render(
      <RetireDialog
        open
        name="Polished"
        kind="option value"
        refusal={{ products: [{ id: "1", name: "Cast ring", active: true }], rules: 2, partners: [] }}
        rules={[
          {
            id: "r1",
            kind: "requires",
            value_id: "v1",
            target_value_ids: ["v2"],
            value: { id: "v1", name: "Gold 18k", active: true },
            targets: [{ id: "v2", name: "Polished", active: true }],
          },
        ]}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const lines = within(screen.getByRole("dialog"))
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(lines).toEqual(["Products: Cast ring", "Rule: Gold 18k: Only with Polished"]);
  });

  it("gives each rule a line of its own, so the 'or' inside a rule can't be mistaken for the next rule", () => {
    const rule = (id: string, valueName: string, targets: string[]) => ({
      id,
      kind: "requires" as const,
      value_id: `v-${id}`,
      target_value_ids: targets.map((_, at) => `t-${id}-${at}`),
      value: { id: `v-${id}`, name: valueName, active: true },
      targets: targets.map((target, at) => ({ id: `t-${id}-${at}`, name: target, active: true })),
    });
    render(
      <RetireDialog
        open
        name="Polished"
        kind="option value"
        refusal={{ products: [] }}
        rules={[rule("r1", "Gold 18k", ["Polished", "Raw"]), rule("r2", "Silver 925", ["Polished"])]}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const lines = within(screen.getByRole("dialog"))
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(lines).toEqual(["Rule: Gold 18k: Only with Polished or Raw", "Rule: Silver 925: Only with Polished"]);
  });

  it("lists only the kinds that block when it is told which do", () => {
    render(
      <RetireDialog
        open
        name="Polished"
        kind="option value"
        refusal={{ products: [{ id: "1", name: "Cast ring", active: true }], partners: [{ id: "2", name: "Northcast Foundry", active: true }], workflows: [{ id: "3", name: "Cast", active: true }] }}
        blocking={["products"]}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const lines = within(screen.getByRole("dialog"))
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(lines).toEqual(["Products: Cast ring"]);
  });

  it("leaves the count of rules out when the rules list is empty, as only products block", () => {
    render(<RetireDialog open name="Polished" kind="option value" refusal={{ products: [{ id: "1", name: "Cast ring", active: true }], rules: 2 }} rules={[]} onConfirm={vi.fn()} onClose={vi.fn()} />);
    const lines = within(screen.getByRole("dialog"))
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(lines).toEqual(["Products: Cast ring"]);
  });

  it("says so when the refusal names nothing", () => {
    setup({});
    expect(screen.getByText("Something still uses this material.")).toBeInTheDocument();
  });
});
