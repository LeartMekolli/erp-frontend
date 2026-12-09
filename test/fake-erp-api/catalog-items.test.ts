import { describe, expect, it } from "vitest";

import type { Category, FeedMetal, FeedMetalHistory, Material, OptionGroup, OptionRule, OptionValue, Unit } from "../../src/lib/api/schema-types";

import {
  ASSEMBLY_CATEGORY_ID,
  CAST_CATEGORY_ID,
  CAST_RING_ID,
  DRAFT_PRODUCT_ID,
  FINISH_GROUP_ID,
  GIFT_SET_ID,
  GOLD_ID,
  GOLD_NEEDS_POLISHED_RULE_ID,
  LUNA_LOGO_ID,
  METAL_MATERIAL_GROUP_ID,
  NAMEPLATE_ID,
  OLD_BADGE_ID,
  POLISHED_ID,
  PRINTED_CATEGORY_ID,
  PRINT_MATERIAL_GROUP_ID,
  RAW_ID,
  SATIN_ID,
  SILVER_ID,
  createCatalogItems,
} from "./catalog-items";
import type { Answer } from "./orders";
import { UNSAVED_WORKFLOW_ID, WORKFLOW } from "./production";
import { FAKE_API_URL, FAKE_PASSWORD, LUNA_ID, PRICING_READER, STAFF, WORKFLOW_EDITOR, WORKSPACE } from "./seed";

const RETIRED = new URLSearchParams({ include_retired: "true" });

/** What a reader answered, after checking it answered at all. */
function bodyOf<T>(answer: Answer<T>): T {
  if (!answer.ok) throw new Error(`The fake refused: ${answer.status}`);
  return answer.body;
}

describe("fake erp-api catalog items", () => {
  it("has the three categories, each with the workflow the fake workflows store gives it, Assemblies with none", () => {
    const categories = bodyOf(createCatalogItems().categories()).data;
    expect(categories.map((one) => [one.id, one.name, one.required_measures, one.workflow?.name])).toEqual([
      [CAST_CATEGORY_ID, "Cast metal parts", ["volume", "surface_area"], "Cast metal parts"],
      [PRINTED_CATEGORY_ID, "Printed parts", ["volume", "surface_area"], "Standard production"],
      [ASSEMBLY_CATEGORY_ID, "Assemblies", [], undefined],
    ]);
    expect(categories.find((one) => one.id === ASSEMBLY_CATEGORY_ID)?.workflow).toBeNull();
  });

  it("counts the products in a category, and the ones with their own workflow", () => {
    const categories = bodyOf(createCatalogItems().categories()).data;
    const cast = categories.find((one) => one.id === CAST_CATEGORY_ID);
    const printed = categories.find((one) => one.id === PRINTED_CATEGORY_ID);
    // Cast ring and the retired Old badge.
    expect(cast?.used_by).toEqual({ products: 2, own_workflow_products: [] });
    expect(printed?.used_by.products).toBe(3);
    expect(printed?.used_by.own_workflow_products).toEqual([{ id: LUNA_LOGO_ID, name: "Luna logo stand", active: true }]);
  });

  it("has every product active, Desk tidy too, and leaves the retired Old badge out of the list", () => {
    const page = bodyOf(createCatalogItems().products(new URLSearchParams()));
    expect(page.data.map((one) => one.id)).toEqual([CAST_RING_ID, NAMEPLATE_ID, GIFT_SET_ID, LUNA_LOGO_ID, DRAFT_PRODUCT_ID]);
    expect(page.data.every((one) => one.active)).toBe(true);
    expect(page.data.find((one) => one.id === DRAFT_PRODUCT_ID)?.published).toBe(false);
  });

  it("keeps Old badge, a retired Our model product in Cast metal parts, with include_retired", () => {
    const page = bodyOf(createCatalogItems().products(RETIRED));
    const badge = page.data.find((one) => one.id === OLD_BADGE_ID);
    expect(badge).toMatchObject({ name: "Old badge", kind: "ready_made", active: false, category: { id: CAST_CATEGORY_ID, name: "Cast metal parts" } });
  });

  it("names Luna's customer and own workflow on Luna logo stand", () => {
    const luna = bodyOf(createCatalogItems().products(new URLSearchParams())).data.find((one) => one.id === LUNA_LOGO_ID);
    expect(luna?.customer).toEqual({ id: LUNA_ID, name: "Luna Jewels" });
    expect(luna?.own_workflow).toBe(true);
  });

  it("lists a customer only the active, published products it can order, never a retired one", () => {
    const ids = bodyOf(createCatalogItems().products(RETIRED, LUNA_ID)).data.map((one) => one.id);
    expect(ids).toEqual([CAST_RING_ID, NAMEPLATE_ID, GIFT_SET_ID, LUNA_LOGO_ID]);
  });

  it("resolves a bundle's parts to the product's name", () => {
    const giftSet = bodyOf(createCatalogItems().products(new URLSearchParams())).data.find((one) => one.id === GIFT_SET_ID);
    expect(giftSet?.parts).toEqual([{ product: { id: NAMEPLATE_ID, name: "Nameplate" }, quantity: 2, size: null }]);
  });

  it("hands out copies, so a caller can't change a record", () => {
    const items = createCatalogItems();
    bodyOf(items.products(new URLSearchParams())).data[0]!.name = "Changed";
    expect(bodyOf(items.products(new URLSearchParams())).data[0]!.name).toBe("Cast ring");
  });

  it("has Pennyweight, the workspace's own mass unit, used by nothing", () => {
    const units = bodyOf(createCatalogItems().units()).data;
    const pennyweight = units.find((one) => one.key === "pennyweight");
    expect(pennyweight).toMatchObject({ name: "Pennyweight", dimension: "mass", factor: "1.55517384", seeded: false });
    expect(pennyweight?.used_by).toEqual({ materials: [], step_types: [], min_size_surcharges: 0 });
    // A built-in unit has no usage to show.
    expect(units.find((one) => one.key === "g")?.used_by).toBeNull();
  });

  it("leaves the retired Brass (old supplier) out of the materials unless asked", () => {
    const items = createCatalogItems();
    const names = bodyOf(items.materials()).data.map((one) => one.name);
    expect(names).not.toContain("Brass (old supplier)");
    expect(names).toContain("Brass");
    const all = bodyOf(items.materials(RETIRED)).data;
    expect(all.find((one) => one.name === "Brass (old supplier)")?.active).toBe(false);
  });

  it("shows Silver 925's price set by hand and the option value that selects it", () => {
    const silver = bodyOf(createCatalogItems().materials()).data.find((one) => one.name === "Silver 925");
    expect(silver?.override).toMatchObject({ price: "0.95", reason: "Supplier quote", by: { name: "Ana Kola" } });
    // Cast ring offers the Silver 925 value, but it is the value, not the ring, that points at the material.
    expect(silver?.used_by.option_values).toEqual([{ id: SILVER_ID, name: "Silver 925", active: true }]);
    expect(silver?.used_by.products).toEqual([]);
  });

  it("works out which products offer an option value", () => {
    const groups = bodyOf(createCatalogItems().optionGroups()).data;
    const silver = groups.flatMap((group) => group.values).find((value) => value.id === SILVER_ID);
    expect(silver?.used_by.products).toEqual([{ id: CAST_RING_ID, name: "Cast ring", active: true }]);
    const gold = groups.flatMap((group) => group.values).find((value) => value.id === GOLD_ID);
    expect(gold?.used_by.rules).toBe(1);
    expect(groups.find((group) => group.id === FINISH_GROUP_ID)?.used_by.products).toEqual([{ id: CAST_RING_ID, name: "Cast ring", active: true }]);
  });

  it("leaves the retired Satin out of Finish unless asked", () => {
    const items = createCatalogItems();
    const finish = (params?: URLSearchParams) => bodyOf(items.optionGroups(params)).data.find((group) => group.id === FINISH_GROUP_ID);
    expect(finish()?.values.map((value) => value.id)).toEqual([POLISHED_ID, RAW_ID]);
    const satin = finish(RETIRED)?.values.find((value) => value.id === SATIN_ID);
    expect(satin).toMatchObject({ name: "Satin", active: false });
  });

  it("has one rule: Gold 18k requires Polished, both named and live", () => {
    expect(bodyOf(createCatalogItems().rules()).data).toEqual([
      {
        id: GOLD_NEEDS_POLISHED_RULE_ID,
        kind: "requires",
        value_id: GOLD_ID,
        target_value_ids: [POLISHED_ID],
        value: { id: GOLD_ID, name: "Gold 18k", active: true },
        targets: [{ id: POLISHED_ID, name: "Polished", active: true }],
      },
    ]);
  });

  it("finds a material by id, retired or not", () => {
    const items = createCatalogItems();
    expect(items.materialById("a5a5a5a5-0000-4000-8000-000000000007")?.active).toBe(false);
    expect(items.materialById("a5a5a5a5-0000-4000-8000-0000000000ff")).toBeNull();
  });
});

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const SILVER_MATERIAL_ID = "a5a5a5a5-0000-4000-8000-000000000001";
const GOLD_MATERIAL_ID = "a5a5a5a5-0000-4000-8000-000000000002";
const OLD_BRASS_ID = "a5a5a5a5-0000-4000-8000-000000000007";
const MISSING_ID = "f9f9f9f9-0000-4000-8000-000000000001";

