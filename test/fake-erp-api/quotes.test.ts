import { describe, expect, it } from "vitest";

import type {
  Order,
  PlaceOrderBody,
  PlacedOrder,
  PriceChangedProblem,
  PricePreview,
  QuoteBody,
  QuoteResult,
  QuoteSummary,
  ShippingRate,
} from "../../src/lib/api/schema-types";
import { addMoney } from "../../src/lib/format/money";

import { CAST_RING_ID, DRAFT_PRODUCT_ID, GIFT_SET_ID, NAMEPLATE_ID } from "./catalog";
import { GOLD_NEEDS_POLISHED_RULE_ID, materialId } from "./catalog-items";
import { CATALOG_EDITOR, FAKE_API_URL, FAKE_PASSWORD, LUNA_ID, MIRA_ID, ORDER_TAKER, STAFF, WORKSPACE } from "./seed";
import { fakeState } from "./state";

async function signIn(): Promise<string> {
  const login = await fetch(`${FAKE_API_URL}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspace: WORKSPACE, email: ORDER_TAKER.email, password: FAKE_PASSWORD }),
  });
  return ((await login.json()) as { access_token: string }).access_token;
}

async function post(token: string, path: string, body: unknown): Promise<Response> {
  return fetch(`${FAKE_API_URL}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** A model the customer uploaded, its bytes in storage and, unless `measured` is false, measured. Its version id. */
function customerModel(customerId: string, measured = true): string {
  const state = fakeState();
  const { file, version } = state.startFile(
    { kind: "design", name: "ring.stl", content_type: "model/stl", size: 3, declared_unit: "mm", customer_id: customerId },
    { origin: FAKE_API_URL },
  );
  state.storeObject(file.id, version.id, { contentType: "model/stl", size: 3 });
  state.completeFile(file.id, version.id);
  // Each read moves it one step: uploaded, measuring, measured.
  if (measured) for (let read = 0; read < 2; read += 1) state.getFile(file.id);
  return version.id;
}

/** A saved quote for one Nameplate in Standard resin: 6.00 + 5.00 + 2.00. */
async function nameplateQuote(token: string, customerId = LUNA_ID): Promise<QuoteSummary> {
  const body: QuoteBody = { customer_id: customerId, product_id: NAMEPLATE_ID, options: { print_material: "resin_standard" }, quantity: 1 };
  const res = await post(token, "/pricing/quotes", body);
  expect(res.status).toBe(201);
  const result = (await res.json()) as QuoteResult;
  if (!result.accepted) throw new Error("Nameplate should be priced");
  return result.quote;
}

const placeBody = (quoteId: string, extra: Partial<PlaceOrderBody> = {}): PlaceOrderBody => ({
  customer_id: LUNA_ID,
  lines: [{ quote_id: quoteId }],
  shipping_method: "courier",
  ...extra,
});

describe("fake erp-api quotes, shipping rates and placing", () => {
  it("prices Cast ring for Luna with a measured file", async () => {
    const token = await signIn();
    const res = await post(token, "/pricing/quotes", {
      customer_id: LUNA_ID,
      product_id: CAST_RING_ID,
      options: { metal: "silver_925", finish: "polished" },
      file_version_id: customerModel(LUNA_ID),
      quantity: 2,
    } satisfies QuoteBody);
    expect(res.status).toBe(201);
    const result = (await res.json()) as QuoteResult;
    if (!result.accepted) throw new Error("Cast ring should be priced");
    const { quote } = result;
    expect(quote.lines.map((line) => line.label)).toEqual(["material", "making", "finishing"]);
    expect(quote.lines.reduce((sum, line) => addMoney(sum, line.amount), "0.00")).toBe(quote.unit_price);
    expect(quote.unit_price).toBe("75.00");
    expect(quote.total).toBe("150.00");
    expect(quote.currency).toBe("EUR");
    expect(quote.expired).toBe(false);
  });

  it("refuses Cast ring with no file", async () => {
    const token = await signIn();
    const res = await post(token, "/pricing/quotes", {
      customer_id: LUNA_ID,
      product_id: CAST_RING_ID,
      options: { metal: "silver_925" },
      quantity: 1,
    } satisfies QuoteBody);
    expect(res.status).toBe(200);
    const result = (await res.json()) as QuoteResult;
    expect(result.accepted).toBe(false);
    if (result.accepted) return;
    expect(result.reasons.map((reason) => reason.code)).toEqual(["file_required"]);
  });

  it("refuses a product left without a workflow or without a priced step, in erp-api's words, and only that product", async () => {
    const token = await signIn();
    const nameplate = (): QuoteBody => ({ customer_id: LUNA_ID, product_id: NAMEPLATE_ID, options: { print_material: "resin_standard" }, quantity: 1 });
    const reasons = async () => {
      const res = await post(token, "/pricing/quotes", nameplate());
      expect(res.status).toBe(200);
      const result = (await res.json()) as QuoteResult;
      return result.accepted ? [] : result.reasons;
    };

    fakeState().quotes.refuseWorkflow(NAMEPLATE_ID, "workflow_missing");
    expect(await reasons()).toEqual([{ code: "workflow_missing", message: "Product Nameplate has no workflow" }]);

    fakeState().quotes.refuseWorkflow(NAMEPLATE_ID, "no_steps", "Standard production");
    expect(await reasons()).toEqual([{ code: "no_steps", message: "No priced step of workflow Standard production applies to this configuration" }]);

    // Another product is priced as before.
    const other = await post(token, "/pricing/quotes", { customer_id: LUNA_ID, product_id: GIFT_SET_ID, quantity: 1 } satisfies QuoteBody);
    expect(other.status).toBe(201);
  });

  it("refuses a model that isn't measured yet", async () => {
    const token = await signIn();
    const res = await post(token, "/pricing/quotes", {
      customer_id: LUNA_ID,
      product_id: CAST_RING_ID,
      options: { metal: "silver_925" },
      file_version_id: customerModel(LUNA_ID, false),
      quantity: 1,
    } satisfies QuoteBody);
    expect(res.status).toBe(200);
    const result = (await res.json()) as QuoteResult;
    expect(result.accepted).toBe(false);
    if (result.accepted) return;
    expect(result.reasons.map((reason) => reason.code)).toEqual(["file_not_measured"]);
    expect(result.reasons[0]).toHaveProperty("file_status");
  });

  it("404s another customer's file", async () => {
    const token = await signIn();
    const res = await post(token, "/pricing/quotes", {
      customer_id: LUNA_ID,
      product_id: CAST_RING_ID,
      file_version_id: customerModel(MIRA_ID),
      quantity: 1,
    } satisfies QuoteBody);
    expect(res.status).toBe(404);
  });

  it("places a quote once", async () => {
    const token = await signIn();
    const quote = await nameplateQuote(token);
    expect((await post(token, "/orders", placeBody(quote.id))).status).toBe(201);

    const again = await post(token, "/orders", placeBody(quote.id));
    expect(again.status).toBe(409);
    const problem = (await again.json()) as { code?: string; errors: { path: string }[] };
    expect(problem.code).toBeUndefined();
    expect(problem.errors.map((error) => error.path)).toEqual(["lines.0"]);
  });

  it("answers price_changed after the hold", async () => {
    const token = await signIn();
    const quote = await nameplateQuote(token);
    expect(quote.total).toBe("13.00");
    fakeState().quotes.expireQuotes();

    const res = await post(token, "/orders", placeBody(quote.id));
    expect(res.status).toBe(409);
    const problem = (await res.json()) as PriceChangedProblem;
    expect(problem).toMatchObject({ title: "Conflict", status: 409, code: "price_changed" });
    expect(problem.lines).toHaveLength(1);
    const [line] = problem.lines;
    expect(line).toMatchObject({ position: 0, previous_quote_id: quote.id, reasons: [] });
    expect(line!.quote?.id).not.toBe(quote.id);
    expect(line!.quote?.total).toBe("14.30");
    expect(line!.quote?.expired).toBe(false);

    const placed = await post(token, "/orders", placeBody(line!.quote!.id));
    expect(placed.status).toBe(201);
    expect(((await placed.json()) as PlacedOrder).lines[0]!.total).toBe("14.30");
  });

  it("places a pay_first order awaiting payment", async () => {
    const token = await signIn();
    const quote = await nameplateQuote(token);
    const res = await post(token, "/orders", placeBody(quote.id, { note: "Gift wrap, please" }));
    expect(res.status).toBe(201);
    const order = (await res.json()) as PlacedOrder;
    expect(order).toMatchObject({
      customer: { id: LUNA_ID, name: "Luna Jewels" },
      state: "awaiting_payment",
      delivery_speed: "standard",
      address: { city: "Lyon", country: "FR" },
      shipping: { method: { key: "courier", name: "Courier" }, price: "12.00" },
      lines_total: "13.00",
      total: "25.00",
      note: "Gift wrap, please",
      placed_by: { id: ORDER_TAKER.id, name: ORDER_TAKER.name },
      payment: { terms: "pay_first", state: "awaiting_payment", paid: "0.00" },
    });
    expect(order.lines).toHaveLength(1);
    expect(order.lines[0]).toMatchObject({ position: 0, product: { id: NAMEPLATE_ID, name: "Nameplate" }, quantity: 1, total: "13.00" });
    expect(order.needs).toContain("to_collect");

    const opened = await fetch(`${FAKE_API_URL}/orders/${order.id}`, { headers: { authorization: `Bearer ${token}` } });
    expect(opened.status).toBe(200);
    expect(((await opened.json()) as Order).number).toBe(order.number);
  });

  it("places a pay_later order for Mira in production, to the address given", async () => {
    const token = await signIn();
    const quote = await nameplateQuote(token, MIRA_ID);
    const address = { name: "Mira Studio", line1: "4 Canal Street", city: "Ghent", postal_code: "9000", country: "BE" };
    const noAddress = await post(token, "/orders", placeBody(quote.id, { customer_id: MIRA_ID }));
    expect(noAddress.status).toBe(400);

    const res = await post(token, "/orders", placeBody(quote.id, { customer_id: MIRA_ID, address }));
    expect(res.status).toBe(201);
    const order = (await res.json()) as PlacedOrder;
    expect(order).toMatchObject({ state: "in_production", address, payment: { terms: "pay_later" } });
  });

  it("rates the shipping methods for a customer", async () => {
    const token = await signIn();
    const res = await post(token, "/orders/shipping-rates", { customer_id: LUNA_ID });
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: ShippingRate[] };
    expect(data).toEqual([
      { key: "courier", name: "Courier", price: "12.00", available: true, reason: null },
      { key: "collect", name: "Collect", price: "0.00", available: true, reason: null },
      { key: "express_courier", name: "Express courier", price: null, available: false, reason: "No courier account is set up" },
    ]);
  });
});

/** Signs in as a seeded user and gives their token. */
async function signInAs(email: string): Promise<string> {
  const login = await fetch(`${FAKE_API_URL}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspace: WORKSPACE, email, password: FAKE_PASSWORD }),
  });
  return ((await login.json()) as { access_token: string }).access_token;
}

/** A design the workspace's own staff uploaded, with no customer, measured. Its version id. */
function staffModel(): string {
  const state = fakeState();
  const { file, version } = state.startFile({ kind: "design", name: "ring.stl", content_type: "model/stl", size: 3, declared_unit: "mm" }, { origin: FAKE_API_URL });
  state.storeObject(file.id, version.id, { contentType: "model/stl", size: 3 });
  state.completeFile(file.id, version.id);
  for (let read = 0; read < 2; read += 1) state.getFile(file.id);
  return version.id;
}

const preview = (token: string, body: Record<string, unknown>) => post(token, "/pricing/quotes/preview", body);

async function acceptedPreview(response: Response): Promise<Extract<PricePreview, { accepted: true }>> {
  expect(response.status).toBe(200);
  const result = (await response.json()) as PricePreview;
  if (!result.accepted) throw new Error(`The preview refused: ${result.reasons.map((reason) => reason.code).join(", ")}`);
  return result;
}

async function refusedPreview(response: Response) {
  expect(response.status).toBe(200);
  const result = (await response.json()) as PricePreview;
  if (result.accepted) throw new Error("The preview should have refused");
  return result.reasons;
}

describe("fake erp-api price preview", () => {
  it("prices Cast ring with no customer, and gives staff who read pricing the breakdown, step by step", async () => {
    const token = await signInAs(STAFF.email);
    const result = await acceptedPreview(
      await preview(token, { product_id: CAST_RING_ID, options: { metal: "silver_925", finish: "polished" }, file_version_id: staffModel(), quantity: 2 }),
    );
    expect(result.price.currency).toBe("EUR");
    expect(result.price.lines).toEqual([
      { label: "material", amount: "40.00" },
      { label: "making", amount: "25.00" },
      { label: "finishing", amount: "10.00" },
    ]);
    expect(result.price.unit_price).toBe("75.00");
    expect(result.price.total).toBe("150.00");

    const breakdown = result.breakdown;
    if (!breakdown) throw new Error("Staff who read pricing get the breakdown");
    expect(breakdown.scale).toBe("1");
    expect(breakdown.measures).toHaveLength(5);
    expect(breakdown.steps.map((step) => step.summary_group)).toEqual(["material", "making", "finishing"]);
    // The steps add up to the cost per piece, and that to the unit price and the total.
    expect(breakdown.steps.reduce((sum, step) => addMoney(sum, step.cost), "0.00")).toBe(breakdown.cost_per_piece);
    expect(breakdown.price_before_adjustments).toBe(breakdown.cost_per_piece);
    expect(breakdown.unit_price_exact).toBe(result.price.unit_price);
    expect(breakdown.unit_price).toBe(result.price.unit_price);
    expect(breakdown.total).toBe(result.price.total);
    expect(breakdown.parts).toEqual([]);
  });

  it("gives staff without pricing.read the price and a null breakdown", async () => {
    const token = await signInAs(ORDER_TAKER.email);
    const result = await acceptedPreview(await preview(token, { product_id: NAMEPLATE_ID, options: { print_material: "resin_standard" }, quantity: 1 }));
    expect(result.price).toMatchObject({ unit_price: "13.00", total: "13.00" });
    expect(result.breakdown).toBeNull();
  });

  it("prices a draft product too, with no visibility filter", async () => {
    const token = await signInAs(ORDER_TAKER.email);
    const result = await acceptedPreview(await preview(token, { product_id: DRAFT_PRODUCT_ID, quantity: 1 }));
    expect(result.price.unit_price).toBe("16.00");
  });

  it("saves nothing: it gives no quote, and a quote id can't be made from it", async () => {
    const token = await signInAs(ORDER_TAKER.email);
    const body = { product_id: NAMEPLATE_ID, options: { print_material: "resin_standard" }, quantity: 1 };
    const first = await acceptedPreview(await preview(token, body));
    expect(first).not.toHaveProperty("quote");
    expect(first.price).not.toHaveProperty("id");
    expect(await acceptedPreview(await preview(token, body))).toEqual(first);
    const placed = await post(token, "/orders", placeBody(crypto.randomUUID()));
    expect(placed.status).toBe(404);
  });

  it("answers 403 without quote.create", async () => {
    const token = await signInAs(CATALOG_EDITOR.email);
    expect((await preview(token, { product_id: NAMEPLATE_ID, quantity: 1 })).status).toBe(403);
  });

  it("lists every reason, from the check: Gold 18k left Raw on Cast ring with no file", async () => {
    const token = await signInAs(STAFF.email);
    const reasons = await refusedPreview(await preview(token, { product_id: CAST_RING_ID, options: { metal: "gold_18k", finish: "raw" }, quantity: 1 }));
    expect(reasons).toEqual([
      { code: "rule_requires", message: "gold_18k requires polished", rule_id: GOLD_NEEDS_POLISHED_RULE_ID },
      { code: "file_required", message: "A measured design file is required" },
    ]);
  });

  it("refuses a product left without a workflow after the check passes", async () => {
    const token = await signInAs(STAFF.email);
    fakeState().quotes.refuseWorkflow(NAMEPLATE_ID, "workflow_missing");
    expect(await refusedPreview(await preview(token, { product_id: NAMEPLATE_ID, quantity: 1 }))).toEqual([
      { code: "workflow_missing", message: "Product Nameplate has no workflow" },
    ]);
  });

  it("answers 404 for a customer's file, and 400 for a file sent with a ready-made product", async () => {
    const token = await signInAs(STAFF.email);
    expect((await preview(token, { product_id: CAST_RING_ID, file_version_id: customerModel(LUNA_ID), quantity: 1 })).status).toBe(404);
    expect((await preview(token, { product_id: CAST_RING_ID, file_version_id: crypto.randomUUID(), quantity: 1 })).status).toBe(404);
    expect((await preview(token, { product_id: NAMEPLATE_ID, file_version_id: staffModel(), quantity: 1 })).status).toBe(400);
  });

  it("answers 404 for an unknown product, and 400 for a bad quantity or for a customer, which the fake doesn't preview", async () => {
    const token = await signInAs(STAFF.email);
    expect((await preview(token, { product_id: crypto.randomUUID(), quantity: 1 })).status).toBe(404);
    expect((await preview(token, { product_id: NAMEPLATE_ID, quantity: 0 })).status).toBe(400);
    expect((await preview(token, { product_id: NAMEPLATE_ID, quantity: 1.5 })).status).toBe(400);
    expect((await preview(token, { product_id: NAMEPLATE_ID, quantity: 1, customer_id: LUNA_ID })).status).toBe(400);
    expect((await preview(token, { product_id: NAMEPLATE_ID, quantity: 1, delivery_speed: "overnight" })).status).toBe(400);
  });

  it("reads the whole body first, then looks up the product and file, and only then the speed, as erp-api does", async () => {
    const token = await signInAs(STAFF.email);
    // An unknown product is a 404 even with a speed that doesn't exist; a body that isn't well formed is a 400 even with an unknown product.
    expect((await preview(token, { product_id: crypto.randomUUID(), quantity: 1, delivery_speed: "overnight" })).status).toBe(404);
    expect((await preview(token, { product_id: crypto.randomUUID(), quantity: 1, size: { scale: "abc" } })).status).toBe(400);
    expect((await preview(token, { product_id: crypto.randomUUID(), quantity: 1, file_version_id: "not-a-uuid" })).status).toBe(400);
    // A file that isn't there is a 404 before the speed is looked at.
    expect((await preview(token, { product_id: CAST_RING_ID, quantity: 1, file_version_id: crypto.randomUUID(), delivery_speed: "overnight" })).status).toBe(404);
  });

  it("refuses a material priced in another currency with price_missing, and says so", async () => {
    const token = await signInAs(STAFF.email);
    // Silver 925's material, now priced in a currency the workspace doesn't use.
    expect(fakeState().catalogItems.updateMaterial(materialId(1), { currency: "USD" }).ok).toBe(true);
    const reasons = await refusedPreview(
      await preview(token, { product_id: CAST_RING_ID, options: { metal: "silver_925", finish: "polished" }, file_version_id: staffModel(), quantity: 1 }),
    );
    expect(reasons).toEqual([expect.objectContaining({ code: "price_missing", price_reason: "currency_mismatch", material_id: materialId(1) })]);
  });

  it("prices Gift set's parts as their own configurations: the breakdown lists them without a quote id", async () => {
    const token = await signInAs(STAFF.email);
    const result = await acceptedPreview(await preview(token, { product_id: GIFT_SET_ID, quantity: 3 }));
    // Gift set's own 24.00, plus two Nameplates at 13.00.
    expect(result.price.unit_price).toBe("50.00");
    expect(result.price.total).toBe("150.00");
    expect(result.price.lines.reduce((sum, line) => addMoney(sum, line.amount), "0.00")).toBe(result.price.unit_price);
    const breakdown = result.breakdown;
    if (!breakdown) throw new Error("Staff who read pricing get the breakdown");
    expect(breakdown.parts).toEqual([{ position: 0, product: { id: NAMEPLATE_ID, name: "Nameplate" }, quantity: 6, unit_price: "13.00", total: "78.00" }]);
    expect(breakdown.parts[0]).not.toHaveProperty("quote_id");
    // The figures above the parts are the set's own; the price is theirs plus every part's.
    expect(breakdown.unit_price).toBe("24.00");
    expect(breakdown.total).toBe("72.00");
    expect(addMoney(breakdown.total, breakdown.parts[0]!.total)).toBe(result.price.total);
  });

  it("names the part when one of Gift set's parts can't be priced", async () => {
    const token = await signInAs(STAFF.email);
    fakeState().quotes.refuseWorkflow(NAMEPLATE_ID, "no_steps", "Standard production");
    expect(await refusedPreview(await preview(token, { product_id: GIFT_SET_ID, quantity: 1 }))).toEqual([
      { code: "no_steps", message: "Part Nameplate: No priced step of workflow Standard production applies to this configuration", part: 0 },
    ]);
  });
});
