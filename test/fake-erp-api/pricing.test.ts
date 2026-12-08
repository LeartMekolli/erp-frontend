import { describe, expect, it } from "vitest";

import { materialId } from "./catalog";
import { FAKE_API_URL, FAKE_PASSWORD, PRICING_EDITOR, PRICING_READER, STAFF, WORKFLOW_EDITOR, WORKSPACE } from "./seed";

const SILVER = materialId(1);
const GOLD = materialId(2);
const PLA = materialId(6);
const MISSING_ID = "f9f9f9f9-0000-4000-8000-000000000001";

/** Signs in as `email` and gives a way to call the fake with that person's token. */
async function signedIn(email: string) {
  const login = await fetch(`${FAKE_API_URL}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspace: WORKSPACE, email, password: FAKE_PASSWORD }),
  });
  const { access_token } = (await login.json()) as { access_token: string };
  return (method: string, path: string, body?: unknown) =>
    fetch(`${FAKE_API_URL}${path}`, {
      method,
      headers: { authorization: `Bearer ${access_token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
}

type Call = Awaited<ReturnType<typeof signedIn>>;
type Item = { id: string; key: string; name: string; position: number; summary_group: string | null; priced: boolean; active: boolean; has_default_price: boolean; material_price_count: number };
type Price = { id: string; step_type_id: string; material_id: string | null; failure_percent: string; blocks: Record<string, unknown>[] };
type Refused = { status: number; code?: string; detail?: string; errors?: { path: string; code?: string; message: string }[] };

const items = async (call: Call) => ((await (await call("GET", "/pricing/step-types")).json()) as { data: Item[] }).data;
const stepOf = async (call: Call, key: string) => (await items(call)).find((item) => item.key === key)!;
const pricesOf = async (call: Call, id: string) => ((await (await call("GET", `/pricing/step-types/${id}/prices`)).json()) as { data: Price[] }).data;

const material = (id: string, basis = "weight") => ({ kind: "material", source: { material_id: id }, basis, loss_percent: "5" });

describe("fake erp-api pricing", () => {
  it("lists every active step type in position order with what its prices cover", async () => {
    const call = await signedIn(PRICING_EDITOR.email);
    const data = await items(call);
    expect(data.map((item) => item.key)).toEqual(["print", "finish", "polishing", "final_qc", "packing"]);
    expect(data.map((item) => item.position)).toEqual([...data.map((item) => item.position)].sort((a, b) => a - b));
    const summary = Object.fromEntries(data.map((item) => [item.key, [item.summary_group, item.priced, item.has_default_price, item.material_price_count]]));
    expect(summary).toEqual({
      print: ["making", true, true, 0],
      // A priced step with a price for Silver 925 only: quotes for any other material are refused.
      finish: ["finishing", true, false, 1],
      polishing: ["finishing", true, true, 0],
      final_qc: [null, false, false, 0],
      packing: [null, false, false, 0],
    });
  });

  it("stops a step that has a price from being unpriced, with a message and no code", async () => {
    const call = await signedIn(PRICING_EDITOR.email);
    const finish = await stepOf(call, "finish");
    const refused = await call("PATCH", `/pricing/step-types/${finish.id}`, { summary_group: null });
    expect(refused.status).toBe(409);
    const body = (await refused.json()) as Refused;
    expect(body).toMatchObject({ status: 409, detail: "Finish has a step price, so it stays priced" });
    expect(body).not.toHaveProperty("code");
    expect((await stepOf(call, "finish")).priced).toBe(true);
  });

  it("prices a step, shows it priced on the workflow step types too, and unprices it while it has no price", async () => {
    const call = await signedIn(PRICING_EDITOR.email);
    const qc = await stepOf(call, "final_qc");
    const priced = await call("PATCH", `/pricing/step-types/${qc.id}`, { summary_group: "making" });
    expect(priced.status).toBe(200);
    expect(await priced.json()).toMatchObject({ id: qc.id, summary_group: "making", priced: true });
    expect(await stepOf(call, "final_qc")).toMatchObject({ priced: true, has_default_price: false, material_price_count: 0 });

    const workflowSide = (await (await call("GET", "/workflow/step-types")).json()) as { data: { key: string; priced: boolean }[] };
    expect(workflowSide.data.find((type) => type.key === "final_qc")!.priced).toBe(true);
    expect(workflowSide.data.find((type) => type.key === "packing")!.priced).toBe(false);

    const unpriced = await call("PATCH", `/pricing/step-types/${qc.id}`, { summary_group: null });
    expect(unpriced.status).toBe(200);
    expect(await unpriced.json()).toMatchObject({ summary_group: null, priced: false });
  });

  it("refuses a group erp-api doesn't have and keys it doesn't read", async () => {
    const call = await signedIn(PRICING_EDITOR.email);
    const qc = await stepOf(call, "final_qc");
    const group = await call("PATCH", `/pricing/step-types/${qc.id}`, { summary_group: "shipping" });
    expect(group.status).toBe(400);
    expect(((await group.json()) as Refused).errors?.map((error) => error.path)).toEqual(["summary_group"]);
    expect((await call("PATCH", `/pricing/step-types/${qc.id}`, { colour: "red" })).status).toBe(400);
    expect((await call("PATCH", `/pricing/step-types/${MISSING_ID}`, { summary_group: "making" })).status).toBe(404);
  });

  it("refuses a price on a step nobody prices with step_not_priced", async () => {
    const call = await signedIn(PRICING_EDITOR.email);
    const packing = await stepOf(call, "packing");
    const res = await call("PUT", `/pricing/step-types/${packing.id}/prices`, { failure_percent: "0", blocks: [{ kind: "fixed", amount: "1" }] });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ status: 400, code: "step_not_priced" });
    expect(await pricesOf(call, packing.id)).toEqual([]);
  });

  it("names each refused field of a price with its own code, and keeps both when two are wrong", async () => {
    const call = await signedIn(PRICING_EDITOR.email);
    const print = await stepOf(call, "print");
    const put = async (blocks: unknown[]) => {
      const res = await call("PUT", `/pricing/step-types/${print.id}/prices`, { failure_percent: "0", blocks });
      return { status: res.status, body: (await res.json()) as Refused };
    };

    // PLA has no density, so it can't be charged by weight.
    const density = await put([material(PLA)]);
    expect(density.status).toBe(400);
    expect(density.body).toMatchObject({ code: "step_price_invalid", errors: [{ path: "blocks.0.source.material_id", code: "density_missing" }] });
    expect(density.body.errors).toHaveLength(1);

    const unit = await put([{ kind: "per_measure", measure: "surface_area", unit: "mm", rate: "0.5" }]);
    expect(unit.body).toMatchObject({ code: "step_price_invalid", errors: [{ path: "blocks.0.unit", code: "unit_wrong_dimension", message: "Not a unit of area." }] });

    const both = await put([material(PLA), { kind: "fixed", amount: "1" }, { kind: "per_measure", measure: "surface_area", unit: "mm", rate: "0.5" }]);
    expect(both.status).toBe(400);
    expect(both.body.errors?.map((error) => [error.path, error.code])).toEqual([
      ["blocks.0.source.material_id", "density_missing"],
      ["blocks.2.unit", "unit_wrong_dimension"],
    ]);

    const others = await put([
      { kind: "per_measure", measure: "resolution", unit: "mm", rate: "1" },
      { kind: "labour", base_minutes: "1", per: { measure: "volume", unit: "furlong", minutes: "1" }, hourly_rate: "10" },
      { kind: "material", source: { material_id: MISSING_ID }, basis: "weight", loss_percent: "0" },
      { kind: "material", source: { material_id: SILVER }, basis: "piece", loss_percent: "0" },
    ]);
    expect(others.body.errors?.map((error) => [error.path, error.code])).toEqual([
      ["blocks.0.measure", "measure_not_priced"],
      ["blocks.1.per.unit", "unit_unknown"],
      ["blocks.2.source.material_id", "material_not_found"],
      ["blocks.3.basis", "unit_mismatch"],
    ]);
    // Nothing was saved by any of them.
    expect((await pricesOf(call, print.id)).map((price) => price.id)).toHaveLength(1);
  });

  it("refuses what the schema refuses before it looks at the step", async () => {
    const call = await signedIn(PRICING_EDITOR.email);
    const print = await stepOf(call, "print");
    const put = async (body: unknown, id = print.id) => {
      const res = await call("PUT", `/pricing/step-types/${id}/prices`, body);
      return { status: res.status, paths: ((await res.json()) as Refused).errors?.map((error) => error.path) };
    };
    const fixed = { kind: "fixed", amount: "1" };
    expect(await put({ failure_percent: "0", blocks: [] })).toEqual({ status: 400, paths: ["blocks"] });
    expect(await put({ failure_percent: "0", blocks: Array.from({ length: 11 }, () => fixed) })).toEqual({ status: 400, paths: ["blocks"] });
    expect(await put({ failure_percent: "0", blocks: [{ kind: "setup", amount: "1" }, { kind: "setup", amount: "2" }] })).toEqual({ status: 400, paths: ["blocks"] });
    expect(await put({ failure_percent: "0", blocks: [{ kind: "fixed", amount: "1.1234567" }] })).toEqual({ status: 400, paths: ["blocks.0.amount"] });
    expect(await put({ failure_percent: "0", blocks: [{ kind: "fixed", amount: "1e3" }] })).toEqual({ status: 400, paths: ["blocks.0.amount"] });
    expect(await put({ failure_percent: "101", blocks: [fixed] })).toEqual({ status: 400, paths: ["failure_percent"] });
    expect(await put({ failure_percent: "0", blocks: [{ kind: "fixed", amount: "1", extra: true }] })).toEqual({ status: 400, paths: ["blocks.0"] });
    expect(await put({ failure_percent: "0", blocks: [{ kind: "glue", amount: "1" }] })).toEqual({ status: 400, paths: ["blocks.0.kind"] });
    expect(await put({ failure_percent: "0", blocks: [{ kind: "batch", size: 0, cost_per_batch: "1" }] })).toEqual({ status: 400, paths: ["blocks.0.size"] });
    expect(await put({ failure_percent: "0", material_id: "nope", blocks: [fixed] })).toEqual({ status: 400, paths: ["material_id"] });
    // A step or a material that isn't there is a 404, after the body passed.
    expect((await put({ failure_percent: "0", blocks: [fixed] }, MISSING_ID)).status).toBe(404);
    expect((await put({ failure_percent: "0", material_id: MISSING_ID, blocks: [fixed] })).status).toBe(404);
  });

  it("replaces the default when no material is named, and lists the default first, then materials by key", async () => {
    const call = await signedIn(PRICING_EDITOR.email);
    const print = await stepOf(call, "print");
    const [seeded] = await pricesOf(call, print.id);
    expect(seeded).toMatchObject({ material_id: null, failure_percent: "2" });

    const replaced = await call("PUT", `/pricing/step-types/${print.id}/prices`, { failure_percent: "7.50", blocks: [{ kind: "fixed", amount: "4.00" }] });
    expect(replaced.status).toBe(200);
    expect(await replaced.json()).toMatchObject({ id: seeded!.id, material_id: null, failure_percent: "7.5", blocks: [{ kind: "fixed", amount: "4.00" }] });

    // Silver is saved before Gold; the list still follows the materials' keys (gold_18k, silver_925).
    for (const id of [SILVER, GOLD]) {
      const made = await call("PUT", `/pricing/step-types/${print.id}/prices`, { material_id: id, failure_percent: "1", blocks: [material(id)] });
      expect(made.status).toBe(200);
    }
    const listed = await pricesOf(call, print.id);
    expect(listed.map((price) => price.material_id)).toEqual([null, GOLD, SILVER]);
    expect(await stepOf(call, "print")).toMatchObject({ has_default_price: true, material_price_count: 2 });

    // The same material again replaces its price instead of adding another.
    const again = await call("PUT", `/pricing/step-types/${print.id}/prices`, { material_id: GOLD, failure_percent: "3", blocks: [{ kind: "fixed", amount: "9" }] });
    expect(((await again.json()) as Price).id).toBe(listed[1]!.id);
    expect(await pricesOf(call, print.id)).toHaveLength(3);
  });

  it("keeps a rate with six decimals exactly as typed", async () => {
    const call = await signedIn(PRICING_EDITOR.email);
    const print = await stepOf(call, "print");
    const blocks = [{ kind: "per_measure", measure: "volume", unit: "mm3", rate: "0.000125" }];
    const saved = await call("PUT", `/pricing/step-types/${print.id}/prices`, { failure_percent: "0", blocks });
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as Price).blocks).toEqual(blocks);
    expect((await pricesOf(call, print.id))[0]!.blocks).toEqual(blocks);
  });

  it("deletes a price, and the counts follow; a step with no price left can be unpriced", async () => {
    const call = await signedIn(PRICING_EDITOR.email);
    const finish = await stepOf(call, "finish");
    const [only] = await pricesOf(call, finish.id);
    const removed = await call("DELETE", `/pricing/step-prices/${only!.id}`);
    expect(removed.status).toBe(204);
    expect(await stepOf(call, "finish")).toMatchObject({ priced: true, has_default_price: false, material_price_count: 0 });
    expect((await call("DELETE", `/pricing/step-prices/${only!.id}`)).status).toBe(404);

    const polishing = await stepOf(call, "polishing");
    const [defaultPrice] = await pricesOf(call, polishing.id);
    // Removing a default is allowed; the step stays priced and has none.
    expect((await call("DELETE", `/pricing/step-prices/${defaultPrice!.id}`)).status).toBe(204);
    expect(await stepOf(call, "polishing")).toMatchObject({ priced: true, has_default_price: false });

    const unpriced = await call("PATCH", `/pricing/step-types/${finish.id}`, { summary_group: null });
    expect(unpriced.status).toBe(200);
    expect(await unpriced.json()).toMatchObject({ priced: false });
  });

  it("answers 0, 0 and 4 hours before the profile is set, then what was set", async () => {
    const call = await signedIn(PRICING_EDITOR.email);
    expect(await (await call("GET", "/pricing/profile")).json()).toEqual({ margin_percent: "0", overhead_per_piece: "0", quote_valid_hours: 4 });
    const set = await call("PUT", "/pricing/profile", { margin_percent: "12.50", overhead_per_piece: "0.750000", quote_valid_hours: 48 });
    expect(set.status).toBe(200);
    expect(await set.json()).toEqual({ margin_percent: "12.5", overhead_per_piece: "0.75", quote_valid_hours: 48 });
    expect(await (await call("GET", "/pricing/profile")).json()).toEqual({ margin_percent: "12.5", overhead_per_piece: "0.75", quote_valid_hours: 48 });
  });

  it("refuses a profile outside erp-api's ranges, naming each field", async () => {
    const call = await signedIn(PRICING_EDITOR.email);
    const put = async (body: unknown) => {
      const res = await call("PUT", "/pricing/profile", body);
      return { status: res.status, paths: ((await res.json()) as Refused).errors?.map((error) => error.path) };
    };
    const good = { margin_percent: "10", overhead_per_piece: "1", quote_valid_hours: 24 };
    expect(await put({ ...good, quote_valid_hours: 721 })).toEqual({ status: 400, paths: ["quote_valid_hours"] });
    expect(await put({ ...good, quote_valid_hours: 0 })).toEqual({ status: 400, paths: ["quote_valid_hours"] });
    expect(await put({ ...good, quote_valid_hours: 1.5 })).toEqual({ status: 400, paths: ["quote_valid_hours"] });
    expect(await put({ ...good, margin_percent: "1001" })).toEqual({ status: 400, paths: ["margin_percent"] });
    expect(await put({ ...good, overhead_per_piece: "-1" })).toEqual({ status: 400, paths: ["overhead_per_piece"] });
    expect(await put({ margin_percent: "x", overhead_per_piece: "1.1234567", quote_valid_hours: 24 })).toEqual({ status: 400, paths: ["margin_percent", "overhead_per_piece"] });
    expect((await put({ ...good, quote_valid_hours: 720, margin_percent: "1000" })).status).toBe(200);
    // Nothing a refused save sent was kept.
    expect(await (await call("GET", "/pricing/profile")).json()).toEqual({ margin_percent: "1000", overhead_per_piece: "1", quote_valid_hours: 720 });
  });

  it("lists materials newest first in cursor pages, with PLA lacking a density", async () => {
    const call = await signedIn(PRICING_EDITOR.email);
    const all = (await (await call("GET", "/catalog/materials?limit=200")).json()) as { data: { id: string; key: string; priced_unit: string; density_g_cm3: string | null }[]; next_cursor: string | null };
    expect(all.data.map((one) => one.key)).toEqual(["pla", "nylon_pa12", "resin_standard", "brass", "gold_18k", "silver_925"]);
    expect(all.next_cursor).toBeNull();
    expect(all.data.map((one) => one.id)).toEqual([6, 5, 4, 3, 2, 1].map(materialId));
    expect(all.data.every((one) => one.priced_unit === "g")).toBe(true);
    expect(all.data.filter((one) => one.density_g_cm3 === null).map((one) => one.key)).toEqual(["pla"]);

    const first = (await (await call("GET", "/catalog/materials?limit=4")).json()) as { data: { key: string }[]; next_cursor: string | null };
    expect(first.data).toHaveLength(4);
    expect(first.next_cursor).not.toBeNull();
    const second = (await (await call("GET", `/catalog/materials?limit=4&cursor=${first.next_cursor}`)).json()) as { data: { key: string }[]; next_cursor: string | null };
    expect(second.data.map((one) => one.key)).toEqual(["gold_18k", "silver_925"]);
    expect(second.next_cursor).toBeNull();
    expect((await call("GET", "/catalog/materials?limit=201")).status).toBe(400);
  });

  it("lists the units erp-api seeds and the workspace's own, each with a dimension and a factor", async () => {
    const call = await signedIn(PRICING_EDITOR.email);
    const { data } = (await (await call("GET", "/catalog/units")).json()) as { data: { key: string; dimension: string; factor: string; seeded: boolean }[] };
    expect(data.map((unit) => unit.key)).toEqual(["mm", "cm", "m", "mm2", "cm2", "mm3", "cm3", "ml", "g", "kg", "toz", "piece", "pennyweight"]);
    expect(data.filter((unit) => !unit.seeded).map((unit) => unit.key)).toEqual(["pennyweight"]);
    expect(data.find((unit) => unit.key === "cm2")).toMatchObject({ dimension: "area", factor: "100" });
    expect(data.find((unit) => unit.key === "kg")).toMatchObject({ dimension: "mass", factor: "1000" });
  });

  it("asks each route for its permission", async () => {
    const id = (await stepOf(await signedIn(STAFF.email), "print")).id;
    const reads: [string, string][] = [
      ["GET", "/pricing/step-types"],
      ["GET", `/pricing/step-types/${id}/prices`],
      ["GET", "/pricing/profile"],
    ];
    const writes: [string, string, unknown][] = [
      ["PATCH", `/pricing/step-types/${id}`, { summary_group: "making" }],
      ["PUT", `/pricing/step-types/${id}/prices`, { failure_percent: "0", blocks: [{ kind: "fixed", amount: "1" }] }],
      ["DELETE", `/pricing/step-prices/${MISSING_ID}`, undefined],
      ["PUT", "/pricing/profile", { margin_percent: "0", overhead_per_piece: "0", quote_valid_hours: 4 }],
    ];

    // Someone with no pricing permission reads and writes nothing of pricing; materials and units follow catalog.read, which they hold.
    const outsider = await signedIn(WORKFLOW_EDITOR.email);
    for (const [method, path] of reads) expect([method, path, (await outsider(method, path)).status]).toEqual([method, path, 403]);
    for (const [method, path, body] of writes) expect([method, path, (await outsider(method, path, body)).status]).toEqual([method, path, 403]);

    // Someone who may only read reads, and every change is a 403.
    const reader = await signedIn(PRICING_READER.email);
    for (const [method, path] of reads) expect([method, path, (await reader(method, path)).status]).toEqual([method, path, 200]);
    for (const [method, path, body] of writes) expect([method, path, (await reader(method, path, body)).status]).toEqual([method, path, 403]);
    expect((await reader("GET", "/catalog/materials")).status).toBe(200);
    expect((await reader("GET", "/catalog/units")).status).toBe(200);
    expect((await outsider("GET", "/catalog/materials")).status).toBe(200);

    // Someone who may write can: their changes got through.
    const editor = await signedIn(PRICING_EDITOR.email);
    for (const [method, path, body] of writes) expect((await editor(method, path, body)).status).not.toBe(403);
  });
});