/** Signs in as `email` and gives a way to call the fake with that person's token, and the headers it asks for. */
async function signedIn(email: string) {
  const login = await fetch(`${FAKE_API_URL}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspace: WORKSPACE, email, password: FAKE_PASSWORD }),
  });
  const { access_token } = (await login.json()) as { access_token: string };
  return (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(`${FAKE_API_URL}${path}`, {
      method,
      headers: { authorization: `Bearer ${access_token}`, ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
}

type Call = Awaited<ReturnType<typeof signedIn>>;
type MaterialPage = { data: Material[]; next_cursor: string | null };
type Refused = {
  status: number;
  code?: string;
  detail?: string;
  path?: string;
  errors?: { path: string; code?: string; message: string }[];
  material?: Material;
  unit?: Unit;
  used_by?: Record<string, unknown>;
  option_group?: OptionGroup;
  option_value?: OptionValue;
  category?: Category;
  /** The rule of a `rule_exists` or `rule_conflict`. */
  rule?: OptionRule;
  /** The rules of an `in_use` or `rule_targets_retired`. */
  rules?: OptionRule[];
  /** The products of a `measure_missing`. */
  products?: { id: string; name: string }[];
  /** The steps of a `pricing_permission_required`. */
  steps?: string[];
};

const materialsOf = async (call: Call, query = "") => (await (await call("GET", `/catalog/materials${query}`)).json()) as MaterialPage;
const manual = (name: string, extra: Record<string, unknown> = {}) => ({ name, priced_unit: "g", price_source: "manual", manual_price: "0.5", ...extra });

describe("fake erp-api materials", () => {
  it("searches by part of the name in any case, and lists by name", async () => {
    const call = await signedIn(STAFF.email);
    expect((await materialsOf(call, "?sort=name&q=sil")).data.map((one) => one.name)).toEqual(["Silver 925"]);
    expect((await materialsOf(call, "?sort=name")).data.map((one) => one.name)).toEqual(["Brass", "Gold 18k", "Nylon PA12", "PLA", "Silver 925", "Standard resin"]);
    expect((await materialsOf(call)).data[0]?.name).toBe("PLA");
  });

  it("refuses a cursor from another sort with a 400, and goes on with its own", async () => {
    const call = await signedIn(STAFF.email);
    const byName = await materialsOf(call, "?sort=name&limit=2");
    expect(byName.next_cursor).not.toBeNull();
    const wrongSort = await call("GET", `/catalog/materials?sort=-created&cursor=${encodeURIComponent(byName.next_cursor!)}`);
    expect(wrongSort.status).toBe(400);
    expect(((await wrongSort.json()) as Refused).detail).toBe("Invalid cursor");
    const second = await materialsOf(call, `?sort=name&limit=2&cursor=${encodeURIComponent(byName.next_cursor!)}`);
    expect(second.data.map((one) => one.name)).toEqual(["Nylon PA12", "PLA"]);

    const newest = await materialsOf(call, "?limit=2");
    expect((await call("GET", `/catalog/materials?sort=name&cursor=${encodeURIComponent(newest.next_cursor!)}`)).status).toBe(400);
    expect((await call("GET", `/catalog/materials?cursor=${encodeURIComponent(newest.next_cursor!)}`)).status).toBe(200);
  });

  it("gets one material, retired or not, and answers a missing one with 404 and a bad id with 400", async () => {
    const call = await signedIn(STAFF.email);
    expect(((await (await call("GET", `/catalog/materials/${OLD_BRASS_ID}`)).json()) as Material).active).toBe(false);
    expect((await call("GET", `/catalog/materials/${MISSING_ID}`)).status).toBe(404);
    expect((await call("GET", "/catalog/materials/not-an-id")).status).toBe(400);
  });

  it("creates a manual material, making its key from the name and numbering a taken one", async () => {
    const call = await signedIn(STAFF.email);
    const created = await call("POST", "/catalog/materials", manual("Titanium"));
    expect(created.status).toBe(201);
    const titanium = (await created.json()) as Material;
    expect(titanium).toMatchObject({
      key: "titanium",
      active: true,
      currency: "EUR",
      override: null,
      current_price: { unit_price: "0.5", per_unit: "g", source: "manual", as_of: null, stale: false },
      used_by: { products: [], option_values: [], step_types: [], partners: [] },
    });
    const second = (await (await call("POST", "/catalog/materials", manual("Titanium!"))).json()) as Material;
    expect(second.key).toBe("titanium_2");
    // The newest comes first.
    expect((await materialsOf(call)).data.slice(0, 2).map((one) => one.name)).toEqual(["Titanium!", "Titanium"]);
  });

  it("prices a feed material from the metal with its add-on, and from the fallback for a metal with no price in the currency", async () => {
    const call = await signedIn(STAFF.email);
    const feed = (await (await call("POST", "/catalog/materials", { name: "Sterling", priced_unit: "g", price_source: "feed", feed_metal: "silver", addon_percent: "8", addon_amount: "0.05", fallback_price: "0.90" })).json()) as Material;
    // 0.84 per gram, plus 8%, plus 0.05.
    expect(feed.current_price).toMatchObject({ unit_price: "0.9572", per_unit: "g", source: "feed", stale: false });
    expect(Math.abs(Date.now() - HOUR_MS * 2 - Date.parse(feed.current_price!.as_of!))).toBeLessThan(10_000);
    const platinum = (await (await call("POST", "/catalog/materials", { name: "Pt bar", priced_unit: "g", price_source: "feed", feed_metal: "platinum", fallback_price: "28" })).json()) as Material;
    expect(platinum.current_price).toMatchObject({ unit_price: "28", source: "fallback", as_of: null });
  });

  it("answers the same Idempotency-Key and body with the first material, and another body with a 409", async () => {
    const call = await signedIn(STAFF.email);
    const headers = { "idempotency-key": "k-1" };
    const first = (await (await call("POST", "/catalog/materials", manual("Titanium"), headers)).json()) as Material;
    const again = await call("POST", "/catalog/materials", manual("Titanium"), headers);
    expect(again.status).toBe(201);
    expect(((await again.json()) as Material).id).toBe(first.id);
    expect((await materialsOf(call, "?q=titanium")).data).toHaveLength(1);
    const other = await call("POST", "/catalog/materials", manual("Cobalt"), headers);
    expect(other.status).toBe(409);
    expect(((await other.json()) as Refused).code).toBe("idempotency_key_reused");
  });

  it("refuses a name another material has in any case, retired or not, with that material", async () => {
    const call = await signedIn(STAFF.email);
    const clash = await call("POST", "/catalog/materials", manual("SILVER 925"));
    expect(clash.status).toBe(409);
    const body = (await clash.json()) as Refused;
    expect(body.code).toBe("name_taken");
    expect(body.material).toMatchObject({ id: SILVER_MATERIAL_ID, name: "Silver 925", active: true });
    const retired = (await (await call("POST", "/catalog/materials", manual("brass (OLD supplier)"))).json()) as Refused;
    expect(retired).toMatchObject({ status: 409, code: "name_taken" });
    expect(retired.material).toMatchObject({ id: OLD_BRASS_ID, active: false });
  });

  it("refuses a metal the feed doesn't know, and a feed material without a fallback, with the field", async () => {
    const call = await signedIn(STAFF.email);
    const unknown = await call("POST", "/catalog/materials", { name: "Copper", priced_unit: "g", price_source: "feed", feed_metal: "copper", fallback_price: "0.01" });
    expect(unknown.status).toBe(400);
    const body = (await unknown.json()) as Refused;
    expect(body.code).toBe("feed_metal_unknown");
    expect(body.errors).toEqual([{ path: "feed_metal", code: "feed_metal_unknown", message: "The price feed does not know copper" }]);
    const noFallback = await call("POST", "/catalog/materials", { name: "Copper", priced_unit: "g", price_source: "feed", feed_metal: "silver" });
    expect(noFallback.status).toBe(400);
    expect(((await noFallback.json()) as Refused).errors?.map((one) => one.path)).toEqual(["fallback_price"]);
  });

  it("refuses decimals erp-api's patterns refuse, with the field, and a unit that can't price a material", async () => {
    const call = await signedIn(STAFF.email);
    const comma = (await (await call("POST", "/catalog/materials", manual("A", { manual_price: "0,5" }))).json()) as Refused;
    expect(comma.errors?.map((one) => one.path)).toEqual(["manual_price"]);
    const zero = (await (await call("POST", "/catalog/materials", manual("A", { manual_price: "0" }))).json()) as Refused;
    expect(zero.errors).toEqual([{ path: "manual_price", message: "must be greater than 0" }]);
    const percent = (await (await call("POST", "/catalog/materials", { name: "A", priced_unit: "g", price_source: "feed", feed_metal: "silver", fallback_price: "1", addon_percent: "-100" })).json()) as Refused;
    expect(percent.errors).toEqual([{ path: "addon_percent", message: "must be above -100" }]);
    const length = await call("POST", "/catalog/materials", manual("A", { priced_unit: "mm" }));
    expect(length.status).toBe(400);
    expect(((await length.json()) as Refused).detail).toBe("A material is priced by mass, volume or count, not length");
  });

  it("refuses retiring a material an active option value still selects, naming it, and nothing changes", async () => {
    const call = await signedIn(STAFF.email);
    const refused = await call("PATCH", `/catalog/materials/${SILVER_MATERIAL_ID}`, { active: false });
    expect(refused.status).toBe(409);
    const body = (await refused.json()) as Refused;
    expect(body.code).toBe("in_use");
    expect(body.used_by).toEqual({ products: [], option_values: [{ id: SILVER_ID, name: "Silver 925", active: true }], step_types: [], partners: [] });
    expect((await materialsOf(call)).data.map((one) => one.id)).toContain(SILVER_MATERIAL_ID);
  });

  it("retires a material nothing uses, leaving it out of the list, and brings one back", async () => {
    const call = await signedIn(STAFF.email);
    const titanium = (await (await call("POST", "/catalog/materials", manual("Titanium"))).json()) as Material;
    const retired = await call("PATCH", `/catalog/materials/${titanium.id}`, { active: false });
    expect(((await retired.json()) as Material).active).toBe(false);
    expect((await materialsOf(call)).data.map((one) => one.name)).not.toContain("Titanium");
    expect((await materialsOf(call, "?include_retired=true")).data.map((one) => one.name)).toContain("Titanium");

    const back = await call("PATCH", `/catalog/materials/${OLD_BRASS_ID}`, { active: true });
    expect(((await back.json()) as Material).active).toBe(true);
    expect((await materialsOf(call)).data.map((one) => one.name)).toContain("Brass (old supplier)");
  });

  it("changes a material, keeps what it is still complete, and lets it change its own name's case", async () => {
    const call = await signedIn(STAFF.email);
    const renamed = await call("PATCH", `/catalog/materials/${GOLD_MATERIAL_ID}`, { name: "GOLD 18K", addon_percent: "12" });
    expect(await renamed.json()).toMatchObject({ name: "GOLD 18K", addon_percent: "12", current_price: { unit_price: "67.312", source: "feed" } });
    const clash = (await (await call("PATCH", `/catalog/materials/${GOLD_MATERIAL_ID}`, { name: "silver 925" })).json()) as Refused;
    expect(clash).toMatchObject({ status: 409, code: "name_taken" });
    // Taking away the fallback of a feed material leaves it incomplete.
    const incomplete = await call("PATCH", `/catalog/materials/${GOLD_MATERIAL_ID}`, { fallback_price: null });
    expect(incomplete.status).toBe(400);
    expect(((await incomplete.json()) as Refused).errors?.map((one) => one.path)).toEqual(["fallback_price"]);
    expect((await call("PATCH", `/catalog/materials/${MISSING_ID}`, { name: "Nothing" })).status).toBe(404);
  });

  it("refuses a retired unit, for a material coming back or newly priced in one, at priced_unit", async () => {
    const call = await signedIn(STAFF.email);
    await call("POST", "/catalog/units", { name: "Grain", dimension: "mass", factor: "0.0648" });
    await call("PATCH", "/catalog/units/grain", { active: false });
    const back = await call("PATCH", `/catalog/materials/${OLD_BRASS_ID}`, { active: true, priced_unit: "grain" });
    expect(back.status).toBe(409);
    expect(await back.json()).toMatchObject({ code: "unit_retired", path: "priced_unit" });
    const created = await call("POST", "/catalog/materials", manual("Pewter", { priced_unit: "grain" }));
    expect(((await created.json()) as Refused).code).toBe("unit_retired");
  });

  it("sets a price by hand, naming the caller, and removes it twice with a 204 each time", async () => {
    const call = await signedIn(STAFF.email);
    const set = await call("PUT", `/catalog/materials/${GOLD_MATERIAL_ID}/price-override`, { price: "0.95", reason: "Supplier quote" });
    expect(set.status).toBe(200);
    const gold = (await set.json()) as Material;
    expect(gold.override).toMatchObject({ price: "0.95", reason: "Supplier quote", by_user_id: STAFF.id, by: { id: STAFF.id, name: STAFF.name } });
    expect(gold.current_price).toMatchObject({ unit_price: "0.95", source: "override" });
    expect((await call("DELETE", `/catalog/materials/${GOLD_MATERIAL_ID}/price-override`)).status).toBe(204);
    expect((await call("DELETE", `/catalog/materials/${GOLD_MATERIAL_ID}/price-override`)).status).toBe(204);
    expect(await (await call("GET", `/catalog/materials/${GOLD_MATERIAL_ID}`)).json()).toMatchObject({ override: null, current_price: { unit_price: "66.11", source: "feed" } });
    const refused = await call("PUT", `/catalog/materials/${GOLD_MATERIAL_ID}/price-override`, { price: "1,5" });
    expect(((await refused.json()) as Refused).errors?.map((one) => one.path)).toEqual(["price"]);
    expect((await call("DELETE", `/catalog/materials/${MISSING_ID}/price-override`)).status).toBe(404);
  });

  it("keeps a hand-set price, a change or a new material from staff without the permission, with a 403", async () => {
    const call = await signedIn(PRICING_READER.email);
    expect((await call("PUT", `/catalog/materials/${GOLD_MATERIAL_ID}/price-override`, { price: "1" })).status).toBe(403);
    expect((await call("DELETE", `/catalog/materials/${SILVER_MATERIAL_ID}/price-override`)).status).toBe(403);
    expect((await call("POST", "/catalog/materials", manual("Titanium"))).status).toBe(403);
    expect((await call("PATCH", `/catalog/materials/${GOLD_MATERIAL_ID}`, { name: "Gold" })).status).toBe(403);
    expect((await call("POST", "/catalog/units", { name: "Grain", dimension: "mass", factor: "0.0648" })).status).toBe(403);
    expect((await call("PATCH", "/catalog/units/pennyweight", { name: "Dwt" })).status).toBe(403);
    // Reading is allowed.
    expect((await call("GET", "/catalog/materials")).status).toBe(200);
    expect((await call("GET", "/catalog/feed-metals")).status).toBe(200);
  });
});

describe("fake erp-api feed metals", () => {
  it("lists silver and gold with a price an hour or two old, and platinum with no price in the currency", async () => {
    const call = await signedIn(STAFF.email);
    const { data } = (await (await call("GET", "/catalog/feed-metals")).json()) as { data: FeedMetal[] };
    expect(data.map((one) => [one.metal, one.name, one.price_per_gram, one.currency])).toEqual([
      ["silver", "Silver", "0.84", "EUR"],
      ["gold", "Gold", "60.1", "EUR"],
      ["platinum", "Platinum", null, null],
    ]);
    expect(Math.abs(Date.now() - 2 * HOUR_MS - Date.parse(data[0]!.as_of!))).toBeLessThan(10_000);
    expect(data[2]!.as_of).toBeNull();
  });

  it("dates its snapshots from the clock it is given", () => {
    const at = Date.parse("2026-12-08T12:00:00.000Z");
    const metals = bodyOf(createCatalogItems(() => at).feedMetals()).data;
    expect(metals[0]!.as_of).toBe("2026-12-08T10:00:00.000Z");
  });

  it("gives silver 30 daily prices from 0.84 to 0.91, as strings, and keeps to the range asked", () => {
    // A fixed clock, so the days asked and the days answered can't straddle midnight.
    const at = Date.parse("2026-12-08T12:00:00.000Z");
    const items = createCatalogItems(() => at);
    const day = (ago: number) => new Date(at - ago * DAY_MS).toISOString().slice(0, 10);
    const history = bodyOf(items.metalHistory("silver", day(40), day(0)));
    expect(history).toMatchObject({ metal: "silver", currency: "EUR" });
    expect(history.points).toHaveLength(30);
    expect(history.points[0]).toEqual({ day: day(29), price_per_gram: "0.84" });
    expect(history.points.at(-1)).toEqual({ day: day(0), price_per_gram: "0.91" });
    expect(history.points.every((point) => /^\d+\.\d+$/.test(point.price_per_gram))).toBe(true);
    // Never falling, and the days run oldest first.
    const prices = history.points.map((point) => Number(point.price_per_gram));
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    const week = bodyOf(items.metalHistory("silver", day(6), day(0)));
    expect(week.points.map((point) => point.day)).toEqual([6, 5, 4, 3, 2, 1, 0].map(day));
  });

  it("has no points for a metal with no price in the currency, a 404 for an unknown metal and a 400 for a bad range", async () => {
    const call = await signedIn(STAFF.email);
    const range = `from=${new Date(Date.now() - 5 * DAY_MS).toISOString().slice(0, 10)}&to=${new Date().toISOString().slice(0, 10)}`;
    expect(((await (await call("GET", `/catalog/feed-metals/platinum/history?${range}`)).json()) as FeedMetalHistory).points).toEqual([]);
    expect((await call("GET", `/catalog/feed-metals/copper/history?${range}`)).status).toBe(404);
    expect((await call("GET", "/catalog/feed-metals/silver/history")).status).toBe(400);
    expect((await call("GET", "/catalog/feed-metals/silver/history?from=2026-12-08&to=2026-12-01")).status).toBe(400);
    expect((await call("GET", "/catalog/feed-metals/silver/history?from=2025-01-01&to=2026-12-01")).status).toBe(400);
  });
});

describe("fake erp-api units", () => {
  it("adds a unit of the workspace, making its key from the name, with nothing using it", async () => {
    const call = await signedIn(STAFF.email);
    const created = await call("POST", "/catalog/units", { name: "Grain", dimension: "mass", factor: "0.0648" });
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({
      key: "grain",
      name: "Grain",
      dimension: "mass",
      factor: "0.0648",
      seeded: false,
      active: true,
      used_by: { materials: [], step_types: [], min_size_surcharges: 0 },
    });
    expect(((await (await call("GET", "/catalog/units")).json()) as { data: Unit[] }).data.map((one) => one.key)).toContain("grain");
    const same = (await (await call("POST", "/catalog/units", { name: "Grain!", dimension: "mass", factor: "0.0648" })).json()) as Unit;
    expect(same.key).toBe("grain_2");
  });

  it("answers the same Idempotency-Key and body with the first unit", async () => {
    const call = await signedIn(STAFF.email);
    const headers = { "idempotency-key": "u-1" };
    const body = { name: "Grain", dimension: "mass", factor: "0.0648" };
    await call("POST", "/catalog/units", body, headers);
    const again = await call("POST", "/catalog/units", body, headers);
    expect(again.status).toBe(201);
    const { data } = (await (await call("GET", "/catalog/units")).json()) as { data: Unit[] };
    expect(data.filter((one) => one.name === "Grain")).toHaveLength(1);
  });

  it("refuses a name another unit has in any case, built-in ones included, with that unit", async () => {
    const call = await signedIn(STAFF.email);
    const gram = (await (await call("POST", "/catalog/units", { name: "gram", dimension: "mass", factor: "1" })).json()) as Refused;
    expect(gram).toMatchObject({ status: 409, code: "name_taken" });
    expect(gram.unit).toMatchObject({ key: "g", name: "Gram", seeded: true, used_by: null });
    const own = (await (await call("POST", "/catalog/units", { name: "PENNYWEIGHT", dimension: "mass", factor: "1.5" })).json()) as Refused;
    expect(own.unit).toMatchObject({ key: "pennyweight", seeded: false });
    const factor = await call("POST", "/catalog/units", { name: "Grain", dimension: "mass", factor: "0" });
    expect(((await factor.json()) as Refused).errors).toEqual([{ path: "factor", message: "must be greater than 0" }]);
  });

  it("refuses to change a built-in unit with a 409 unit_seeded, and a missing one with 404", async () => {
    const call = await signedIn(STAFF.email);
    const refused = await call("PATCH", "/catalog/units/g", { name: "Grams" });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as Refused).code).toBe("unit_seeded");
    expect((await call("PATCH", "/catalog/units/nothing", { name: "Nothing" })).status).toBe(404);
  });

  it("changes a unit nothing uses, and refuses a factor change once a material is priced in it", async () => {
    const call = await signedIn(STAFF.email);
    const renamed = (await (await call("PATCH", "/catalog/units/pennyweight", { name: "PENNYWEIGHT", factor: "1.555" })).json()) as Unit;
    expect(renamed).toMatchObject({ name: "PENNYWEIGHT", factor: "1.555" });

    await call("POST", "/catalog/units", { name: "Grain", dimension: "mass", factor: "0.0648" });
    const material = (await (await call("POST", "/catalog/materials", manual("Pewter", { priced_unit: "grain" }))).json()) as Material;
    const refused = await call("PATCH", "/catalog/units/grain", { factor: "0.065" });
    expect(refused.status).toBe(409);
    const body = (await refused.json()) as Refused;
    expect(body.code).toBe("unit_in_use");
    expect(body.used_by).toEqual({ materials: [{ id: material.id, name: "Pewter", active: true }], step_types: [], min_size_surcharges: 0 });
    // The same factor written another way, and a rename, change nothing a price depends on.
    expect(((await (await call("PATCH", "/catalog/units/grain", { factor: "0.06480", name: "Grains" })).json()) as Unit).name).toBe("Grains");
  });

  it("refuses retiring a unit an active material is priced in, then retires it once the material is retired", async () => {
    const call = await signedIn(STAFF.email);
    await call("POST", "/catalog/units", { name: "Grain", dimension: "mass", factor: "0.0648" });
    const material = (await (await call("POST", "/catalog/materials", manual("Pewter", { priced_unit: "grain" }))).json()) as Material;
    const refused = await call("PATCH", "/catalog/units/grain", { active: false });
    expect(refused.status).toBe(409);
    const body = (await refused.json()) as Refused;
    expect(body.code).toBe("in_use");
    expect(body.used_by).toEqual({ materials: [{ id: material.id, name: "Pewter", active: true }], step_types: [], min_size_surcharges: 0 });

    await call("PATCH", `/catalog/materials/${material.id}`, { active: false });
    expect(((await (await call("PATCH", "/catalog/units/grain", { active: false })).json()) as Unit).active).toBe(false);
    expect(((await (await call("GET", "/catalog/units")).json()) as { data: Unit[] }).data.map((one) => one.key)).not.toContain("grain");
    // A retired material still holds the factor, as erp-api counts retired users there.
    expect((await call("PATCH", "/catalog/units/grain", { factor: "0.07" })).status).toBe(409);
  });
});

const groupsOf = async (call: Call, query = "") => ((await (await call("GET", `/catalog/option-groups${query}`)).json()) as { data: OptionGroup[] }).data;
const valuesOf = async (call: Call) => (await groupsOf(call, "?include_retired=true")).flatMap((group) => group.values);
const categoriesOf = async (call: Call) => ((await (await call("GET", "/catalog/categories")).json()) as { data: Category[] }).data;
const rulesOf = async (call: Call) => ((await (await call("GET", "/catalog/option-rules")).json()) as { data: OptionRule[] }).data;
const CAST_RING = { id: CAST_RING_ID, name: "Cast ring", active: true };

describe("fake erp-api option groups and values", () => {
  it("leaves out the retired Satin, and keeps it with include_retired=true", async () => {
    const call = await signedIn(STAFF.email);
    const finish = (groups: OptionGroup[]) => groups.find((group) => group.id === FINISH_GROUP_ID)!;
    expect(finish(await groupsOf(call)).values.map((value) => value.name)).toEqual(["Polished", "Raw"]);
    expect(finish(await groupsOf(call, "?include_retired=true")).values.map((value) => value.name)).toEqual(["Polished", "Raw", "Satin"]);
  });

  it("lists the products offering a group, by name, and counts a value's rules for both of its ends", async () => {
    const call = await signedIn(STAFF.email);
    const groups = await groupsOf(call);
    expect(groups.find((group) => group.id === PRINT_MATERIAL_GROUP_ID)?.used_by.products.map((one) => one.name)).toEqual(["Desk tidy", "Luna logo stand", "Nameplate"]);
    expect(groups.find((group) => group.id === METAL_MATERIAL_GROUP_ID)?.used_by.products).toEqual([CAST_RING]);
    // Gold 18k requires Polished: the rule counts for both.
    const values = groups.flatMap((group) => group.values);
    expect(values.find((value) => value.id === GOLD_ID)?.used_by.rules).toBe(1);
    expect(values.find((value) => value.id === POLISHED_ID)?.used_by.rules).toBe(1);
    expect(values.find((value) => value.id === RAW_ID)?.used_by.rules).toBe(0);
  });

  it("refuses retiring Polished, a default of Cast ring, and Raw, which it offers, with 409 in_use naming Cast ring", async () => {
    const call = await signedIn(STAFF.email);
    const refused = await call("PATCH", `/catalog/option-values/${POLISHED_ID}`, { active: false });
    expect(refused.status).toBe(409);
    const body = (await refused.json()) as Refused;
    expect(body.code).toBe("in_use");
    expect(body.used_by).toEqual({ products: [CAST_RING], rules: 1, partners: [], workflows: [] });
    // Gold 18k's rule would be left with no live target, so it blocks too.
    expect(body.rules?.map((one) => one.id)).toEqual([GOLD_NEEDS_POLISHED_RULE_ID]);
    expect((await call("PATCH", `/catalog/option-values/${RAW_ID}`, { active: false })).status).toBe(409);
    // A retired value can still be renamed.
    expect(((await (await call("PATCH", `/catalog/option-values/${SATIN_ID}`, { name: "Satin sheen" })).json()) as OptionValue).name).toBe("Satin sheen");
  });

  it("retires a value nothing offers, and brings it back", async () => {
    const call = await signedIn(STAFF.email);
    const made = (await (await call("POST", `/catalog/option-groups/${FINISH_GROUP_ID}/values`, { name: "Matte" })).json()) as OptionValue;
    expect(made).toMatchObject({ key: "matte", name: "Matte", group_id: FINISH_GROUP_ID, material_id: null, active: true });
    expect(((await (await call("PATCH", `/catalog/option-values/${made.id}`, { active: false })).json()) as OptionValue).active).toBe(false);
    expect(((await (await call("PATCH", `/catalog/option-values/${made.id}`, { active: true })).json()) as OptionValue).active).toBe(true);
  });

  it("refuses a name another group has, in any case, with that group", async () => {
    const call = await signedIn(STAFF.email);
    const refused = await call("PATCH", `/catalog/option-groups/${PRINT_MATERIAL_GROUP_ID}`, { name: "finish" });
    expect(refused.status).toBe(409);
    const body = (await refused.json()) as Refused;
    expect(body.code).toBe("name_taken");
    expect(body.option_group).toMatchObject({ id: FINISH_GROUP_ID, key: "finish", name: "Finish" });
    // A group may change its own name to another case.
    expect(((await (await call("PATCH", `/catalog/option-groups/${FINISH_GROUP_ID}`, { name: "FINISH" })).json()) as OptionGroup).name).toBe("FINISH");
  });

  it("makes a group with its key from the name, refuses its name again and replays an Idempotency-Key", async () => {
    const call = await signedIn(STAFF.email);
    const created = await call("POST", "/catalog/option-groups", { name: "Stone setting" }, { "idempotency-key": "group-1" });
    expect(created.status).toBe(201);
    const group = (await created.json()) as OptionGroup;
    expect(group).toMatchObject({ key: "stone_setting", name: "Stone setting", active: true, values: [], used_by: { products: [] } });
    const again = (await (await call("POST", "/catalog/option-groups", { name: "Stone setting" }, { "idempotency-key": "group-1" })).json()) as OptionGroup;
    expect(again.id).toBe(group.id);
    const reused = await call("POST", "/catalog/option-groups", { name: "Another" }, { "idempotency-key": "group-1" });
    expect(((await reused.json()) as Refused).code).toBe("idempotency_key_reused");
    const taken = (await (await call("POST", "/catalog/option-groups", { name: "STONE SETTING" })).json()) as Refused;
    expect(taken).toMatchObject({ code: "name_taken", option_group: { id: group.id } });
    expect((await call("POST", "/catalog/option-groups", { name: "Other", key: "finish" })).status).toBe(409);
    expect((await call("POST", "/catalog/option-groups", { name: " " })).status).toBe(400);
  });

  it("refuses retiring a group an active product offers, with those products", async () => {
    const call = await signedIn(STAFF.email);
    const refused = await call("PATCH", `/catalog/option-groups/${FINISH_GROUP_ID}`, { active: false });
    expect(refused.status).toBe(409);
    const body = (await refused.json()) as Refused;
    expect(body.used_by).toEqual({ products: [CAST_RING] });
    // Polished is the last live target of Gold 18k's rule, and Gold 18k is in another group, so the rule blocks too.
    expect(body.rules?.map((one) => one.id)).toEqual([GOLD_NEEDS_POLISHED_RULE_ID]);
    const stone = (await (await call("POST", "/catalog/option-groups", { name: "Stone setting" })).json()) as OptionGroup;
    expect(((await (await call("PATCH", `/catalog/option-groups/${stone.id}`, { active: false })).json()) as OptionGroup).active).toBe(false);
    expect((await groupsOf(call)).map((group) => group.id)).not.toContain(stone.id);
    expect((await call("PATCH", `/catalog/option-groups/${stone.id}`, { colour: "red" })).status).toBe(400);
  });

  it("refuses a value's name that the group has, a retired material, and an unknown group or material", async () => {
    const call = await signedIn(STAFF.email);
    const taken = (await (await call("POST", `/catalog/option-groups/${FINISH_GROUP_ID}/values`, { name: "satin" })).json()) as Refused;
    expect(taken).toMatchObject({ code: "name_taken", option_value: { id: SATIN_ID, active: false } });
    // The same name in another group is free.
    expect((await call("POST", `/catalog/option-groups/${PRINT_MATERIAL_GROUP_ID}/values`, { name: "Polished" })).status).toBe(201);

    const retired = await call("POST", `/catalog/option-groups/${PRINT_MATERIAL_GROUP_ID}/values`, { name: "Old brass", material_id: OLD_BRASS_ID });
    expect(retired.status).toBe(409);
    expect(await retired.json()).toMatchObject({ code: "material_retired", path: "material_id" });
    expect((await call("POST", `/catalog/option-groups/${PRINT_MATERIAL_GROUP_ID}/values`, { name: "Ghost", material_id: MISSING_ID })).status).toBe(404);
    expect((await call("POST", `/catalog/option-groups/${MISSING_ID}/values`, { name: "Ghost" })).status).toBe(404);
    const picked = (await (await call("POST", `/catalog/option-groups/${PRINT_MATERIAL_GROUP_ID}/values`, { name: "Pewter", material_id: SILVER_MATERIAL_ID })).json()) as OptionValue;
    expect(picked.material_id).toBe(SILVER_MATERIAL_ID);
  });

  it("refuses a value change that picks a retired material, or restores onto a retired group", async () => {
    const call = await signedIn(STAFF.email);
    const picked = await call("PATCH", `/catalog/option-values/${RAW_ID}`, { material_id: OLD_BRASS_ID });
    expect(picked.status).toBe(409);
    expect(await picked.json()).toMatchObject({ code: "material_retired", path: "material_id" });
    expect(((await (await call("PATCH", `/catalog/option-values/${RAW_ID}`, { material_id: GOLD_MATERIAL_ID })).json()) as OptionValue).material_id).toBe(GOLD_MATERIAL_ID);
    expect(((await (await call("PATCH", `/catalog/option-values/${RAW_ID}`, { material_id: null })).json()) as OptionValue).material_id).toBeNull();

    const group = (await (await call("POST", "/catalog/option-groups", { name: "Stone setting" })).json()) as OptionGroup;
    const value = (await (await call("POST", `/catalog/option-groups/${group.id}/values`, { name: "Prong" })).json()) as OptionValue;
    await call("PATCH", `/catalog/option-values/${value.id}`, { active: false });
    await call("PATCH", `/catalog/option-groups/${group.id}`, { active: false });
    const restored = await call("PATCH", `/catalog/option-values/${value.id}`, { active: true });
    expect(restored.status).toBe(409);
    expect(await restored.json()).toMatchObject({ code: "option_group_retired", path: "group_id" });
    expect((await call("PATCH", `/catalog/option-values/${MISSING_ID}`, { name: "Ghost" })).status).toBe(404);
  });

  it("is writable only with catalog.write", async () => {
    const call = await signedIn(PRICING_READER.email);
    expect((await call("POST", "/catalog/option-groups", { name: "Stone setting" })).status).toBe(403);
    expect((await call("DELETE", `/catalog/option-rules/${GOLD_NEEDS_POLISHED_RULE_ID}`)).status).toBe(403);
  });
});

describe("fake erp-api option rules", () => {
  it("refuses a rule that targets its own value with a 400 at target_value_ids", async () => {
    const call = await signedIn(STAFF.email);
    const refused = await call("POST", "/catalog/option-rules", { kind: "excludes", value_id: RAW_ID, target_value_ids: [RAW_ID] });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as Refused).errors?.map((one) => one.path)).toEqual(["target_value_ids"]);
    const repeated = await call("POST", "/catalog/option-rules", { kind: "excludes", value_id: RAW_ID, target_value_ids: [GOLD_ID, GOLD_ID] });
    expect(((await repeated.json()) as Refused).errors?.map((one) => one.path)).toEqual(["target_value_ids"]);
    const empty = await call("POST", "/catalog/option-rules", { kind: "excludes", value_id: RAW_ID, target_value_ids: [] });
    expect(((await empty.json()) as Refused).errors?.map((one) => one.path)).toEqual(["target_value_ids"]);
    expect(await rulesOf(call)).toHaveLength(1);
  });

  it("adds a rule, which counts for its values, and refuses an unknown value with a 404", async () => {
    const call = await signedIn(STAFF.email);
    const created = await call("POST", "/catalog/option-rules", { kind: "excludes", value_id: RAW_ID, target_value_ids: [GOLD_ID, SILVER_ID] });
    expect(created.status).toBe(201);
    const rule = (await created.json()) as OptionRule;
    expect(rule).toMatchObject({
      kind: "excludes",
      value_id: RAW_ID,
      target_value_ids: [GOLD_ID, SILVER_ID],
      value: { id: RAW_ID, name: "Raw", active: true },
      targets: [
        { id: GOLD_ID, name: "Gold 18k", active: true },
        { id: SILVER_ID, name: "Silver 925", active: true },
      ],
    });
    expect((await rulesOf(call)).map((one) => one.id)).toEqual([GOLD_NEEDS_POLISHED_RULE_ID, rule.id]);
    const values = await valuesOf(call);
    expect(values.find((value) => value.id === GOLD_ID)?.used_by.rules).toBe(2);
    expect(values.find((value) => value.id === RAW_ID)?.used_by.rules).toBe(1);
    expect((await call("POST", "/catalog/option-rules", { kind: "excludes", value_id: MISSING_ID, target_value_ids: [GOLD_ID] })).status).toBe(404);
  });

  it("shows a retired target group as active: false on the rule's target", async () => {
    const call = await signedIn(STAFF.email);
    const group = (await (await call("POST", "/catalog/option-groups", { name: "Stone setting" })).json()) as OptionGroup;
    const prong = (await (await call("POST", `/catalog/option-groups/${group.id}/values`, { name: "Prong" })).json()) as OptionValue;
    const created = await call("POST", "/catalog/option-rules", { kind: "requires", value_id: GOLD_ID, target_value_ids: [POLISHED_ID, prong.id] });
    expect(created.status).toBe(201);
    // Polished stays live, so retiring the group leaves Gold 18k's rule a live target.
    expect((await call("PATCH", `/catalog/option-groups/${group.id}`, { active: false })).status).toBe(200);
    const rule = (await rulesOf(call)).find((one) => one.target_value_ids.includes(prong.id))!;
    expect(rule.targets).toEqual([
      { id: POLISHED_ID, name: "Polished", active: true },
      { id: prong.id, name: "Prong", active: false },
    ]);
    expect(rule.value.active).toBe(true);
    // A rename shows in the rule too.
    await call("PATCH", `/catalog/option-values/${GOLD_ID}`, { name: "Gold 22k" });
    expect((await rulesOf(call))[0]?.value.name).toBe("Gold 22k");
  });

  it("refuses a rule onto a retired value with 409 option_value_retired at that field", async () => {
    const call = await signedIn(STAFF.email);
    const onTarget = await call("POST", "/catalog/option-rules", { kind: "requires", value_id: RAW_ID, target_value_ids: [GOLD_ID, SATIN_ID] });
    expect(onTarget.status).toBe(409);
    expect(await onTarget.json()).toMatchObject({ code: "option_value_retired", path: "target_value_ids.1" });
    const alone = await call("POST", "/catalog/option-rules", { kind: "requires", value_id: RAW_ID, target_value_ids: [SATIN_ID] });
    expect(await alone.json()).toMatchObject({ code: "option_value_retired", path: "target_value_ids.0" });
    // The value is named first, before any target.
    const onValue = await call("POST", "/catalog/option-rules", { kind: "requires", value_id: SATIN_ID, target_value_ids: [RAW_ID] });
    expect(await onValue.json()).toMatchObject({ code: "option_value_retired", path: "value_id" });
    expect(await rulesOf(call)).toHaveLength(1);
  });

  it("refuses a rule the value already has with 409 rule_exists, and its opposite with 409 rule_conflict, each with that rule", async () => {
    const call = await signedIn(STAFF.email);
    const again = await call("POST", "/catalog/option-rules", { kind: "requires", value_id: GOLD_ID, target_value_ids: [POLISHED_ID] });
    expect(again.status).toBe(409);
    const exists = (await again.json()) as Refused;
    expect(exists.code).toBe("rule_exists");
    expect(exists.rule?.id).toBe(GOLD_NEEDS_POLISHED_RULE_ID);
    const opposite = await call("POST", "/catalog/option-rules", { kind: "excludes", value_id: GOLD_ID, target_value_ids: [POLISHED_ID, RAW_ID] });
    expect(opposite.status).toBe(409);
    const clash = (await opposite.json()) as Refused;
    expect(clash.code).toBe("rule_conflict");
    expect(clash.rule?.id).toBe(GOLD_NEEDS_POLISHED_RULE_ID);
    expect(await rulesOf(call)).toHaveLength(1);
    // The other kind on targets the rule doesn't share is fine.
    expect((await call("POST", "/catalog/option-rules", { kind: "excludes", value_id: GOLD_ID, target_value_ids: [RAW_ID] })).status).toBe(201);
  });

  it("refuses retiring a value that is the last live target of a live value's requires rule, even when no product offers it", async () => {
    const call = await signedIn(STAFF.email);
    const matte = (await (await call("POST", `/catalog/option-groups/${FINISH_GROUP_ID}/values`, { name: "Matte" })).json()) as OptionValue;
    const glossy = (await (await call("POST", `/catalog/option-groups/${FINISH_GROUP_ID}/values`, { name: "Glossy" })).json()) as OptionValue;
    const made = (await (await call("POST", "/catalog/option-rules", { kind: "requires", value_id: glossy.id, target_value_ids: [matte.id] })).json()) as OptionRule;
    const refused = await call("PATCH", `/catalog/option-values/${matte.id}`, { active: false });
    expect(refused.status).toBe(409);
    const body = (await refused.json()) as Refused;
    expect(body.code).toBe("in_use");
    expect(body.used_by).toMatchObject({ products: [] });
    expect(body.rules?.map((one) => one.id)).toEqual([made.id]);

    // Retiring Glossy first lets Matte go, and Glossy then can't come back: its only target is retired.
    expect((await call("PATCH", `/catalog/option-values/${glossy.id}`, { active: false })).status).toBe(200);
    expect((await call("PATCH", `/catalog/option-values/${matte.id}`, { active: false })).status).toBe(200);
    const back = await call("PATCH", `/catalog/option-values/${glossy.id}`, { active: true });
    expect(back.status).toBe(409);
    const stuck = (await back.json()) as Refused;
    expect(stuck.code).toBe("rule_targets_retired");
    expect(stuck.rules?.map((one) => one.id)).toEqual([made.id]);
    // Bringing Matte back first lets Glossy follow.
    expect((await call("PATCH", `/catalog/option-values/${matte.id}`, { active: true })).status).toBe(200);
    expect((await call("PATCH", `/catalog/option-values/${glossy.id}`, { active: true })).status).toBe(200);
  });

  it("lets a group's values leave together when the rule between them is inside the group, and refuses restoring one that needs a retired value", async () => {
    const call = await signedIn(STAFF.email);
    const group = (await (await call("POST", "/catalog/option-groups", { name: "Stone setting" })).json()) as OptionGroup;
    const prong = (await (await call("POST", `/catalog/option-groups/${group.id}/values`, { name: "Prong" })).json()) as OptionValue;
    const bezel = (await (await call("POST", `/catalog/option-groups/${group.id}/values`, { name: "Bezel" })).json()) as OptionValue;
    await call("POST", "/catalog/option-rules", { kind: "requires", value_id: prong.id, target_value_ids: [bezel.id] });
    // Prong's rule needs Bezel, and both leave with the group.
    expect((await call("PATCH", `/catalog/option-groups/${group.id}`, { active: false })).status).toBe(200);
    expect((await call("PATCH", `/catalog/option-groups/${group.id}`, { active: true })).status).toBe(200);

    // A rule from outside the group does block it.
    await call("POST", "/catalog/option-rules", { kind: "requires", value_id: RAW_ID, target_value_ids: [prong.id] });
    const refused = await call("PATCH", `/catalog/option-groups/${group.id}`, { active: false });
    expect(refused.status).toBe(409);
    const body = (await refused.json()) as Refused;
    expect(body.code).toBe("in_use");
    expect(body.used_by).toEqual({ products: [] });
    expect(body.rules).toHaveLength(1);
    expect(body.rules?.[0]).toMatchObject({ value_id: RAW_ID, target_value_ids: [prong.id] });
  });

  it("deletes a rule with a 204, then a 404", async () => {
    const call = await signedIn(STAFF.email);
    expect((await call("DELETE", `/catalog/option-rules/${GOLD_NEEDS_POLISHED_RULE_ID}`)).status).toBe(204);
    expect(await rulesOf(call)).toEqual([]);
    expect((await call("DELETE", `/catalog/option-rules/${GOLD_NEEDS_POLISHED_RULE_ID}`)).status).toBe(404);
    // Gold 18k no longer counts it, and nothing keeps Polished from being retired for it.
    expect((await valuesOf(call)).find((value) => value.id === GOLD_ID)?.used_by.rules).toBe(0);
  });
});

describe("fake erp-api categories", () => {
  it("shows Printed parts with Luna logo stand as the product with its own workflow", async () => {
    const call = await signedIn(STAFF.email);
    const printed = (await categoriesOf(call)).find((one) => one.id === PRINTED_CATEGORY_ID);
    expect(printed?.used_by.own_workflow_products).toEqual([{ id: LUNA_LOGO_ID, name: "Luna logo stand", active: true }]);
  });

  it("refuses an added measure a pinned design file lacks, naming the products, and lets measures go", async () => {
    const call = await signedIn(STAFF.email);
    const refused = await call("PATCH", `/catalog/categories/${PRINTED_CATEGORY_ID}`, { required_measures: ["volume", "page_count"] });
    expect(refused.status).toBe(409);
    const body = (await refused.json()) as Refused;
    expect(body.code).toBe("measure_missing");
    // Active ready-made products with a file, by id; Cast ring (custom) and Gift set (assembly) have none.
    expect(body.products).toEqual([
      { id: NAMEPLATE_ID, name: "Nameplate" },
      { id: LUNA_LOGO_ID, name: "Luna logo stand" },
      { id: DRAFT_PRODUCT_ID, name: "Desk tidy" },
    ]);
    // Nothing changed, and the measures it already has can be written again, or dropped.
    expect((await categoriesOf(call)).find((one) => one.id === PRINTED_CATEGORY_ID)?.required_measures).toEqual(["volume", "surface_area"]);
    const kept = (await (await call("PATCH", `/catalog/categories/${PRINTED_CATEGORY_ID}`, { required_measures: ["volume"] })).json()) as Category;
    expect(kept.required_measures).toEqual(["volume"]);
    // Cast metal parts has only Cast ring (custom, no file) and the retired Old badge, so a new measure is fine there.
    expect((await call("PATCH", `/catalog/categories/${CAST_CATEGORY_ID}`, { required_measures: ["volume", "surface_area", "page_count"] })).status).toBe(200);
    expect((await call("PATCH", `/catalog/categories/${CAST_CATEGORY_ID}`, { required_measures: ["colour"] })).status).toBe(400);
  });

  it("refuses retiring a category with active products, with their count, and retires an empty one", async () => {
    const call = await signedIn(STAFF.email);
    const refused = await call("PATCH", `/catalog/categories/${PRINTED_CATEGORY_ID}`, { active: false });
    expect(refused.status).toBe(409);
    const body = (await refused.json()) as Refused;
    expect(body.code).toBe("in_use");
    expect(body.used_by).toEqual({ products: 3 });

    const made = (await (await call("POST", "/catalog/categories", { name: "Pendants", required_measures: ["volume"] })).json()) as Category;
    expect(made).toMatchObject({ key: "pendants", name: "Pendants", required_measures: ["volume"], active: true, workflow: null, used_by: { products: 0, own_workflow_products: [] } });
    expect(((await (await call("PATCH", `/catalog/categories/${made.id}`, { active: false })).json()) as Category).active).toBe(false);
    expect((await categoriesOf(call)).map((one) => one.id)).not.toContain(made.id);
  });

  it("refuses a name another category has with that category, and a key in use", async () => {
    const call = await signedIn(STAFF.email);
    const taken = (await (await call("POST", "/catalog/categories", { name: "assemblies" })).json()) as Refused;
    expect(taken).toMatchObject({ code: "name_taken", category: { id: ASSEMBLY_CATEGORY_ID, name: "Assemblies" } });
    const renamed = (await (await call("PATCH", `/catalog/categories/${CAST_CATEGORY_ID}`, { name: "PRINTED PARTS" })).json()) as Refused;
    expect(renamed).toMatchObject({ code: "name_taken", category: { id: PRINTED_CATEGORY_ID } });
    expect((await call("POST", "/catalog/categories", { name: "Pendants", key: "assemblies" })).status).toBe(409);
    expect((await call("PATCH", `/catalog/categories/${MISSING_ID}`, { name: "Ghost" })).status).toBe(404);
    expect((await call("PATCH", `/catalog/categories/${CAST_CATEGORY_ID}`, { key: "other" })).status).toBe(400);
  });
});

describe("fake erp-api a category's workflow", () => {
  const workflowOf = async (call: Call, categoryId: string) => (await categoriesOf(call)).find((one) => one.id === categoryId)?.workflow;
  const usedBy = async (call: Call, workflowId: string) => {
    const { data } = (await (await call("GET", "/workflow/workflows")).json()) as { data: { id: string; categories: { id: string; name: string }[] }[] };
    return data.find((one) => one.id === workflowId)?.categories.map((one) => one.name);
  };
  const put = (call: Call, categoryId: string, workflowId: string) => call("PUT", `/workflow/categories/${categoryId}/workflow`, { workflow_id: workflowId });

  it("refuses a workflow with other priced steps without pricing.write, naming the steps", async () => {
    const call = await signedIn(WORKFLOW_EDITOR.email);
    const refused = await put(call, CAST_CATEGORY_ID, WORKFLOW.id);
    expect(refused.status).toBe(403);
    const body = (await refused.json()) as Refused;
    expect(body.code).toBe("pricing_permission_required");
    expect(body.steps).toEqual(["finish", "print"]);
    expect((await workflowOf(call, CAST_CATEGORY_ID))?.name).toBe("Cast metal parts");
  });

  it("moves a category to a workflow with pricing.write, and both stores show it", async () => {
    const call = await signedIn(STAFF.email);
    const moved = await put(call, CAST_CATEGORY_ID, WORKFLOW.id);
    expect(moved.status).toBe(200);
    expect(await moved.json()).toEqual({ category_id: CAST_CATEGORY_ID, workflow_id: WORKFLOW.id });
    expect(await workflowOf(call, CAST_CATEGORY_ID)).toEqual({ id: WORKFLOW.id, name: "Standard production" });
    expect(await usedBy(call, WORKFLOW.id)).toEqual(["Cast metal parts", "Printed parts"]);
    expect(await usedBy(call, UNSAVED_WORKFLOW_ID)).toEqual([]);
  });

  it("moves a category without pricing.write when no priced step differs, and Assemblies has none to start", async () => {
    const call = await signedIn(WORKFLOW_EDITOR.email);
    const moved = await put(call, ASSEMBLY_CATEGORY_ID, UNSAVED_WORKFLOW_ID);
    expect(moved.status).toBe(200);
    expect(await workflowOf(call, ASSEMBLY_CATEGORY_ID)).toEqual({ id: UNSAVED_WORKFLOW_ID, name: "Cast metal parts" });
    expect(await usedBy(call, UNSAVED_WORKFLOW_ID)).toEqual(["Assemblies", "Cast metal parts"]);
  });

  it("answers 404 for an unknown category or workflow, 400 for a bad id, and 403 without workflow.write", async () => {
    const call = await signedIn(STAFF.email);
    expect((await put(call, MISSING_ID, WORKFLOW.id)).status).toBe(404);
    expect((await put(call, CAST_CATEGORY_ID, MISSING_ID)).status).toBe(404);
    expect((await call("PUT", `/workflow/categories/${CAST_CATEGORY_ID}/workflow`, { workflow_id: "nope" })).status).toBe(400);
    expect((await put(await signedIn(PRICING_READER.email), CAST_CATEGORY_ID, WORKFLOW.id)).status).toBe(403);
  });
});
