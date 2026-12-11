import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { ApiProblem } from "@/lib/api/problem";
import type { OptionGroup, OptionRule, OptionValue } from "@/lib/api/schema-types";

import { GOLD_ID, POLISHED_ID, RAW_ID, SATIN_ID, SILVER_ID } from "../../../../test/fake-erp-api/catalog-items";
import { fakeState } from "../../../../test/fake-erp-api/state";

import { AddRule } from "./add-rule";

function groups(): OptionGroup[] {
  const answer = fakeState().catalogItems.optionGroups(new URLSearchParams("include_retired=true"));
  if (!answer.ok) throw new Error("no groups");
  return answer.body.data;
}

function rules(): OptionRule[] {
  const answer = fakeState().catalogItems.rules();
  if (!answer.ok) throw new Error("no rules");
  return answer.body.data;
}

const valueNamed = (name: string): OptionValue => groups().flatMap((group) => group.values).find((value) => value.name === name)!;

const conflict = (code: string, extra: Record<string, unknown> = {}): ApiProblem => ({ type: `urn:problem:${code}`, title: "Conflict", status: 409, code, detail: "Refused", ...extra });

async function open(onAdd = vi.fn().mockResolvedValue(undefined), value = valueNamed("Polished"), own: OptionRule[] = []) {
  render(<AddRule value={value} groups={groups()} rules={own} onAdd={onAdd} />);
  await userEvent.click(screen.getByRole("button", { name: "Add rule" }));
  return { onAdd, form: within(screen.getByRole("form", { name: `Add a rule for ${value.name}` })) };
}

