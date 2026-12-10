import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FINISH_GROUP_ID, SATIN_ID, materialId } from "../../../../test/fake-erp-api/catalog-items";
import { CATALOG_EDITOR, CLERK, FAKE_API_URL, PRICING_READER, STAFF } from "../../../../test/fake-erp-api/seed";
import { fakeState } from "../../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../../test/media";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";

import { OptionsPage } from "./options-page";

const navigation = vi.hoisted(() => ({ notFound: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: navigation.replace }),
  usePathname: () => "/catalog/options",
  notFound: navigation.notFound,
}));

interface Sent {
  method: string;
  path: string;
  key: string | null;
  body: Record<string, unknown>;
}

/** The changes to options that were sent, in order. */
const sent: Sent[] = [];
const scrolled = vi.fn();

beforeEach(() => {
  setScreenWidth(1280);
  navigation.notFound.mockReset();
  navigation.push.mockReset();
  navigation.replace.mockReset();
  scrolled.mockReset();
  // jsdom has no scrollIntoView.
  Element.prototype.scrollIntoView = scrolled;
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

/** The panels of the groups called `name`, once they are on the page. */
const panels = (name: string) => screen.findAllByRole("region", { name });
const panel = async (name: string) => within((await panels(name))[0]!);
const rowOf = (inside: ReturnType<typeof within>, name: string) => within(inside.getByRole("button", { name }).closest("tr")!);

/** Makes a retired option group "Engraving" in the fake API. */
function retireEngraving(): string {
  const made = fakeState().catalogItems.createGroup({ name: "Engraving" }, null);
  if (!made.ok) throw new Error("no Engraving");
  const retired = fakeState().catalogItems.updateGroup(made.body.id, { active: false });
  if (!retired.ok) throw new Error("Engraving wasn't retired");
  return made.body.id;
}

describe("OptionsPage", () => {
  it("has one h1 and a panel for each group, in the order erp-api gives them", async () => {
    renderAs(STAFF, <OptionsPage />);
    expect(await screen.findByRole("heading", { level: 1, name: "Options" })).toBeInTheDocument();
    await screen.findAllByRole("region", { name: "Finish" });
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(["Material", "Finish", "Material"]);
  });

  it("titles a panel with its group's name and how many products offer it, with Value, Picks material, Rules and Offered by", async () => {
    renderAs(STAFF, <OptionsPage />);
    const finish = await panel("Finish");
    expect(finish.getByText("Offered by 1 product")).toBeInTheDocument();
    expect(finish.getAllByRole("columnheader").map((head) => head.textContent)).toEqual(["Value", "Picks material", "Rules", "Offered by"]);
    expect(finish.getByRole("button", { name: "Polished" })).toBeInTheDocument();
    expect(finish.getByRole("button", { name: "Raw" })).toBeInTheDocument();
    expect(finish.queryByRole("button", { name: "Satin" })).not.toBeInTheDocument();
  });

  it("shows a rule as a chip on the value it belongs to", async () => {
    renderAs(STAFF, <OptionsPage />);
    const metal = await panel("Material");
    const gold = rowOf(metal, "Gold 18k");
    expect(await gold.findByText("Only with Polished")).toBeInTheDocument();
    expect(rowOf(metal, "Silver 925").getByText("None", { selector: "span" })).toBeInTheDocument();
  });

  it("tells two groups called Material apart by what their values pick", async () => {
    renderAs(STAFF, <OptionsPage />);
    const both = await panels("Material");
    expect(both).toHaveLength(2);
    expect(within(both[0]!).getByRole("button", { name: "Silver 925" })).toBeInTheDocument();
    expect(within(both[0]!).queryByRole("button", { name: "Standard resin" })).not.toBeInTheDocument();
    expect(within(both[1]!).getByRole("button", { name: "Standard resin" })).toBeInTheDocument();
    // The value and the material it picks, once the materials have come.
    await waitFor(() => expect(within(both[1]!).getAllByText("Nylon PA12")).toHaveLength(2));
  });

  it("never shows a key", async () => {
    renderAs(STAFF, <OptionsPage />);
    await panel("Finish");
    for (const key of ["metal", "finish", "print_material", "silver_925", "gold_18k", "polished", "resin_standard"]) expect(screen.queryByText(key)).not.toBeInTheDocument();
  });

  it("makes a new option group from its name alone, and goes to it", async () => {
    const before = window.location.href;
    renderAs(STAFF, <OptionsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "New option group" }));
    const dialog = within(await screen.findByRole("dialog", { name: "New option group" }));
    await userEvent.type(dialog.getByLabelText("Name"), "Engraving");
    await userEvent.click(dialog.getByRole("button", { name: "Create group" }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "POST", path: "/catalog/option-groups", body: { name: "Engraving" } });
    expect(sent[0]!.body).not.toHaveProperty("key");
    expect(sent[0]!.key).toBeTruthy();
    const made = await panel("Engraving");
    expect(made.getByText("No values yet. A value is one choice a customer can make.")).toBeInTheDocument();
    await waitFor(() => expect(scrolled).toHaveBeenCalled());
    // A new group is active, so it is listed as it is: Show retired stays off and the retired Satin stays out of sight.
    expect(screen.getByRole("switch", { name: "Show retired" })).not.toBeChecked();
    expect(screen.queryByRole("button", { name: "Satin" })).not.toBeInTheDocument();
    expect(window.location.href).toBe(before);
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("adds a value with a name alone", async () => {
    renderAs(STAFF, <OptionsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Add value to Finish" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Add a value to Finish" }));
    await userEvent.type(dialog.getByLabelText("Name"), "Script");
    await userEvent.click(dialog.getByRole("button", { name: "Add value" }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "POST", path: `/catalog/option-groups/${FINISH_GROUP_ID}/values`, body: { name: "Script" } });
    expect(sent[0]!.body).not.toHaveProperty("key");
    expect(sent[0]!.body).not.toHaveProperty("material_id");
    expect(await (await panel("Finish")).findByRole("button", { name: "Script" })).toBeInTheDocument();
  });

  it("adds a value that picks a material", async () => {
    renderAs(STAFF, <OptionsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Add value to Finish" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Add a value to Finish" }));
    await userEvent.type(dialog.getByLabelText("Name"), "Pewter finish");
    await dialog.findByRole("option", { name: "PLA" });
    await userEvent.selectOptions(dialog.getByLabelText("Picks material (optional)"), "PLA");
    await userEvent.click(dialog.getByRole("button", { name: "Add value" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({ name: "Pewter finish", material_id: materialId(6) });
  });

  it("says a taken value name is taken and opens that value", async () => {
    renderAs(STAFF, <OptionsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Add value to Finish" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Add a value to Finish" }));
    await userEvent.type(dialog.getByLabelText("Name"), "raw");
    await userEvent.click(dialog.getByRole("button", { name: "Add value" }));
    expect(await dialog.findByText("Raw already exists.")).toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Open Raw" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Raw" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Add a value to Finish" })).not.toBeInTheDocument();
  });

  it("renames a group, sending only the name", async () => {
    renderAs(STAFF, <OptionsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Rename Finish" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Rename Finish" }));
    expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.clear(dialog.getByLabelText("Name"));
    await userEvent.type(dialog.getByLabelText("Name"), "Surface");
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "PATCH", path: `/catalog/option-groups/${FINISH_GROUP_ID}`, body: { name: "Surface" } });
    expect(await panel("Surface")).toBeTruthy();
  });

  it("says a taken group name is taken, and Open it scrolls to that group and focuses it", async () => {
    renderAs(STAFF, <OptionsPage />);
    await userEvent.click((await screen.findAllByRole("button", { name: "Rename Material" }))[0]!);
    const dialog = within(await screen.findByRole("dialog", { name: "Rename Material" }));
    await userEvent.clear(dialog.getByLabelText("Name"));
    await userEvent.type(dialog.getByLabelText("Name"), "Finish");
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    expect(await dialog.findByText("Finish already exists.")).toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Open Finish" }));

    const finish = (await panels("Finish"))[0]!;
    await waitFor(() => expect(finish).toHaveFocus());
    expect(scrolled).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says a taken name belongs to a retired group, and Open it turns Show retired on to reach it", async () => {
    retireEngraving();
    renderAs(STAFF, <OptionsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Rename Finish" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Rename Finish" }));
    await userEvent.clear(dialog.getByLabelText("Name"));
    await userEvent.type(dialog.getByLabelText("Name"), "Engraving");
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    expect(await dialog.findByText("Engraving already exists, retired.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Engraving" })).not.toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Open it" }));

    expect(screen.getByRole("switch", { name: "Show retired" })).toBeChecked();
    const retired = (await panels("Engraving"))[0]!;
    await waitFor(() => expect(retired).toHaveFocus());
    expect(within(retired).getByText("Retired")).toBeInTheDocument();
  });

  it("says what still uses a group that can't be retired, and changes nothing", async () => {
    renderAs(STAFF, <OptionsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Retire Finish" }));
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Retire Finish?" })).getByRole("button", { name: "Retire" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Finish is still used, so it can't be retired:" }));
    expect(dialog.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Products: Cast ring", "Rule: Gold 18k: Only with Polished"]);
    await userEvent.click(dialog.getByRole("button", { name: "Got it" }));
    expect(await screen.findByRole("region", { name: "Finish" })).toBeInTheDocument();
  });

  it("retires a group nothing uses, then lists it as Retired with Bring back when Show retired is on, and brings it back", async () => {
    const made = fakeState().catalogItems.createGroup({ name: "Engraving" }, null);
    if (!made.ok) throw new Error("no Engraving");
    renderAs(STAFF, <OptionsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Retire Engraving" }));
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Retire Engraving?" })).getByRole("button", { name: "Retire" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Engraving" })).not.toBeInTheDocument());
    expect(sent[0]).toMatchObject({ method: "PATCH", path: `/catalog/option-groups/${made.body.id}`, body: { active: false } });

    await userEvent.click(screen.getByRole("switch", { name: "Show retired" }));
    const retired = await panel("Engraving");
    expect(retired.getByText("Retired")).toBeInTheDocument();
    expect(retired.queryByRole("button", { name: "Rename Engraving" })).not.toBeInTheDocument();
    await userEvent.click(retired.getByRole("button", { name: "Bring back Engraving" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject({ method: "PATCH", body: { active: true } });
    await waitFor(async () => expect((await panel("Engraving")).queryByText("Retired")).not.toBeInTheDocument());
  });

  it("adds retired values with Retired when Show retired is on, and a value's panel brings it back", async () => {
    renderAs(STAFF, <OptionsPage />);
    const finish = await panel("Finish");
    expect(finish.queryByRole("button", { name: "Satin" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("switch", { name: "Show retired" }));
    await screen.findByRole("button", { name: "Satin" });
    expect(rowOf(await panel("Finish"), "Satin").getByText("Retired")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Satin" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Satin" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Bring back" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "PATCH", path: `/catalog/option-values/${SATIN_ID}`, body: { active: true } });
    await waitFor(() => expect(rowOf(within(screen.getAllByRole("region", { name: "Finish" })[0]!), "Satin").queryByText("Retired")).not.toBeInTheDocument());
  });

  it("opens a value's panel from its row and shows its rules", async () => {
    renderAs(STAFF, <OptionsPage />);
    await userEvent.click(await (await panel("Material")).findByRole("button", { name: "Gold 18k" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Gold 18k" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Remove the rule Only with Polished" })).toBeInTheDocument();
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("closes a value's panel when its group is retired, instead of calling the value removed", async () => {
    const made = fakeState().catalogItems.createGroup({ name: "Engraving" }, null);
    if (!made.ok) throw new Error("no Engraving");
    if (!fakeState().catalogItems.createValue(made.body.id, { name: "Script" }, null).ok) throw new Error("no Script");
    renderAs(STAFF, <OptionsPage />);
    await userEvent.click(await (await panel("Engraving")).findByRole("button", { name: "Script" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Script" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Retire Engraving", hidden: true }));
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Retire Engraving?" })).getByRole("button", { name: "Retire" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Engraving" })).not.toBeInTheDocument());
    expect(screen.queryByRole("heading", { level: 2, name: "Script" })).not.toBeInTheDocument();
    expect(screen.queryByText("This value was removed; reload the list")).not.toBeInTheDocument();
  });

  it("asks only with the Show retired the person turned on: groups are read without include_retired by default", async () => {
    const asked: string[] = [];
    server.events.on("request:start", ({ request }) => {
      const url = new URL(request.url);
      if (url.pathname === "/catalog/option-groups" && request.method === "GET") asked.push(url.search);
    });
    renderAs(STAFF, <OptionsPage />);
    await panel("Finish");
    expect(asked).toEqual([""]);
    await userEvent.click(screen.getByRole("switch", { name: "Show retired" }));
    await waitFor(() => expect(asked).toContain("?include_retired=true"));
  });

  it("stacks the rows on a phone, with each value's material, rules and offers in its cell", async () => {
    setScreenWidth(375);
    renderAs(STAFF, <OptionsPage />);
    const metal = await panel("Material");
    expect(metal.queryByRole("columnheader", { name: "Picks material" })).not.toBeInTheDocument();
    const gold = rowOf(metal, "Gold 18k");
    expect(await gold.findByText("Only with Polished")).toBeInTheDocument();
    expect(gold.getByText("Offered by 1 product")).toBeInTheDocument();
    expect(gold.getByText(/^Picks/)).toBeInTheDocument();
  });

  it("offers no New, Rename, Retire, Bring back or Add value to someone who may only read", async () => {
    renderAs(PRICING_READER, <OptionsPage />);
    await panel("Finish");
    expect(screen.queryByRole("button", { name: "New option group" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Rename|Retire|Bring back|Add value)/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("switch", { name: "Show retired" }));
    await (await panel("Finish")).findByRole("button", { name: "Satin" });
    expect(screen.queryByRole("button", { name: /^(Rename|Retire|Bring back|Add value)/ })).not.toBeInTheDocument();
  });

  it("gives a read-only value panel no Save, Retire, Add rule or Remove", async () => {
    renderAs(PRICING_READER, <OptionsPage />);
    await userEvent.click(await (await panel("Material")).findByRole("button", { name: "Gold 18k" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Gold 18k" })).toBeInTheDocument();
    expect(await screen.findByText("Only with Polished", { selector: "li span" })).toBeInTheDocument();
    for (const name of ["Save", "Retire", "Add rule"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Remove/ })).not.toBeInTheDocument();
  });

  it("offers New option group to someone who may write", async () => {
    renderAs(CATALOG_EDITOR, <OptionsPage />);
    expect(await screen.findByRole("button", { name: "New option group" })).toBeInTheDocument();
  });

  it("says there are no option groups, and offers New to those who may", async () => {
    server.use(http.get(`${FAKE_API_URL}/catalog/option-groups`, () => HttpResponse.json({ data: [] })));
    renderAs(STAFF, <OptionsPage />);
    expect(await screen.findByText("No active option groups")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "New option group" })).toHaveLength(2);
  });

  it("shows a way to try again when the groups can't be loaded", async () => {
    server.use(http.get(`${FAKE_API_URL}/catalog/option-groups`, () => HttpResponse.json({ type: "about:blank", title: "Error", status: 500 }, { status: 500 })));
    renderAs(STAFF, <OptionsPage />);
    expect(await screen.findByText("The option groups couldn’t be loaded.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("is not found without catalog.read", async () => {
    renderAs(CLERK, <OptionsPage />);
    await waitFor(() => expect(navigation.notFound).toHaveBeenCalled());
  });
});
