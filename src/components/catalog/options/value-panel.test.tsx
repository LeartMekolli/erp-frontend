import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useOptionGroups, useOptionRules } from "@/lib/catalog/queries";

import {
  BRASS_ID,
  CAST_RING_ID,
  FINISH_GROUP_ID,
  GOLD_ID,
  GOLD_NEEDS_POLISHED_RULE_ID,
  POLISHED_ID,
  SATIN_ID,
  SILVER_ID,
  materialId,
} from "../../../../test/fake-erp-api/catalog-items";
import { FAKE_API_URL, PRICING_READER, STAFF } from "../../../../test/fake-erp-api/seed";
import { fakeState } from "../../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../../test/media";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";

import { ValuePanel } from "./value-panel";

const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: vi.fn() }),
  usePathname: () => "/catalog/options",
}));

interface Sent {
  method: string;
  path: string;
  key: string | null;
  body: Record<string, unknown>;
}

/** The changes to options that were sent, in order. */
const sent: Sent[] = [];

beforeEach(() => {
  setScreenWidth(1280);
  navigation.push.mockClear();
  sent.length = 0;
  server.events.on("request:start", ({ request }) => {
    const path = new URL(request.url).pathname;
    if (request.method !== "GET" && path.startsWith("/catalog/option")) {
      void request
        .clone()
        .text()
        .then((text) => sent.push({ method: request.method, path, key: request.headers.get("idempotency-key"), body: text ? (JSON.parse(text) as Record<string, unknown>) : {} }));
    }
  });
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.unstubAllGlobals();
});

/** What the Options page does with the panel: it holds which value is open and the groups and rules the panel reads. */
function Host({ initial, canWrite = true }: { initial: string | null; canWrite?: boolean }) {
  const [id, setId] = useState<string | null>(initial);
  const groups = useOptionGroups(true);
  const rules = useOptionRules();
  if (!groups.data || !rules.data) return null;
  return <ValuePanel valueId={id} groups={groups.data} rules={rules.data} canWrite={canWrite} onClose={() => setId(null)} onOpen={setId} />;
}

const heading = (name: string) => screen.findByRole("heading", { level: 2, name });
const rulesSection = () => within(screen.getByRole("heading", { name: "Rules" }).closest("section")!);