describe("AddRule", () => {
  it("offers the live values of the other live groups, grouped, never a retired one", async () => {
    const { form } = await open();
    expect(form.getByRole("group", { name: "Metal" })).toBeInTheDocument();
    expect(form.getByRole("group", { name: "Material" })).toBeInTheDocument();
    expect(form.getByRole("checkbox", { name: "Silver 925" })).toBeInTheDocument();
    expect(form.getByRole("checkbox", { name: "Standard resin" })).toBeInTheDocument();
    expect(form.queryByRole("checkbox", { name: "Satin" })).not.toBeInTheDocument();
  });

  it("offers no value of the value's own group: a configuration holds one value per group", async () => {
    const { form } = await open();
    expect(form.queryByRole("group", { name: "Finish" })).not.toBeInTheDocument();
    expect(form.queryByRole("checkbox", { name: "Polished" })).not.toBeInTheDocument();
    expect(form.queryByRole("checkbox", { name: "Raw" })).not.toBeInTheDocument();
  });

  it("says what a rule will do before it is made, for one target and for several", async () => {
    const { form } = await open(undefined, valueNamed("Gold 18k"));
    await userEvent.click(form.getByRole("checkbox", { name: "Polished" }));
    expect(form.getByText("Choosing Gold 18k will need Polished.")).toBeInTheDocument();
    await userEvent.click(form.getByRole("checkbox", { name: "Raw" }));
    expect(form.getByText("Choosing Gold 18k will need Polished or Raw.")).toBeInTheDocument();
    await userEvent.click(form.getByRole("radio", { name: /Not with/ }));
    expect(form.getByText("Choosing Gold 18k rules out Polished and Raw.")).toBeInTheDocument();
  });

  it("sends the kind, the value and the targets, in the groups' order, and closes", async () => {
    const { onAdd, form } = await open();
    await userEvent.click(form.getByRole("radio", { name: /Not with/ }));
    await userEvent.click(form.getByRole("checkbox", { name: "Silver 925" }));
    await userEvent.click(form.getByRole("button", { name: "Add" }));
    expect(onAdd).toHaveBeenCalledWith({ kind: "excludes", value_id: POLISHED_ID, target_value_ids: [SILVER_ID] });
    expect(await screen.findByRole("button", { name: "Add rule" })).toBeInTheDocument();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
  });

  it("sends nothing until a value is picked", async () => {
    const { onAdd, form } = await open();
    expect(form.getByRole("button", { name: "Add" })).toBeDisabled();
    await userEvent.click(form.getByRole("button", { name: "Cancel" }));
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("doesn't offer a value that is already alone in a rule of that kind", async () => {
    const own = rules().filter((rule) => rule.value_id === GOLD_ID);
    const { form } = await open(undefined, valueNamed("Gold 18k"), own);
    // Gold 18k already requires Polished: Only with doesn't offer it, Not with does.
    expect(form.queryByRole("checkbox", { name: "Polished" })).not.toBeInTheDocument();
    await userEvent.click(form.getByRole("radio", { name: /Not with/ }));
    expect(form.getByRole("checkbox", { name: "Polished" })).toBeInTheDocument();
  });

  it("refuses a set of values that repeats a rule", async () => {
    const twoTargets: OptionRule = {
      id: "r9",
      kind: "requires",
      value_id: SILVER_ID,
      target_value_ids: [POLISHED_ID, RAW_ID],
      value: { id: SILVER_ID, name: "Silver 925", active: true },
      targets: [
        { id: POLISHED_ID, name: "Polished", active: true },
        { id: RAW_ID, name: "Raw", active: true },
      ],
    };
    const { onAdd, form } = await open(undefined, valueNamed("Silver 925"), [twoTargets]);
    await userEvent.click(form.getByRole("checkbox", { name: "Polished" }));
    await userEvent.click(form.getByRole("checkbox", { name: "Raw" }));
    expect(form.getByText("That rule already exists.")).toBeInTheDocument();
    expect(form.getByRole("button", { name: "Add" })).toBeDisabled();
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("tells a rule that exists, in words, and keeps the form", async () => {
    const { form } = await open(vi.fn().mockRejectedValue(conflict("rule_exists", { rule: rules()[0] })));
    await userEvent.click(form.getByRole("checkbox", { name: "Silver 925" }));
    await userEvent.click(form.getByRole("button", { name: "Add" }));
    expect(await form.findByRole("alert")).toHaveTextContent("That rule already exists.");
    expect(form.getByRole("checkbox", { name: "Silver 925" })).toBeChecked();
  });

  it("tells which value could never be picked, and the rule it conflicts with, when a new Not with breaks an existing Only with", async () => {
    // Gold 18k needs Polished; Polished can't also rule Gold 18k out.
    const { form } = await open(vi.fn().mockRejectedValue(conflict("rule_conflict", { rule: rules()[0] })), valueNamed("Polished"));
    await userEvent.click(form.getByRole("radio", { name: /Not with/ }));
    await userEvent.click(form.getByRole("checkbox", { name: "Gold 18k" }));
    await userEvent.click(form.getByRole("button", { name: "Add" }));
    expect(await form.findByRole("alert")).toHaveTextContent('With this rule, Gold 18k could never be picked: it conflicts with "Only with Polished".');
  });

  it("names the rule's own value when an existing Not with stands in the way of a new Only with", async () => {
    const excludes: OptionRule = {
      id: "r8",
      kind: "excludes",
      value_id: SILVER_ID,
      target_value_ids: [RAW_ID],
      value: { id: SILVER_ID, name: "Silver 925", active: true },
      targets: [{ id: RAW_ID, name: "Raw", active: true }],
    };
    const { form } = await open(vi.fn().mockRejectedValue(conflict("rule_conflict", { rule: excludes })), valueNamed("Silver 925"));
    await userEvent.click(form.getByRole("checkbox", { name: "Raw" }));
    await userEvent.click(form.getByRole("button", { name: "Add" }));
    expect(await form.findByRole("alert")).toHaveTextContent('With this rule, Silver 925 could never be picked: it conflicts with "Not with Raw".');
  });

  it("still says a value could never be picked when the refusal names no rule", async () => {
    const { form } = await open(vi.fn().mockRejectedValue(conflict("rule_conflict")), valueNamed("Gold 18k"));
    await userEvent.click(form.getByRole("checkbox", { name: "Polished" }));
    await userEvent.click(form.getByRole("button", { name: "Add" }));
    expect(await form.findByRole("alert")).toHaveTextContent("With this rule, Gold 18k could never be picked.");
  });

  it("tells a 400 on a target in the value's own group with a sentence of its own, not erp-api's (the picker never offers one)", async () => {
    const own: ApiProblem = { type: "urn:problem:validation", title: "Validation failed", status: 400, detail: "A rule cannot target a value of its own group", errors: [{ path: "target_value_ids.0", message: "must be a value of another group" }] };
    const { form } = await open(vi.fn().mockRejectedValue(own));
    await userEvent.click(form.getByRole("checkbox", { name: "Silver 925" }));
    await userEvent.click(form.getByRole("button", { name: "Add" }));
    expect(await form.findByRole("alert")).toHaveTextContent("A rule can't point at a value of the same group.");
    expect(form.getByRole("alert")).not.toHaveTextContent("cannot target");
  });

  it("names the value that was retired meanwhile, by the field erp-api points at", async () => {
    const { form } = await open(vi.fn().mockRejectedValue(conflict("option_value_retired", { path: "target_value_ids.0" })));
    await userEvent.click(form.getByRole("checkbox", { name: "Silver 925" }));
    await userEvent.click(form.getByRole("button", { name: "Add" }));
    expect(await form.findByRole("alert")).toHaveTextContent("Silver 925 was retired meanwhile. Pick the values again.");
  });

  it("names the rule's own value when that is the retired one", async () => {
    const { form } = await open(vi.fn().mockRejectedValue(conflict("option_value_retired", { path: "value_id" })));
    await userEvent.click(form.getByRole("checkbox", { name: "Silver 925" }));
    await userEvent.click(form.getByRole("button", { name: "Add" }));
    expect(await form.findByRole("alert")).toHaveTextContent("Polished was retired meanwhile. Pick the values again.");
  });

  it("says when no value in another group is left to pick", async () => {
    const lone: OptionGroup[] = [{ ...groups()[1]!, values: groups()[1]!.values.filter((value) => value.id === SATIN_ID || value.id === POLISHED_ID) }];
    render(<AddRule value={lone[0]!.values.find((value) => value.id === POLISHED_ID)!} groups={lone} rules={[]} onAdd={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Add rule" }));
    expect(screen.getByText("No value in another group is left to pick for this rule.")).toBeInTheDocument();
  });
});
