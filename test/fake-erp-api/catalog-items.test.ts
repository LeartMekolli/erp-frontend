import { describe, expect, it } from "vitest";

import type { Category, CheckResult, FeedMetal, FeedMetalHistory, Material, OptionGroup, OptionRule, OptionValue, Product, ProductWorkflow, Unit } from "../../src/lib/api/schema-types";

import {
  ASSEMBLY_CATEGORY_ID,
  BRASS_ID,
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
  RESIN_ID,
  SATIN_ID,
  SILVER_ID,
  createCatalogItems,
  materialId,
} from "./catalog-items";
import type { Answer } from "./orders";
import { UNSAVED_WORKFLOW_ID, WORKFLOW } from "./production";
import { CATALOG_EDITOR, FAKE_API_URL, FAKE_PASSWORD, LUNA_ID, MIRA_ID, NO_ACCESS, PRICING_READER, STAFF, WORKFLOW_EDITOR, WORKSPACE } from "./seed";
import { fakeState } from "./state";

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

  it("has every product active, Desk tidy too, newest first, and leaves the retired Old badge out of the list", () => {
    const page = bodyOf(createCatalogItems().products(new URLSearchParams()));
    expect(page.data.map((one) => one.id)).toEqual([DRAFT_PRODUCT_ID, LUNA_LOGO_ID, GIFT_SET_ID, NAMEPLATE_ID, CAST_RING_ID]);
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

  it("lists a customer only the active, published products it can order, never a retired one, newest first", () => {
    const ids = bodyOf(createCatalogItems().products(RETIRED, LUNA_ID)).data.map((one) => one.id);
    expect(ids).toEqual([LUNA_LOGO_ID, GIFT_SET_ID, NAMEPLATE_ID, CAST_RING_ID]);
  });

  it("resolves a bundle's parts to the product's name", () => {
    const giftSet = bodyOf(createCatalogItems().products(new URLSearchParams())).data.find((one) => one.id === GIFT_SET_ID);
    expect(giftSet?.parts).toEqual([{ product: { id: NAMEPLATE_ID, name: "Nameplate" }, quantity: 2, size: null }]);
  });

  it("hands out copies, so a caller can't change a record", () => {
    const items = createCatalogItems();
    const ring = (): Product => bodyOf(items.products(new URLSearchParams())).data.find((one) => one.id === CAST_RING_ID)!;
    ring().name = "Changed";
    expect(ring().name).toBe("Cast ring");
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
  product?: Product;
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
    // Every target is in another group than the value: a target in its own group is a 400 before any retired check.
    const onTarget = await call("POST", "/catalog/option-rules", { kind: "requires", value_id: GOLD_ID, target_value_ids: [RAW_ID, SATIN_ID] });
    expect(onTarget.status).toBe(409);
    expect(await onTarget.json()).toMatchObject({ code: "option_value_retired", path: "target_value_ids.1" });
    const alone = await call("POST", "/catalog/option-rules", { kind: "requires", value_id: GOLD_ID, target_value_ids: [SATIN_ID] });
    expect(await alone.json()).toMatchObject({ code: "option_value_retired", path: "target_value_ids.0" });
    // The value is named first, before any target.
    const onValue = await call("POST", "/catalog/option-rules", { kind: "requires", value_id: SATIN_ID, target_value_ids: [GOLD_ID] });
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

  it("refuses a target in the value's own group with a 400 at the first such target_value_ids.N", async () => {
    const call = await signedIn(STAFF.email);
    const refused = await call("POST", "/catalog/option-rules", { kind: "excludes", value_id: GOLD_ID, target_value_ids: [POLISHED_ID, SILVER_ID, BRASS_ID] });
    expect(refused.status).toBe(400);
    expect((await refusedWith(refused)).errors).toEqual([{ path: "target_value_ids.1", message: "must be a value of another group" }]);
    // An unknown value is still a 404, before the group is looked at.
    expect((await call("POST", "/catalog/option-rules", { kind: "excludes", value_id: GOLD_ID, target_value_ids: [SILVER_ID, MISSING_ID] })).status).toBe(404);
    expect(await rulesOf(call)).toHaveLength(1);
  });

  it("refuses a new requires rule whose every live target an existing excludes rule rules out, in both directions, with that excludes rule", async () => {
    const call = await signedIn(STAFF.email);
    const onValue = (await (await call("POST", "/catalog/option-rules", { kind: "excludes", value_id: SILVER_ID, target_value_ids: [RAW_ID] })).json()) as OptionRule;
    const fromValue = await call("POST", "/catalog/option-rules", { kind: "requires", value_id: SILVER_ID, target_value_ids: [RAW_ID] });
    expect(fromValue.status).toBe(409);
    const first = await refusedWith(fromValue);
    expect(first.code).toBe("rule_conflict");
    expect(first.rule?.id).toBe(onValue.id);

    // The excludes rule works both ways: Raw excluding Brass rules Raw out for Brass.
    const towards = (await (await call("POST", "/catalog/option-rules", { kind: "excludes", value_id: RAW_ID, target_value_ids: [BRASS_ID] })).json()) as OptionRule;
    const reverse = await call("POST", "/catalog/option-rules", { kind: "requires", value_id: BRASS_ID, target_value_ids: [RAW_ID] });
    expect(reverse.status).toBe(409);
    const second = await refusedWith(reverse);
    expect(second.code).toBe("rule_conflict");
    expect(second.rule?.id).toBe(towards.id);
    expect(await rulesOf(call)).toHaveLength(3);
  });

  it("refuses a new excludes rule that rules out every live target of an existing requires rule, with that requires rule", async () => {
    const call = await signedIn(STAFF.email);
    const refused = await call("POST", "/catalog/option-rules", { kind: "excludes", value_id: POLISHED_ID, target_value_ids: [GOLD_ID] });
    expect(refused.status).toBe(409);
    const body = await refusedWith(refused);
    expect(body.code).toBe("rule_conflict");
    expect(body.rule?.id).toBe(GOLD_NEEDS_POLISHED_RULE_ID);
    expect(await rulesOf(call)).toHaveLength(1);
  });

  it("lets a value require A or B and exclude A while B is live", async () => {
    const call = await signedIn(STAFF.email);
    expect((await call("POST", "/catalog/option-rules", { kind: "requires", value_id: SILVER_ID, target_value_ids: [POLISHED_ID, RAW_ID] })).status).toBe(201);
    expect((await call("POST", "/catalog/option-rules", { kind: "excludes", value_id: SILVER_ID, target_value_ids: [POLISHED_ID] })).status).toBe(201);
    // Now Raw is the only way: ruling it out too would leave Silver 925 unpickable.
    const refused = await call("POST", "/catalog/option-rules", { kind: "excludes", value_id: SILVER_ID, target_value_ids: [RAW_ID] });
    expect(refused.status).toBe(409);
    expect((await refusedWith(refused)).code).toBe("rule_conflict");
  });

  it("refuses retiring a value that is the last live target of a live value's requires rule, even when no product offers it", async () => {
    const call = await signedIn(STAFF.email);
    // A rule's target is a value of another group, so Matte sits in a group of its own.
    const coating = (await (await call("POST", "/catalog/option-groups", { name: "Coating" })).json()) as OptionGroup;
    const matte = (await (await call("POST", `/catalog/option-groups/${coating.id}/values`, { name: "Matte" })).json()) as OptionValue;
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

  it("lets a group with no rule towards it leave, and refuses retiring it while a rule from outside needs its value", async () => {
    const call = await signedIn(STAFF.email);
    const group = (await (await call("POST", "/catalog/option-groups", { name: "Stone setting" })).json()) as OptionGroup;
    const prong = (await (await call("POST", `/catalog/option-groups/${group.id}/values`, { name: "Prong" })).json()) as OptionValue;
    await call("POST", `/catalog/option-groups/${group.id}/values`, { name: "Bezel" });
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

type ProductPage = { data: Product[]; next_cursor: string | null };
const productsOf = async (call: Call, query = "") => (await (await call("GET", `/catalog/products${query}`)).json()) as ProductPage;
const namesOf = (page: ProductPage) => page.data.map((one) => one.name);
const productOf = async (call: Call, id: string) => (await (await call("GET", `/catalog/products/${id}`)).json()) as Product;
const refusedWith = async (response: Response) => (await response.json()) as Refused;
/** A category made through the API. */
async function categoryMade(call: Call, name: string, extra: Record<string, unknown> = {}): Promise<Category> {
  return (await (await call("POST", "/catalog/categories", { name, ...extra })).json()) as Category;
}

/** A file the fake has stored and completed, then read `reads` times: 0 leaves it uploaded, 1 measuring, 2 measured. Its version id and file id. */
function storedFile(reads: number, kind: "design" | "document" = "design", customerId?: string): { fileId: string; versionId: string } {
  const state = fakeState();
  const { file, version } = state.startFile(
    { kind, name: "pendant.stl", content_type: "model/stl", size: 3, declared_unit: "mm", ...(customerId ? { customer_id: customerId } : {}) },
    { origin: FAKE_API_URL },
  );
  state.storeObject(file.id, version.id, { contentType: "model/stl", size: 3 });
  state.completeFile(file.id, version.id);
  for (let read = 0; read < reads; read += 1) state.getFile(file.id);
  return { fileId: file.id, versionId: version.id };
}

describe("fake erp-api products: the list", () => {
  it("filters by kind and scope and sorts by name: Desk tidy, then Nameplate", async () => {
    const call = await signedIn(STAFF.email);
    expect(namesOf(await productsOf(call, "?sort=name&kind=ready_made&scope=shared"))).toEqual(["Desk tidy", "Nameplate"]);
    expect(namesOf(await productsOf(call, "?scope=private"))).toEqual(["Luna logo stand"]);
    expect(namesOf(await productsOf(call, "?published=false"))).toEqual(["Desk tidy"]);
    expect(namesOf(await productsOf(call, `?sort=name&category_id=${CAST_CATEGORY_ID}`))).toEqual(["Cast ring"]);
  });

  it("searches by part of the name in any case", async () => {
    const call = await signedIn(STAFF.email);
    expect(namesOf(await productsOf(call, "?q=ring"))).toEqual(["Cast ring"]);
    expect(namesOf(await productsOf(call, "?q=RING"))).toEqual(["Cast ring"]);
    expect(namesOf(await productsOf(call, "?q=nothing"))).toEqual([]);
  });

  it("lists newest first by default, retired ones only with include_retired", async () => {
    const call = await signedIn(STAFF.email);
    expect(namesOf(await productsOf(call))).toEqual(["Desk tidy", "Luna logo stand", "Gift set", "Nameplate", "Cast ring"]);
    expect(namesOf(await productsOf(call, "?include_retired=true"))[0]).toBe("Old badge");
    expect(namesOf(await productsOf(call, "?kind=ready_made&include_retired=true&sort=name"))).toEqual(["Desk tidy", "Luna logo stand", "Nameplate", "Old badge"]);
  });

  it("pages by name with a cursor that is only good for that sort", async () => {
    const call = await signedIn(STAFF.email);
    const first = await productsOf(call, "?sort=name&limit=2");
    expect(namesOf(first)).toEqual(["Cast ring", "Desk tidy"]);
    expect(first.next_cursor).toBe("name:2");
    expect(namesOf(await productsOf(call, "?sort=name&limit=2&cursor=name:2"))).toEqual(["Gift set", "Luna logo stand"]);
    const wrongSort = await call("GET", "/catalog/products?limit=2&cursor=name:2");
    expect(wrongSort.status).toBe(400);
    expect((await refusedWith(wrongSort)).detail).toBe("Invalid cursor");
  });

  it("refuses a filter erp-api's query doesn't allow with a 400 at that field", async () => {
    const call = await signedIn(STAFF.email);
    for (const [query, path] of [
      ["?kind=bundle", "kind"],
      ["?scope=public", "scope"],
      ["?published=yes", "published"],
      ["?sort=price", "sort"],
      ["?category_id=nope", "category_id"],
    ] as const) {
      const refused = await call("GET", `/catalog/products${query}`);
      expect(refused.status).toBe(400);
      expect((await refusedWith(refused)).errors?.map((one) => one.path)).toEqual([path]);
    }
  });

  it("gives a customer only what it can order, with the same filters, newest first like every other list", async () => {
    const call = await signedIn(STAFF.email);
    expect(namesOf(await productsOf(call, `?customer_id=${LUNA_ID}`))).toEqual(["Luna logo stand", "Gift set", "Nameplate", "Cast ring"]);
    expect(namesOf(await productsOf(call, `?customer_id=${LUNA_ID}&scope=shared&sort=name`))).toEqual(["Cast ring", "Gift set", "Nameplate"]);
  });

  it("reads one product, retired or not, and answers 404 and 400 for the others", async () => {
    const call = await signedIn(STAFF.email);
    expect((await productOf(call, OLD_BADGE_ID)).active).toBe(false);
    expect((await call("GET", `/catalog/products/${MISSING_ID}`)).status).toBe(404);
    expect((await call("GET", "/catalog/products/nope")).status).toBe(400);
  });
});

describe("fake erp-api products: making and changing one", () => {
  it("makes a product with erp-api's defaults, which counts in its category", async () => {
    const call = await signedIn(STAFF.email);
    const made = await call("POST", "/catalog/products", { name: "Pendant", category_id: CAST_CATEGORY_ID, kind: "custom" });
    expect(made.status).toBe(201);
    const pendant = (await made.json()) as Product;
    expect(pendant).toMatchObject({
      key: "pendant",
      name: "Pendant",
      kind: "custom",
      sizing: { mode: "none" },
      published: false,
      active: true,
      own_workflow: false,
      material_id: null,
      material: null,
      customer_id: null,
      customer: null,
      design_file: null,
      options: [],
      parts: [],
      category: { id: CAST_CATEGORY_ID, name: "Cast metal parts" },
    });
    expect((await categoriesOf(call)).find((one) => one.id === CAST_CATEGORY_ID)?.used_by.products).toBe(3);
    expect(namesOf(await productsOf(call, "?q=pendant"))).toEqual(["Pendant"]);
  });

  it("replays an Idempotency-Key with the same body and refuses it with another", async () => {
    const call = await signedIn(STAFF.email);
    const body = { name: "Pendant", category_id: CAST_CATEGORY_ID, kind: "custom" };
    const first = (await (await call("POST", "/catalog/products", body, { "idempotency-key": "pendant-1" })).json()) as Product;
    const again = await call("POST", "/catalog/products", body, { "idempotency-key": "pendant-1" });
    expect(again.status).toBe(201);
    expect(((await again.json()) as Product).id).toBe(first.id);
    const other = await call("POST", "/catalog/products", { ...body, name: "Locket" }, { "idempotency-key": "pendant-1" });
    expect(other.status).toBe(409);
    expect((await refusedWith(other)).code).toBe("idempotency_key_reused");
    expect(namesOf(await productsOf(call, "?q=pendant"))).toEqual(["Pendant"]);
  });

  it("refuses a name another product has in the same scope, retired ones too, with that product, and allows it for a customer", async () => {
    const call = await signedIn(STAFF.email);
    const taken = await refusedWith(await call("POST", "/catalog/products", { name: "cast RING", category_id: CAST_CATEGORY_ID, kind: "custom" }));
    expect(taken).toMatchObject({ code: "name_taken", product: { id: CAST_RING_ID, name: "Cast ring" } });
    const retired = await refusedWith(await call("POST", "/catalog/products", { name: "old badge", category_id: CAST_CATEGORY_ID, kind: "custom" }));
    expect(retired).toMatchObject({ code: "name_taken", product: { id: OLD_BADGE_ID } });

    // Luna's own scope has no Cast ring, so Luna may have one; its key is numbered.
    const own = await call("POST", "/catalog/products", { name: "Cast ring", category_id: CAST_CATEGORY_ID, kind: "custom", customer_id: LUNA_ID });
    expect(own.status).toBe(201);
    expect(await own.json()).toMatchObject({ key: "cast_ring_2", customer: { id: LUNA_ID, name: "Luna Jewels" } });
    expect((await call("POST", "/catalog/products", { name: "Cast ring", category_id: CAST_CATEGORY_ID, kind: "custom", customer_id: LUNA_ID })).status).toBe(409);
    expect((await call("POST", "/catalog/products", { name: "Cast ring", category_id: CAST_CATEGORY_ID, kind: "custom", customer_id: MIRA_ID })).status).toBe(201);
    expect((await call("POST", "/catalog/products", { name: "Locket", key: "cast_ring", category_id: CAST_CATEGORY_ID, kind: "custom" })).status).toBe(409);
  });

  it("checks sizing as erp-api does: a range's max above its min, scales above 0 up to 100, named sizes once each", async () => {
    const call = await signedIn(STAFF.email);
    const make = async (sizing: unknown) => call("POST", "/catalog/products", { name: "Pendant", category_id: CAST_CATEGORY_ID, kind: "custom", sizing });
    const errorPaths = async (sizing: unknown) => {
      const refused = await make(sizing);
      expect(refused.status).toBe(400);
      return (await refusedWith(refused)).errors?.map((one) => one.path);
    };
    expect(await errorPaths({ mode: "range", min: "3", max: "1" })).toEqual(["sizing.max"]);
    expect(await errorPaths({ mode: "range", min: "0", max: "101" })).toEqual(["sizing.min", "sizing.max"]);
    expect(await errorPaths({ mode: "range", min: "0.12345", max: "1" })).toEqual(["sizing.min"]);
    expect(await errorPaths({ mode: "named", sizes: [{ key: "S", name: "Small", scale: "1" }, { key: "S", name: "Big", scale: "2" }] })).toEqual(["sizing.sizes"]);
    expect(await errorPaths({ mode: "named", sizes: [] })).toEqual(["sizing.sizes"]);
    expect(await errorPaths({ mode: "wide" })).toEqual(["sizing.mode"]);
    const fine = await make({ mode: "named", sizes: [{ key: "S", name: " Small ", scale: "0.8" }, { key: "XL", name: "Extra large", scale: "1.5" }] });
    expect(fine.status).toBe(201);
    expect(((await fine.json()) as Product).sizing).toEqual({ mode: "named", sizes: [{ key: "S", name: "Small", scale: "0.8" }, { key: "XL", name: "Extra large", scale: "1.5" }] });
  });

  it("wants each named size to have a name of 1 to 40 characters, used once in any case", async () => {
    const call = await signedIn(STAFF.email);
    const errorsOf = async (sizes: unknown) => {
      const refused = await call("POST", "/catalog/products", { name: "Pendant", category_id: CAST_CATEGORY_ID, kind: "custom", sizing: { mode: "named", sizes } });
      expect(refused.status).toBe(400);
      return (await refusedWith(refused)).errors?.map((one) => one.path);
    };
    expect(await errorsOf([{ key: "S", scale: "1" }])).toEqual(["sizing.sizes.0.name"]);
    expect(await errorsOf([{ key: "S", name: "   ", scale: "1" }])).toEqual(["sizing.sizes.0.name"]);
    expect(await errorsOf([{ key: "S", name: "x".repeat(41), scale: "1" }])).toEqual(["sizing.sizes.0.name"]);
    const repeated = await call("POST", "/catalog/products", {
      name: "Pendant",
      category_id: CAST_CATEGORY_ID,
      kind: "custom",
      sizing: { mode: "named", sizes: [{ key: "S", name: "Small", scale: "1" }, { key: "T", name: "SMALL", scale: "2" }] },
    });
    expect(repeated.status).toBe(400);
    expect((await refusedWith(repeated)).errors).toEqual([{ path: "sizing.sizes", message: "size names must not repeat, in any case" }]);
  });

  it("reads a part's size back with its name from the sizing as it is now, and with the key once the size is gone", async () => {
    const call = await signedIn(STAFF.email);
    const set = await call("PUT", `/catalog/products/${GIFT_SET_ID}/parts`, { parts: [{ product_id: NAMEPLATE_ID, quantity: 1, size: { named: "M" } }] });
    expect(((await set.json()) as Product).parts[0]?.size).toEqual({ named: "M", name: "Medium" });
    const renamed = await call("PATCH", `/catalog/products/${NAMEPLATE_ID}`, {
      sizing: { mode: "named", sizes: [{ key: "S", name: "Small", scale: "0.8" }, { key: "M", name: "Mid", scale: "1" }] },
    });
    expect(renamed.status).toBe(200);
    expect((await productOf(call, GIFT_SET_ID)).parts[0]?.size).toEqual({ named: "M", name: "Mid" });
    // An active assembly stops the size going; a retired one doesn't.
    const onlySmall = { sizing: { mode: "named", sizes: [{ key: "S", name: "Small", scale: "0.8" }] } };
    expect((await call("PATCH", `/catalog/products/${NAMEPLATE_ID}`, onlySmall)).status).toBe(409);
    expect((await call("PATCH", `/catalog/products/${GIFT_SET_ID}`, { active: false })).status).toBe(200);
    const dropped = await call("PATCH", `/catalog/products/${NAMEPLATE_ID}`, onlySmall);
    expect(dropped.status).toBe(200);
    expect((await productOf(call, GIFT_SET_ID)).parts[0]?.size).toEqual({ named: "M", name: "M" });
  });

  it("refuses new sizing that strands an active assembly's part with 409 in_use naming the assembly, and accepts sizing that keeps the size", async () => {
    const call = await signedIn(STAFF.email);
    const set = await call("PUT", `/catalog/products/${GIFT_SET_ID}/parts`, { parts: [{ product_id: NAMEPLATE_ID, quantity: 1, size: { named: "M" } }] });
    expect(set.status).toBe(200);
    const refused = await call("PATCH", `/catalog/products/${NAMEPLATE_ID}`, { sizing: { mode: "named", sizes: [{ key: "S", name: "Small", scale: "0.8" }] } });
    expect(refused.status).toBe(409);
    const body = await refusedWith(refused);
    expect(body.code).toBe("in_use");
    expect(body.used_by).toEqual({ assemblies: [{ id: GIFT_SET_ID, name: "Gift set", active: true }] });
    expect((await productOf(call, NAMEPLATE_ID)).sizing).toMatchObject({ mode: "named" });
    expect(((await productOf(call, NAMEPLATE_ID)).sizing as { sizes: unknown[] }).sizes).toHaveLength(3);
    // The size staying, whatever it is called or scaled to, is fine; so is changing nothing a part reads.
    const kept = await call("PATCH", `/catalog/products/${NAMEPLATE_ID}`, { sizing: { mode: "named", sizes: [{ key: "M", name: "Mid", scale: "1.1" }] } });
    expect(kept.status).toBe(200);
    // A named size is no scale: a range stranding it is refused too.
    expect((await call("PATCH", `/catalog/products/${NAMEPLATE_ID}`, { sizing: { mode: "range", min: "2", max: "3" } })).status).toBe(409);
  });

  it("resolves a part with no size at scale 1: stranded only by a range that leaves 1 out", async () => {
    const call = await signedIn(STAFF.email);
    // Gift set takes Nameplate at no size.
    const outside = await call("PATCH", `/catalog/products/${NAMEPLATE_ID}`, { sizing: { mode: "range", min: "2", max: "3" } });
    expect(outside.status).toBe(409);
    expect((await refusedWith(outside)).used_by).toEqual({ assemblies: [{ id: GIFT_SET_ID, name: "Gift set", active: true }] });
    expect((await call("PATCH", `/catalog/products/${NAMEPLATE_ID}`, { sizing: { mode: "range", min: "0.5", max: "3" } })).status).toBe(200);
    expect((await call("PATCH", `/catalog/products/${NAMEPLATE_ID}`, { sizing: { mode: "named", sizes: [{ key: "S", name: "Small", scale: "0.8" }] } })).status).toBe(200);
    // Only a ready-made product is checked.
    expect((await call("PATCH", `/catalog/products/${CAST_RING_ID}`, { sizing: { mode: "range", min: "1", max: "2" } })).status).toBe(200);
  });

  it("refuses an assembly with a sizing or a customer with a 400, and an unknown category, material or customer with a 404", async () => {
    const call = await signedIn(STAFF.email);
    const base = { name: "Pair", category_id: ASSEMBLY_CATEGORY_ID, kind: "assembly" };
    const sized = await call("POST", "/catalog/products", { ...base, sizing: { mode: "range", min: "0.5", max: "2" } });
    expect(sized.status).toBe(400);
    expect((await refusedWith(sized)).detail).toMatch(/^sizing: an assembly has no sizing/);
    const owned = await call("POST", "/catalog/products", { ...base, customer_id: LUNA_ID });
    expect(owned.status).toBe(400);
    expect((await refusedWith(owned)).detail).toMatch(/^customer_id: an assembly is part of the shared catalog/);
    expect((await call("POST", "/catalog/products", { ...base, category_id: MISSING_ID })).status).toBe(404);
    expect((await call("POST", "/catalog/products", { ...base, material_id: MISSING_ID })).status).toBe(404);
    expect((await call("POST", "/catalog/products", { ...base, customer_id: MISSING_ID, kind: "custom" })).status).toBe(404);
    expect((await call("POST", "/catalog/products", { name: "", category_id: "nope", kind: "bundle" })).status).toBe(400);
  });

  it("refuses a retired category or material with 409 at its field", async () => {
    const call = await signedIn(STAFF.email);
    const empty = await categoryMade(call, "Pendants");
    expect((await call("PATCH", `/catalog/categories/${empty.id}`, { active: false })).status).toBe(200);
    const category = await refusedWith(await call("POST", "/catalog/products", { name: "Pendant", category_id: empty.id, kind: "custom" }));
    expect(category).toMatchObject({ code: "category_retired", path: "category_id" });
    const material = await refusedWith(await call("POST", "/catalog/products", { name: "Pendant", category_id: CAST_CATEGORY_ID, kind: "custom", material_id: OLD_BRASS_ID }));
    expect(material).toMatchObject({ code: "material_retired", path: "material_id" });
  });

  it("refuses moving Nameplate to a category needing page_count with 409 file_measure_missing, naming the measure and the category, and moves it to one its file covers", async () => {
    const call = await signedIn(STAFF.email);
    const needy = await categoryMade(call, "Booklets", { required_measures: ["page_count"] });
    const refused = await call("PATCH", `/catalog/products/${NAMEPLATE_ID}`, { category_id: needy.id });
    expect(refused.status).toBe(409);
    const body = await refusedWith(refused);
    expect(body).toMatchObject({ code: "file_measure_missing", measures: ["page_count"], category: { id: needy.id, name: "Booklets" } });
    expect((await productOf(call, NAMEPLATE_ID)).category_id).toBe(PRINTED_CATEGORY_ID);

    const covered = await categoryMade(call, "Plates", { required_measures: ["volume"] });
    const moved = await call("PATCH", `/catalog/products/${NAMEPLATE_ID}`, { category_id: covered.id });
    expect(moved.status).toBe(200);
    expect(((await moved.json()) as Product).category).toEqual({ id: covered.id, name: "Plates" });
    // Cast ring has no file, so it moves anywhere.
    expect((await call("PATCH", `/catalog/products/${CAST_RING_ID}`, { category_id: needy.id })).status).toBe(200);
  });

  it("refuses a category move that changes the priced steps without pricing.write, naming them, unless the product has its own workflow", async () => {
    const editor = await signedIn(CATALOG_EDITOR.email);
    const refused = await editor("PATCH", `/catalog/products/${CAST_RING_ID}`, { category_id: PRINTED_CATEGORY_ID });
    expect(refused.status).toBe(403);
    expect(await refusedWith(refused)).toMatchObject({ code: "pricing_permission_required", steps: ["finish", "print"] });
    expect((await productOf(editor, CAST_RING_ID)).category_id).toBe(CAST_CATEGORY_ID);
    // Luna logo stand has a workflow of its own, so its category moves freely.
    const own = await editor("PATCH", `/catalog/products/${LUNA_LOGO_ID}`, { category_id: CAST_CATEGORY_ID });
    expect(own.status).toBe(200);
    // Nothing else changes with the move: a product's other fields don't need pricing.write.
    expect((await editor("PATCH", `/catalog/products/${CAST_RING_ID}`, { published: false })).status).toBe(200);
  });

  it("lets pricing.write move a category with other priced steps", async () => {
    const staff = await signedIn(STAFF.email);
    const moved = await staff("PATCH", `/catalog/products/${CAST_RING_ID}`, { category_id: PRINTED_CATEGORY_ID });
    expect(moved.status).toBe(200);
    expect(((await moved.json()) as Product).category_id).toBe(PRINTED_CATEGORY_ID);
  });

  it("refuses retiring Nameplate while Gift set has it as a part, with erp-api's used_by.assemblies, then retires it", async () => {
    const call = await signedIn(STAFF.email);
    const refused = await call("PATCH", `/catalog/products/${NAMEPLATE_ID}`, { active: false });
    expect(refused.status).toBe(409);
    const body = await refusedWith(refused);
    expect(body.code).toBe("in_use");
    expect(body.used_by).toEqual({ assemblies: [{ id: GIFT_SET_ID, name: "Gift set", active: true }] });
    expect((await productOf(call, NAMEPLATE_ID)).active).toBe(true);

    expect((await call("PATCH", `/catalog/products/${GIFT_SET_ID}`, { active: false })).status).toBe(200);
    expect(((await (await call("PATCH", `/catalog/products/${NAMEPLATE_ID}`, { active: false })).json()) as Product).active).toBe(false);
  });

  it("refuses bringing a product back onto a retired category, and moving one there", async () => {
    const call = await signedIn(STAFF.email);
    const pendants = await categoryMade(call, "Pendants");
    expect((await call("PATCH", `/catalog/products/${OLD_BADGE_ID}`, { category_id: pendants.id })).status).toBe(200);
    expect((await call("PATCH", `/catalog/categories/${pendants.id}`, { active: false })).status).toBe(200);
    const restored = await refusedWith(await call("PATCH", `/catalog/products/${OLD_BADGE_ID}`, { active: true }));
    expect(restored).toMatchObject({ code: "category_retired", path: "category_id" });
    const moved = await refusedWith(await call("PATCH", `/catalog/products/${CAST_RING_ID}`, { category_id: pendants.id }));
    expect(moved).toMatchObject({ code: "category_retired", path: "category_id" });
    const back = await call("PATCH", `/catalog/products/${OLD_BADGE_ID}`, { category_id: CAST_CATEGORY_ID, active: true });
    expect(back.status).toBe(200);
  });

  it("checks a rename in the scope the product ends up in", async () => {
    const call = await signedIn(STAFF.email);
    const renamed = await refusedWith(await call("PATCH", `/catalog/products/${NAMEPLATE_ID}`, { name: "cast RING" }));
    expect(renamed).toMatchObject({ code: "name_taken", product: { id: CAST_RING_ID } });
    // Luna's own scope has no Nameplate; its own design file stops it going back to the shared catalog.
    expect(((await (await call("PATCH", `/catalog/products/${LUNA_LOGO_ID}`, { name: "Nameplate" })).json()) as Product).name).toBe("Nameplate");
    const away = await call("PATCH", `/catalog/products/${LUNA_LOGO_ID}`, { customer_id: null });
    expect(away.status).toBe(409);
    expect((await refusedWith(away)).code).toBe("file_other_customer");
    // Cast ring, being shared, can go to Luna, where Luna has no Cast ring.
    expect(((await (await call("PATCH", `/catalog/products/${CAST_RING_ID}`, { customer_id: LUNA_ID, published: false })).json()) as Product).customer_id).toBe(LUNA_ID);
  });

  it("refuses an assembly's sizing and customer, and changes the other fields", async () => {
    const call = await signedIn(STAFF.email);
    expect((await call("PATCH", `/catalog/products/${GIFT_SET_ID}`, { sizing: { mode: "range", min: "0.5", max: "2" } })).status).toBe(400);
    expect((await call("PATCH", `/catalog/products/${GIFT_SET_ID}`, { customer_id: LUNA_ID })).status).toBe(400);
    const changed = (await (await call("PATCH", `/catalog/products/${DRAFT_PRODUCT_ID}`, { published: true, sizing: { mode: "range", min: "0.5", max: "2" }, material_id: null, key: "ignored" })).json()) as Product;
    expect(changed).toMatchObject({ published: true, sizing: { mode: "range", min: "0.5", max: "2" }, key: "desk_tidy" });
    expect((await call("PATCH", `/catalog/products/${MISSING_ID}`, { published: true })).status).toBe(404);
    expect((await call("PATCH", `/catalog/products/${DRAFT_PRODUCT_ID}`, { category_id: MISSING_ID })).status).toBe(404);
  });

  it("is writable only with catalog.write", async () => {
    const call = await signedIn(PRICING_READER.email);
    expect((await call("POST", "/catalog/products", { name: "Pendant", category_id: CAST_CATEGORY_ID, kind: "custom" })).status).toBe(403);
    expect((await call("PATCH", `/catalog/products/${CAST_RING_ID}`, { published: false })).status).toBe(403);
    expect((await call("PUT", `/catalog/products/${CAST_RING_ID}/options`, { groups: [] })).status).toBe(403);
  });
});

describe("fake erp-api products: options", () => {
  const finish = (extra: Record<string, unknown> = {}) => ({ group_id: FINISH_GROUP_ID, required: false, value_ids: [RAW_ID, POLISHED_ID], ...extra });

  it("refuses a default that isn't among value_ids with a 400 at groups.0.default_value_id", async () => {
    const call = await signedIn(STAFF.email);
    const refused = await call("PUT", `/catalog/products/${DRAFT_PRODUCT_ID}/options`, { groups: [finish({ default_value_id: SILVER_ID, value_ids: [RAW_ID] })] });
    expect(refused.status).toBe(400);
    expect((await refusedWith(refused)).errors).toEqual([{ path: "groups.0.default_value_id", message: "must be one of value_ids" }]);
    expect((await productOf(call, DRAFT_PRODUCT_ID)).options.map((one) => one.group_id)).toEqual([PRINT_MATERIAL_GROUP_ID]);
  });

  it("refuses the retired Satin with 409 option_value_retired at the value, and a retired group at the group", async () => {
    const call = await signedIn(STAFF.email);
    const satin = await refusedWith(await call("PUT", `/catalog/products/${DRAFT_PRODUCT_ID}/options`, { groups: [finish({ value_ids: [SATIN_ID] })] }));
    expect(satin).toMatchObject({ code: "option_value_retired", path: "groups.0.value_ids.0" });
    const second = await refusedWith(await call("PUT", `/catalog/products/${DRAFT_PRODUCT_ID}/options`, { groups: [{ group_id: PRINT_MATERIAL_GROUP_ID, required: true, value_ids: [RESIN_ID] }, finish({ value_ids: [RAW_ID, SATIN_ID] })] }));
    expect(second).toMatchObject({ code: "option_value_retired", path: "groups.1.value_ids.1" });

    const group = (await (await call("POST", "/catalog/option-groups", { name: "Engraving" })).json()) as OptionGroup;
    const value = (await (await call("POST", `/catalog/option-groups/${group.id}/values`, { name: "Block" })).json()) as OptionValue;
    expect((await call("PATCH", `/catalog/option-groups/${group.id}`, { active: false })).status).toBe(200);
    const retired = await refusedWith(await call("PUT", `/catalog/products/${DRAFT_PRODUCT_ID}/options`, { groups: [{ group_id: group.id, required: false, value_ids: [value.id] }] }));
    expect(retired).toMatchObject({ code: "option_group_retired", path: "groups.0.group_id" });
  });

  it("replaces the options, and the group then lists the product as offering it", async () => {
    const call = await signedIn(STAFF.email);
    const done = await call("PUT", `/catalog/products/${DRAFT_PRODUCT_ID}/options`, { groups: [finish({ default_value_id: RAW_ID })] });
    expect(done.status).toBe(200);
    expect(((await done.json()) as Product).options).toEqual([{ group_id: FINISH_GROUP_ID, required: false, default_value_id: RAW_ID, value_ids: [RAW_ID, POLISHED_ID] }]);
    const group = (await groupsOf(call)).find((one) => one.id === FINISH_GROUP_ID);
    expect(group?.used_by.products.map((one) => one.name)).toEqual(["Cast ring", "Desk tidy"]);
    // The material group is no longer offered by Desk tidy.
    const material = (await groupsOf(call)).find((one) => one.id === PRINT_MATERIAL_GROUP_ID);
    expect(material?.used_by.products.map((one) => one.name)).toEqual(["Luna logo stand", "Nameplate"]);
    expect(((await (await call("PUT", `/catalog/products/${DRAFT_PRODUCT_ID}/options`, { groups: [] })).json()) as Product).options).toEqual([]);
  });

  it("refuses a value of another group with a 400, an unknown group or value with a 404, and a repeated group or value with a 400", async () => {
    const call = await signedIn(STAFF.email);
    const put = (groups: unknown) => call("PUT", `/catalog/products/${DRAFT_PRODUCT_ID}/options`, { groups });
    expect((await put([finish({ value_ids: [SILVER_ID] })])).status).toBe(400);
    expect((await put([finish({ group_id: MISSING_ID })])).status).toBe(404);
    expect((await put([finish({ value_ids: [MISSING_ID] })])).status).toBe(404);
    expect((await put([finish(), finish()])).status).toBe(400);
    expect((await put([finish({ value_ids: [RAW_ID, RAW_ID] })])).status).toBe(400);
    expect((await put([finish({ value_ids: [] })])).status).toBe(400);
    expect((await call("PUT", `/catalog/products/${MISSING_ID}/options`, { groups: [] })).status).toBe(404);
  });
});

describe("fake erp-api products: parts", () => {
  const put = (call: Call, id: string, parts: unknown) => call("PUT", `/catalog/products/${id}/parts`, { parts });

  it("refuses parts on a product that isn't an assembly with a 400", async () => {
    const call = await signedIn(STAFF.email);
    const refused = await put(call, NAMEPLATE_ID, [{ product_id: DRAFT_PRODUCT_ID, quantity: 1 }]);
    expect(refused.status).toBe(400);
    expect((await refusedWith(refused)).detail).toBe("Only an assembly has parts");
  });

  it("refuses a part that is an assembly, a customer's own or custom with a 400 at parts.N.product_id", async () => {
    const call = await signedIn(STAFF.email);
    const assembly = await put(call, GIFT_SET_ID, [{ product_id: GIFT_SET_ID, quantity: 1 }]);
    expect(assembly.status).toBe(400);
    expect((await refusedWith(assembly)).errors).toEqual([{ path: "parts.0.product_id", message: "must be a ready-made product" }]);
    const custom = await refusedWith(await put(call, GIFT_SET_ID, [{ product_id: NAMEPLATE_ID, quantity: 1 }, { product_id: CAST_RING_ID, quantity: 1 }]));
    expect(custom.errors?.[0]?.path).toBe("parts.1.product_id");
    const own = await put(call, GIFT_SET_ID, [{ product_id: LUNA_LOGO_ID, quantity: 1 }]);
    expect(own.status).toBe(400);
    expect((await refusedWith(own)).errors).toEqual([{ path: "parts.0.product_id", message: "must be a shared product, not a customer's own" }]);
    const unknown = await put(call, GIFT_SET_ID, [{ product_id: MISSING_ID, quantity: 1 }]);
    expect(unknown.status).toBe(404);
    expect((await refusedWith(unknown)).errors).toEqual([{ path: "parts.0.product_id", message: "not found" }]);
  });

  it("refuses a size the part's sizing doesn't offer with a 400 at parts.N.size", async () => {
    const call = await signedIn(STAFF.email);
    const refusal = async (parts: unknown) => {
      const refused = await put(call, GIFT_SET_ID, parts);
      expect(refused.status).toBe(400);
      return (await refusedWith(refused)).errors;
    };
    // Nameplate has named sizes Small, Medium and Large; Desk tidy has none.
    expect(await refusal([{ product_id: NAMEPLATE_ID, quantity: 1, size: { named: "XL" } }])).toEqual([{ path: "parts.0.size", message: "Choose one of the sizes Small, Medium, Large" }]);
    expect(await refusal([{ product_id: NAMEPLATE_ID, quantity: 1, size: { scale: "1.5" } }])).toEqual([{ path: "parts.0.size", message: "Choose one of the sizes Small, Medium, Large" }]);
    expect(await refusal([{ product_id: DRAFT_PRODUCT_ID, quantity: 1, size: { scale: "1" } }])).toEqual([{ path: "parts.0.size", message: "This product comes in one size" }]);
    expect(await refusal([{ product_id: NAMEPLATE_ID, quantity: 101 }])).toEqual([{ path: "parts.0.quantity", message: "must be a whole number from 1 to 100" }]);
  });

  it("refuses a retired part with 409 product_retired, and sets the parts otherwise", async () => {
    const call = await signedIn(STAFF.email);
    const retired = await put(call, GIFT_SET_ID, [{ product_id: OLD_BADGE_ID, quantity: 1 }]);
    expect(retired.status).toBe(409);
    expect(await refusedWith(retired)).toMatchObject({ code: "product_retired", path: "parts.0.product_id" });

    const done = await put(call, GIFT_SET_ID, [
      { product_id: DRAFT_PRODUCT_ID, quantity: 3 },
      { product_id: NAMEPLATE_ID, quantity: 1, size: { named: "M" } },
    ]);
    expect(done.status).toBe(200);
    expect(((await done.json()) as Product).parts).toEqual([
      { product: { id: DRAFT_PRODUCT_ID, name: "Desk tidy" }, quantity: 3, size: null },
      { product: { id: NAMEPLATE_ID, name: "Nameplate" }, quantity: 1, size: { named: "M", name: "Medium" } },
    ]);
    // Desk tidy is now a part, so retiring it is refused naming Gift set.
    const blocked = await refusedWith(await call("PATCH", `/catalog/products/${DRAFT_PRODUCT_ID}`, { active: false }));
    expect(blocked.used_by).toEqual({ assemblies: [{ id: GIFT_SET_ID, name: "Gift set", active: true }] });
  });
});

describe("fake erp-api products: the design file", () => {
  const pin = (call: Call, id: string, versionId: string) => call("PUT", `/catalog/products/${id}/design-file`, { file_version_id: versionId });

  it("refuses a version that is still being measured with 409 file_not_measured and its file_status, and pins it once measured", async () => {
    const call = await signedIn(STAFF.email);
    const { fileId, versionId } = storedFile(1);
    const measuring = await pin(call, NAMEPLATE_ID, versionId);
    expect(measuring.status).toBe(409);
    const body = await refusedWith(measuring);
    expect(body).toMatchObject({ status: 409, code: "file_not_measured", file_status: "measuring" });
    expect((await productOf(call, NAMEPLATE_ID)).design_file?.version_id).not.toBe(versionId);

    // The files store moves it on; the catalog reads it as it is then.
    fakeState().getFile(fileId);
    const pinned = await pin(call, NAMEPLATE_ID, versionId);
    expect(pinned.status).toBe(200);
    expect(((await pinned.json()) as Product).design_file).toEqual({ file_id: fileId, version_id: versionId });
    expect((await productOf(call, NAMEPLATE_ID)).design_file).toEqual({ file_id: fileId, version_id: versionId });
  });

  it("refuses a version only uploaded (file_not_measured), a document (file_not_design) and a product that isn't ready-made (product_not_ready_made), each a 409 with its code", async () => {
    const call = await signedIn(STAFF.email);
    const uploaded = await pin(call, NAMEPLATE_ID, storedFile(0).versionId);
    expect(uploaded.status).toBe(409);
    expect(await refusedWith(uploaded)).toMatchObject({ code: "file_not_measured", file_status: "uploaded" });
    const document = await pin(call, NAMEPLATE_ID, storedFile(2, "document").versionId);
    expect(document.status).toBe(409);
    const notDesign = await refusedWith(document);
    expect(notDesign.code).toBe("file_not_design");
    expect(notDesign).not.toHaveProperty("file_status");
    const custom = await pin(call, CAST_RING_ID, storedFile(2).versionId);
    expect(custom.status).toBe(409);
    expect((await refusedWith(custom)).code).toBe("product_not_ready_made");
  });

  it("refuses a version lacking a measure the category requires, and an unknown version with a 404", async () => {
    const call = await signedIn(STAFF.email);
    const needy = await categoryMade(call, "Booklets", { required_measures: ["page_count"] });
    const made = (await (await call("POST", "/catalog/products", { name: "Booklet", category_id: needy.id, kind: "ready_made" })).json()) as Product;
    const lacking = await pin(call, made.id, storedFile(2).versionId);
    expect(lacking.status).toBe(409);
    expect(await refusedWith(lacking)).toMatchObject({ code: "file_measure_missing", measures: ["page_count"], category: { id: needy.id, name: "Booklets" } });
    expect((await pin(call, made.id, MISSING_ID)).status).toBe(404);
    expect((await pin(call, MISSING_ID, storedFile(2).versionId)).status).toBe(404);
    expect((await call("PUT", `/catalog/products/${made.id}/design-file`, { file_version_id: "nope" })).status).toBe(400);
  });

  it("keeps a customer's file to that customer's own product", async () => {
    const call = await signedIn(STAFF.email);
    const miras = storedFile(2, "design", MIRA_ID).versionId;
    const shared = await pin(call, NAMEPLATE_ID, miras);
    expect(shared.status).toBe(409);
    expect((await refusedWith(shared)).code).toBe("file_other_customer");
    const otherCustomer = await pin(call, LUNA_LOGO_ID, miras);
    expect(otherCustomer.status).toBe(409);
    expect((await refusedWith(otherCustomer)).code).toBe("file_other_customer");
    const lunas = storedFile(2, "design", LUNA_ID);
    expect((await pin(call, LUNA_LOGO_ID, lunas.versionId)).status).toBe(200);
  });
});

describe("fake erp-api a product's workflow", () => {
  const workflowOf = async (call: Call, id: string) => (await (await call("GET", `/workflow/products/${id}/workflow`)).json()) as ProductWorkflow;
  const put = (call: Call, id: string, workflowId: string) => call("PUT", `/workflow/products/${id}/workflow`, { workflow_id: workflowId });
  const ownProducts = async (call: Call, categoryId: string) => (await categoriesOf(call)).find((one) => one.id === categoryId)?.used_by.own_workflow_products.map((one) => one.name);

  it("answers the category's workflow with own false, and Luna logo stand's own", async () => {
    const call = await signedIn(STAFF.email);
    expect(await workflowOf(call, CAST_RING_ID)).toEqual({ product_id: CAST_RING_ID, workflow: { id: UNSAVED_WORKFLOW_ID, key: "cast_metal_parts", name: "Cast metal parts" }, own: false });
    expect(await workflowOf(call, LUNA_LOGO_ID)).toMatchObject({ workflow: { id: WORKFLOW.id, name: "Standard production" }, own: true });
    // Assemblies has no workflow, and so Gift set none.
    expect(await workflowOf(call, GIFT_SET_ID)).toEqual({ product_id: GIFT_SET_ID, workflow: null, own: false });
    expect((await call("GET", `/workflow/products/${MISSING_ID}/workflow`)).status).toBe(404);
    expect((await call("GET", "/workflow/products/nope/workflow")).status).toBe(400);
  });

  it("gives a product its own workflow with PUT and takes it away with DELETE, and the product and its category show both", async () => {
    const call = await signedIn(STAFF.email);
    const set = await put(call, CAST_RING_ID, WORKFLOW.id);
    expect(set.status).toBe(200);
    expect(await set.json()).toEqual({ product_id: CAST_RING_ID, workflow: { id: WORKFLOW.id, key: "standard", name: "Standard production" }, own: true });
    expect((await productOf(call, CAST_RING_ID)).own_workflow).toBe(true);
    expect(await ownProducts(call, CAST_CATEGORY_ID)).toEqual(["Cast ring"]);
    expect(await workflowOf(call, CAST_RING_ID)).toMatchObject({ workflow: { id: WORKFLOW.id }, own: true });

    const cleared = await call("DELETE", `/workflow/products/${CAST_RING_ID}/workflow`);
    expect(cleared.status).toBe(204);
    expect((await productOf(call, CAST_RING_ID)).own_workflow).toBe(false);
    expect(await ownProducts(call, CAST_CATEGORY_ID)).toEqual([]);
    expect(await workflowOf(call, CAST_RING_ID)).toMatchObject({ workflow: { id: UNSAVED_WORKFLOW_ID }, own: false });
  });

  it("follows the category's workflow until the product has its own", async () => {
    const call = await signedIn(STAFF.email);
    expect((await call("PUT", `/workflow/categories/${CAST_CATEGORY_ID}/workflow`, { workflow_id: WORKFLOW.id })).status).toBe(200);
    expect(await workflowOf(call, CAST_RING_ID)).toMatchObject({ workflow: { id: WORKFLOW.id }, own: false });
    expect((await put(call, CAST_RING_ID, UNSAVED_WORKFLOW_ID)).status).toBe(200);
    expect(await workflowOf(call, CAST_RING_ID)).toMatchObject({ workflow: { id: UNSAVED_WORKFLOW_ID }, own: true });
  });

  it("refuses a workflow with other priced steps without pricing.write, in both directions, naming the steps", async () => {
    const editor = await signedIn(WORKFLOW_EDITOR.email);
    const refused = await put(editor, CAST_RING_ID, WORKFLOW.id);
    expect(refused.status).toBe(403);
    const body = await refusedWith(refused);
    expect(body).toMatchObject({ code: "pricing_permission_required", steps: ["finish", "print"] });
    expect((await productOf(editor, CAST_RING_ID)).own_workflow).toBe(false);

    const staff = await signedIn(STAFF.email);
    expect((await put(staff, CAST_RING_ID, WORKFLOW.id)).status).toBe(200);
    const back = await editor("DELETE", `/workflow/products/${CAST_RING_ID}/workflow`);
    expect(back.status).toBe(403);
    expect((await refusedWith(back)).steps).toEqual(["finish", "print"]);
    expect((await productOf(staff, CAST_RING_ID)).own_workflow).toBe(true);
    // Going to the category's own workflow by PUT differs just the same.
    expect((await put(editor, CAST_RING_ID, UNSAVED_WORKFLOW_ID)).status).toBe(403);
  });

  it("answers 404 for an unknown product or workflow, 400 for a bad id, and 403 without workflow.write", async () => {
    const call = await signedIn(STAFF.email);
    expect((await put(call, MISSING_ID, WORKFLOW.id)).status).toBe(404);
    expect((await put(call, CAST_RING_ID, MISSING_ID)).status).toBe(404);
    expect((await call("PUT", `/workflow/products/${CAST_RING_ID}/workflow`, { workflow_id: "nope" })).status).toBe(400);
    expect((await call("DELETE", `/workflow/products/${MISSING_ID}/workflow`)).status).toBe(404);
    expect((await call("DELETE", "/workflow/products/nope/workflow")).status).toBe(400);
    const reader = await signedIn(PRICING_READER.email);
    expect((await put(reader, CAST_RING_ID, WORKFLOW.id)).status).toBe(403);
    expect((await reader("DELETE", `/workflow/products/${CAST_RING_ID}/workflow`)).status).toBe(403);
  });
});

describe("fake erp-api products: the configuration check", () => {
  const check = (call: Call, id: string, body: unknown) => call("POST", `/catalog/products/${id}/check`, body);
  const resultOf = async (response: Response) => {
    expect(response.status).toBe(200);
    return (await response.json()) as CheckResult;
  };
  const reasonsOf = async (response: Response) => {
    const result = await resultOf(response);
    if (result.accepted) throw new Error("The check should have refused");
    return result.reasons;
  };
  const acceptedOf = async (response: Response) => {
    const result = await resultOf(response);
    if (!result.accepted) throw new Error(`The check refused: ${result.reasons.map((reason) => reason.code).join(", ")}`);
    return result;
  };

  it("refuses Cast ring in Gold 18k left Raw with rule_requires and the rule's id, in erp-api's words", async () => {
    const call = await signedIn(STAFF.email);
    const reasons = await reasonsOf(await check(call, CAST_RING_ID, { options: { metal: "gold_18k", finish: "raw" }, file_version_id: storedFile(2).versionId }));
    expect(reasons).toEqual([{ code: "rule_requires", message: "gold_18k requires polished", rule_id: GOLD_NEEDS_POLISHED_RULE_ID }]);
  });

  it("applies a rule to a default value too: Gold 18k with the Finish left to its default passes", async () => {
    const call = await signedIn(STAFF.email);
    const result = await acceptedOf(await check(call, CAST_RING_ID, { options: { metal: "gold_18k" }, file_version_id: storedFile(2).versionId }));
    expect(result.options).toEqual({ metal: "gold_18k", finish: "polished" });
  });

  it("refuses a scale outside the range, bounds included", async () => {
    const call = await signedIn(STAFF.email);
    const file_version_id = storedFile(2).versionId;
    expect(await reasonsOf(await check(call, CAST_RING_ID, { size: { scale: "4" }, file_version_id }))).toEqual([
      { code: "size_out_of_range", message: "The scale must be from 0.5 to 3" },
    ]);
    expect((await acceptedOf(await check(call, CAST_RING_ID, { size: { scale: "3" }, file_version_id }))).scale).toBe("3");
    expect((await acceptedOf(await check(call, CAST_RING_ID, { size: { scale: "0.5" }, file_version_id }))).scale).toBe("0.5");
    expect((await reasonsOf(await check(call, CAST_RING_ID, { size: { scale: "0.4999" }, file_version_id }))).map((reason) => reason.code)).toEqual(["size_out_of_range"]);
  });

  it("refuses a custom product with no file, with file_required", async () => {
    const call = await signedIn(STAFF.email);
    expect(await reasonsOf(await check(call, CAST_RING_ID, {}))).toEqual([{ code: "file_required", message: "A measured design file is required" }]);
  });

  it("refuses a file that is not measured yet, with file_not_measured", async () => {
    const call = await signedIn(STAFF.email);
    const reasons = await reasonsOf(await check(call, CAST_RING_ID, { file_version_id: storedFile(1).versionId }));
    expect(reasons).toEqual([{ code: "file_not_measured", message: "The design file is measuring, not measured yet", file_status: "measuring" }]);
  });

  it("names the group left empty on required_missing, and the measures a design lacks on measure_missing", async () => {
    const call = await signedIn(STAFF.email);
    // A product whose required group has no default: leaving it out is refused, naming the group.
    const options = await call("PUT", `/catalog/products/${DRAFT_PRODUCT_ID}/options`, { groups: [{ group_id: FINISH_GROUP_ID, required: true, value_ids: [RAW_ID, POLISHED_ID] }] });
    expect(options.status).toBe(200);
    const empty = await reasonsOf(await check(call, DRAFT_PRODUCT_ID, {}));
    expect(empty).toContainEqual(expect.objectContaining({ code: "required_missing", group_id: FINISH_GROUP_ID }));

    // A category asking for a measure the design lacks, once the product sits in it.
    const needy = await categoryMade(call, "Booklets", { required_measures: ["page_count"] });
    expect((await call("PATCH", `/catalog/products/${CAST_RING_ID}`, { category_id: needy.id })).status).toBe(200);
    const lacking = await reasonsOf(await check(call, CAST_RING_ID, { file_version_id: storedFile(2).versionId }));
    expect(lacking).toEqual([expect.objectContaining({ code: "measure_missing", measures: ["page_count"] })]);
  });

  it("reports every reason together: Gold 18k left Raw, with no file, and an unknown group and value", async () => {
    const call = await signedIn(STAFF.email);
    const reasons = await reasonsOf(await check(call, CAST_RING_ID, { options: { metal: "gold_18k", finish: "raw" } }));
    expect(reasons.map((reason) => reason.code)).toEqual(["rule_requires", "file_required"]);

    const wrong = await reasonsOf(await check(call, CAST_RING_ID, { options: { nope: "x", metal: "platinum", finish: "satin" } }));
    expect(wrong).toEqual([
      { code: "unknown_group", message: "This product offers no option group nope" },
      { code: "unknown_value", message: "Option group metal has no value platinum" },
      { code: "value_not_offered", message: "This product does not offer satin for finish" },
      { code: "file_required", message: "A measured design file is required" },
      { code: "no_material", message: "The configuration selects no material" },
    ]);
  });

  it("refuses a size on a product that has none, and a named size on a ranged one", async () => {
    const call = await signedIn(STAFF.email);
    const file_version_id = storedFile(2).versionId;
    expect(await reasonsOf(await check(call, LUNA_LOGO_ID, { size: { scale: "1" } }))).toEqual([{ code: "not_sizeable", message: "This product comes in one size" }]);
    expect((await reasonsOf(await check(call, CAST_RING_ID, { size: { named: "M" }, file_version_id }))).map((reason) => reason.code)).toEqual(["unknown_size"]);
    expect(await reasonsOf(await check(call, NAMEPLATE_ID, { size: { named: "XL" } }))).toEqual([{ code: "unknown_size", message: "Choose one of the sizes Small, Medium, Large" }]);
  });

  it("accepts Nameplate in size M with its measures and the material's price", async () => {
    const call = await signedIn(STAFF.email);
    const result = await acceptedOf(await check(call, NAMEPLATE_ID, { options: { print_material: "resin_standard" }, size: { named: "M" } }));
    expect(result.options).toEqual({ print_material: "resin_standard" });
    expect(result.scale).toBe("1");
    expect(result.measures).toEqual([
      { type: "volume", value: "1240.000000", unit: "mm3" },
      { type: "surface_area", value: "1860.000000", unit: "mm2" },
      { type: "bounding_box_x", value: "22.000000", unit: "mm" },
      { type: "bounding_box_y", value: "18.000000", unit: "mm" },
      { type: "bounding_box_z", value: "4.000000", unit: "mm" },
    ]);
    expect(result.material).toEqual({
      id: materialId(4),
      key: "resin_standard",
      name: "Standard resin",
      price: { unit_price: "0.05", currency: "EUR", per_unit: "g", source: "manual", as_of: null, stale: false },
    });
  });

  it("scales the measures: a side once, an area twice and a volume three times, rounded to 6 places", async () => {
    const call = await signedIn(STAFF.email);
    const small = await acceptedOf(await check(call, NAMEPLATE_ID, { size: { named: "S" } }));
    expect(small.scale).toBe("0.8");
    expect(small.measures.map((measure) => measure.value)).toEqual(["634.880000", "1190.400000", "17.600000", "14.400000", "3.200000"]);
    const large = await acceptedOf(await check(call, NAMEPLATE_ID, { size: { named: "L" } }));
    expect(large.scale).toBe("1.25");
    expect(large.measures.map((measure) => measure.value)).toEqual(["2421.875000", "2906.250000", "27.500000", "22.500000", "5.000000"]);
    // Scale 1.0001 on 1240 mm3: 1240 × 1.00030003 = 1240.372037, rounded half up.
    const ring = await acceptedOf(await check(call, CAST_RING_ID, { size: { scale: "1.0001" }, file_version_id: storedFile(2).versionId }));
    expect(ring.scale).toBe("1.0001");
    expect(ring.measures[0]?.value).toBe("1240.372037");
  });

  it("fills the defaults in the product's group order, and prices the material the metal selects", async () => {
    const call = await signedIn(STAFF.email);
    const result = await acceptedOf(await check(call, CAST_RING_ID, { options: { finish: "raw" }, file_version_id: storedFile(2).versionId }));
    expect(Object.entries(result.options)).toEqual([
      ["metal", "silver_925"],
      ["finish", "raw"],
    ]);
    expect(result.material).toMatchObject({ id: materialId(1), key: "silver_925", price: { unit_price: "0.95", source: "override" } });
  });

  it("prices a product's own material, and refuses a configuration that selects none", async () => {
    const call = await signedIn(STAFF.email);
    // Gift set carries Brass of its own, so it is priced in Brass.
    expect((await acceptedOf(await check(call, GIFT_SET_ID, {}))).material).toMatchObject({ key: "brass" });
    // Nothing selects a material on a product that has none and offers no choice.
    expect(await reasonsOf(await check(call, OLD_BADGE_ID, {}))).toEqual([{ code: "no_material", message: "The configuration selects no material" }]);
  });

  it("answers a ready-made product or an assembly sent a file version with a 400, an unknown or non-design version with 404 and 400", async () => {
    const call = await signedIn(STAFF.email);
    const file_version_id = storedFile(2).versionId;
    const ready = await check(call, NAMEPLATE_ID, { file_version_id });
    expect(ready.status).toBe(400);
    expect((await refusedWith(ready)).detail).toBe("A ready-made product is checked with its own design file; omit file_version_id");
    const assembly = await check(call, GIFT_SET_ID, { file_version_id });
    expect(assembly.status).toBe(400);
    expect((await refusedWith(assembly)).detail).toBe("An assembly has no design file of its own; omit file_version_id");
    expect((await check(call, CAST_RING_ID, { file_version_id: MISSING_ID })).status).toBe(404);
    const document = await check(call, CAST_RING_ID, { file_version_id: storedFile(2, "document").versionId });
    expect(document.status).toBe(400);
    expect((await refusedWith(document)).detail).toBe("file_version_id must be a version of a design file");
  });

  it("keeps a customer's model out of reach with a 404, as the price preview does, while the person's own upload is checked", async () => {
    const call = await signedIn(STAFF.email);
    const lunas = storedFile(2, "design", LUNA_ID).versionId;
    expect((await check(call, CAST_RING_ID, { options: { metal: "silver_925" }, file_version_id: lunas })).status).toBe(404);
    expect((await check(call, CAST_RING_ID, { options: { metal: "silver_925" }, file_version_id: storedFile(2).versionId })).status).toBe(200);
  });

  it("answers 404 for an unknown product, 400 for a bad id or a malformed body, and 403 without catalog.read", async () => {
    const call = await signedIn(STAFF.email);
    expect((await check(call, MISSING_ID, {})).status).toBe(404);
    expect((await check(call, "nope", {})).status).toBe(400);
    expect((await check(call, CAST_RING_ID, { size: { scale: "abc" } })).status).toBe(400);
    expect((await check(call, CAST_RING_ID, { size: { scale: "1", named: "M" } })).status).toBe(400);
    expect((await check(call, CAST_RING_ID, { options: { metal: 1 } })).status).toBe(400);
    expect((await check(call, CAST_RING_ID, { file_version_id: "nope" })).status).toBe(400);
    const nothing = await signedIn(NO_ACCESS.email);
    expect((await check(nothing, CAST_RING_ID, {})).status).toBe(403);
  });

  it("stores nothing: the same check answers the same again", async () => {
    const call = await signedIn(STAFF.email);
    const first = await (await check(call, NAMEPLATE_ID, { size: { named: "S" } })).json();
    expect(await (await check(call, NAMEPLATE_ID, { size: { named: "S" } })).json()).toEqual(first);
  });
});