describe("ValuePanel", () => {
  it("shows a value's name, its material, who offers it and no keys", async () => {
    renderAs(STAFF, <Host initial={POLISHED_ID} />);
    await heading("Polished");
    expect(screen.getByText("A value of Finish")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Polished");
    expect(screen.getByRole("combobox", { name: "Picks material" })).toHaveValue("");
    expect(screen.queryByText("polished")).not.toBeInTheDocument();
  });

  it("links the products that offer it to their pages", async () => {
    renderAs(STAFF, <Host initial={POLISHED_ID} />);
    await heading("Polished");
    const offered = within(screen.getByRole("heading", { name: "Offered by" }).closest("section")!);
    expect(offered.getByRole("link", { name: "Cast ring" })).toHaveAttribute("href", `/catalog/${CAST_RING_ID}`);
  });

  it("says when no product offers it and no rule belongs to it", async () => {
    renderAs(STAFF, <Host initial={SATIN_ID} />);
    await heading("Satin");
    expect(screen.getByText("Retired · A value of Finish")).toBeInTheDocument();
    expect(screen.getByText("No product offers it.")).toBeInTheDocument();
    expect(screen.getByText("No rules. Any choice can go with Satin.")).toBeInTheDocument();
  });

  it("offers no Add rule on a retired value", async () => {
    renderAs(STAFF, <Host initial={SATIN_ID} />);
    await heading("Satin");
    expect(screen.getByRole("heading", { name: "Rules" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add rule" })).not.toBeInTheDocument();
  });

  it("offers no Add rule on a live value whose group is retired, and says the group is", async () => {
    const answer = fakeState().catalogItems.optionGroups(new URLSearchParams("include_retired=true"));
    if (!answer.ok) throw new Error("no groups");
    const data = answer.body.data.map((group) => (group.id === FINISH_GROUP_ID ? { ...group, active: false } : group));
    server.use(http.get(`${FAKE_API_URL}/catalog/option-groups`, () => HttpResponse.json({ data })));
    renderAs(STAFF, <Host initial={POLISHED_ID} />);
    await heading("Polished");
    expect(screen.getByText("A value of Finish (retired)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add rule" })).not.toBeInTheDocument();
  });

  it("lists a value's rules in words", async () => {
    renderAs(STAFF, <Host initial={GOLD_ID} />);
    await heading("Gold 18k");
    expect(await rulesSection().findByText("Only with Polished")).toBeInTheDocument();
  });

  it("lists none of another value's rules", async () => {
    renderAs(STAFF, <Host initial={SILVER_ID} />);
    await heading("Silver 925");
    expect(screen.getByText("No rules. Any choice can go with Silver 925.")).toBeInTheDocument();
  });

  it("makes a rule: Not with, a value, the sentence, then Add sends it and the rule appears", async () => {
    renderAs(STAFF, <Host initial={POLISHED_ID} />);
    await heading("Polished");
    await userEvent.click(screen.getByRole("button", { name: "Add rule" }));
    const form = within(screen.getByRole("form", { name: "Add a rule for Polished" }));
    expect(form.getByRole("button", { name: "Add" })).toBeDisabled();

    await userEvent.click(form.getByRole("radio", { name: /Not with/ }));
    await userEvent.click(form.getByRole("checkbox", { name: "Silver 925" }));
    expect(form.getByText("Choosing Polished rules out Silver 925.")).toBeInTheDocument();
    await userEvent.click(form.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "POST", path: "/catalog/option-rules", body: { kind: "excludes", value_id: POLISHED_ID, target_value_ids: [SILVER_ID] } });
    expect(sent[0]!.key).toBeTruthy();
    expect(await rulesSection().findByText("Not with Silver 925")).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Add a rule for Polished" })).not.toBeInTheDocument();
  });

  it("asks before removing a rule, then sends the delete and the rule goes", async () => {
    renderAs(STAFF, <Host initial={GOLD_ID} />);
    await heading("Gold 18k");
    await userEvent.click(await screen.findByRole("button", { name: "Remove the rule Only with Polished" }));
    const dialog = within(await screen.findByRole("dialog", { name: 'Remove the rule "Only with Polished"?' }));
    await userEvent.click(dialog.getByRole("button", { name: "Keep it" }));
    expect(sent).toHaveLength(0);

    await userEvent.click(screen.getByRole("button", { name: "Remove the rule Only with Polished" }));
    await userEvent.click(within(await screen.findByRole("dialog", { name: 'Remove the rule "Only with Polished"?' })).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "DELETE", path: `/catalog/option-rules/${GOLD_NEEDS_POLISHED_RULE_ID}` });
    expect(await screen.findByText("No rules. Any choice can go with Gold 18k.")).toBeInTheDocument();
  });

  it("says what still uses a value that can't be retired, products and rules, and changes nothing", async () => {
    renderAs(STAFF, <Host initial={POLISHED_ID} />);
    await heading("Polished");
    await userEvent.click(screen.getByRole("button", { name: "Retire" }));
    const asking = within(await screen.findByRole("dialog", { name: "Retire Polished?" }));
    await userEvent.click(asking.getByRole("button", { name: "Retire" }));

    const dialog = within(await screen.findByRole("dialog", { name: "Polished is still used, so it can't be retired:" }));
    expect(dialog.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Products: Cast ring", "Rule: Gold 18k: Only with Polished"]);
    await userEvent.click(dialog.getByRole("button", { name: "Got it" }));
    expect(await heading("Polished")).toBeInTheDocument();
  });

  it("retires a value nothing uses and closes", async () => {
    const made = fakeState().catalogItems.createValue(FINISH_GROUP_ID, { name: "Matte" }, null);
    if (!made.ok) throw new Error("no Matte");
    renderAs(STAFF, <Host initial={made.body.id} />);
    await userEvent.click(await screen.findByRole("button", { name: "Retire" }));
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Retire Matte?" })).getByRole("button", { name: "Retire" }));
    await waitFor(() => expect(sent.some((one) => one.method === "PATCH" && one.body.active === false)).toBe(true));
    await waitFor(() => expect(screen.queryByRole("heading", { level: 2, name: "Matte" })).not.toBeInTheDocument());
  });

  it("brings a retired value back", async () => {
    renderAs(STAFF, <Host initial={SATIN_ID} />);
    await heading("Satin");
    await userEvent.click(screen.getByRole("button", { name: "Bring back" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "PATCH", path: `/catalog/option-values/${SATIN_ID}`, body: { active: true } });
    expect(await screen.findByRole("button", { name: "Retire" })).toBeInTheDocument();
  });

  it("says which rules stop a value coming back, by their words, and that their targets come back first", async () => {
    server.use(
      http.patch(`${FAKE_API_URL}/catalog/option-values/${SATIN_ID}`, () =>
        HttpResponse.json(
          {
            type: "about:blank",
            title: "Conflict",
            status: 409,
            code: "rule_targets_retired",
            detail: "A rule this brings back needs a value that is retired",
            rules: [
              {
                id: GOLD_NEEDS_POLISHED_RULE_ID,
                kind: "requires",
                value_id: GOLD_ID,
                target_value_ids: [POLISHED_ID],
                value: { id: GOLD_ID, name: "Gold 18k", active: true },
                targets: [{ id: POLISHED_ID, name: "Polished", active: false }],
              },
            ],
          },
          { status: 409 },
        ),
      ),
    );
    renderAs(STAFF, <Host initial={SATIN_ID} />);
    await heading("Satin");
    await userEvent.click(screen.getByRole("button", { name: "Bring back" }));
    expect(await screen.findByText("Satin can't come back yet: Gold 18k: Only with Polished (retired). Bring back what these rules need first.")).toBeInTheDocument();
  });

  it("offers active materials only, plus the current one when it is retired, marked", async () => {
    const answer = fakeState().catalogItems.optionGroups(new URLSearchParams("include_retired=true"));
    if (!answer.ok) throw new Error("no groups");
    const data = answer.body.data.map((group) => ({ ...group, values: group.values.map((value) => (value.id === BRASS_ID ? { ...value, material_id: materialId(7) } : value)) }));
    server.use(http.get(`${FAKE_API_URL}/catalog/option-groups`, () => HttpResponse.json({ data })));

    renderAs(STAFF, <Host initial={BRASS_ID} />);
    await heading("Brass");
    const picker = await screen.findByRole("combobox", { name: "Picks material" });
    await within(picker).findByRole("option", { name: "Brass (old supplier) (retired)" });
    expect(picker).toHaveValue(materialId(7));
    const names = within(picker)
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(names).toContain("Silver 925");
    expect(names).toContain("No material");
    expect(names.filter((name) => name?.includes("retired"))).toEqual(["Brass (old supplier) (retired)"]);
  });

  it("never lists a retired material for a value that doesn't pick it", async () => {
    renderAs(STAFF, <Host initial={SILVER_ID} />);
    const picker = await screen.findByRole("combobox", { name: "Picks material" });
    await within(picker).findByRole("option", { name: "Gold 18k" });
    expect(within(picker).queryByRole("option", { name: /retired/ })).not.toBeInTheDocument();
  });

  it("changes the material and the name and sends only what changed", async () => {
    renderAs(STAFF, <Host initial={POLISHED_ID} />);
    await heading("Polished");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await within(await screen.findByRole("combobox", { name: "Picks material" })).findByRole("option", { name: "Brass" });
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Picks material" }), "Brass");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "PATCH", path: `/catalog/option-values/${POLISHED_ID}`, body: { material_id: materialId(3) } });
    expect(sent[0]!.body).not.toHaveProperty("name");
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
  });

  it("says a taken name is taken and opens the value that has it, after the discard prompt", async () => {
    renderAs(STAFF, <Host initial={POLISHED_ID} />);
    await heading("Polished");
    const name = screen.getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "raw");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Raw already exists.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open Raw" }));
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Discard changes to Polished?" })).getByRole("button", { name: "Discard" }));
    expect(await heading("Raw")).toBeInTheDocument();
  });

  it("asks before closing with changes, and keeps them on Keep editing", async () => {
    renderAs(STAFF, <Host initial={POLISHED_ID} />);
    await heading("Polished");
    await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "!");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Discard changes to Polished?" })).getByRole("button", { name: "Keep editing" }));
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Polished!");
  });

  describe("a click on a product's link while the panel holds changes", () => {
    it("asks first, and Keep editing keeps the change and goes nowhere", async () => {
      renderAs(STAFF, <Host initial={POLISHED_ID} />);
      await heading("Polished");
      await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "!");
      await userEvent.click(screen.getByRole("link", { name: "Cast ring" }));
      await userEvent.click(within(await screen.findByRole("dialog", { name: "Leave without saving?" })).getByRole("button", { name: "Keep editing" }));
      expect(navigation.push).not.toHaveBeenCalled();
      expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Polished!");
    });

    it("goes to the product on Leave", async () => {
      renderAs(STAFF, <Host initial={POLISHED_ID} />);
      await heading("Polished");
      await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "!");
      await userEvent.click(screen.getByRole("link", { name: "Cast ring" }));
      await userEvent.click(within(await screen.findByRole("dialog", { name: "Leave without saving?" })).getByRole("button", { name: "Leave" }));
      expect(navigation.push).toHaveBeenCalledWith(`/catalog/${CAST_RING_ID}`);
    });
  });

  it("is read only without catalog.write: the facts, and no Save, Retire, Add rule or Remove", async () => {
    renderAs(PRICING_READER, <Host initial={GOLD_ID} canWrite={false} />);
    await heading("Gold 18k");
    expect(await screen.findByText("Only with Polished")).toBeInTheDocument();
    expect(screen.getByText("Picks material")).toBeInTheDocument();
    expect(await screen.findAllByText("Gold 18k", { selector: "dd" })).toHaveLength(2);
    for (const name of ["Save", "Retire", "Bring back", "Add rule"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Remove/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Name" })).not.toBeInTheDocument();
  });

  it("says the value was removed when it is no longer listed", async () => {
    renderAs(STAFF, <Host initial="a3a3a3a3-0000-4000-8000-0000000000ff" />);
    expect(await screen.findByText("This value was removed; reload the list")).toBeInTheDocument();
  });
});
