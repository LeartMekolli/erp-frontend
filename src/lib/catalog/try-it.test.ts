import { describe, expect, it } from "vitest";

import type { CheckResult, OptionGroup, OptionRule, PricePreview, Product } from "@/lib/api/schema-types";

import {
  CAST_RING_ID,
  FINISH_GROUP_ID,
  GIFT_SET_ID,
  GOLD_NEEDS_POLISHED_RULE_ID,
  GOLD_ID,
  METAL_MATERIAL_GROUP_ID,
  NAMEPLATE_ID,
  POLISHED_ID,
  SILVER_ID,
} from "../../../test/fake-erp-api/catalog-items";
import { fakeState } from "../../../test/fake-erp-api/state";

import { bodyKey, checkBody, currentPicks, modelWaitOf, picksOf, previewBody, reasonText, startSize, typedOf, verdict } from "./try-it";
import type { ReasonContext, RefusalReason, TryPicks, TypedPicks } from "./try-it";

const store = () => fakeState().catalogItems;

function products(): Product[] {
  const page = store().products(new URLSearchParams("include_retired=true"));
  if (!page.ok) throw new Error("no products");
  return page.body.data;
}

function groups(): OptionGroup[] {
  const answer = store().optionGroups();
  if (!answer.ok) throw new Error("no groups");
  return answer.body.data;
}

function rules(): OptionRule[] {
  const answer = store().rules();
  if (!answer.ok) throw new Error("no rules");
  return answer.body.data;
}

const productOf = (id: string) => products().find((one) => one.id === id)!;
const ring = () => productOf(CAST_RING_ID);
const nameplate = () => productOf(NAMEPLATE_ID);
const giftSet = () => productOf(GIFT_SET_ID);

const picks = (overrides: Partial<TryPicks> = {}): TryPicks => ({ ...picksOf(ring()), ...overrides });

describe("picksOf", () => {
  it("starts at each group's default, with no size and a quantity of 1", () => {
    expect(picksOf(ring())).toEqual({
      options: { [METAL_MATERIAL_GROUP_ID]: SILVER_ID, [FINISH_GROUP_ID]: POLISHED_ID },
      size: "",
      quantity: "1",
      fileVersionId: null,
    });
  });
});

describe("startSize", () => {
  it("is the named size at scale 1, else the first", () => {
    expect(startSize(nameplate().sizing)).toBe("M");
    const sizing = nameplate().sizing;
    if (sizing.mode !== "named") throw new Error("Nameplate is sized by names");
    expect(startSize({ ...sizing, sizes: sizing.sizes.filter((size) => size.key !== "M") })).toBe(sizing.sizes[0]!.key);
  });

  it("is empty for a range that holds 1 and for a product with no sizes, else the range's smallest scale", () => {
    expect(startSize(ring().sizing)).toBe("");
    expect(startSize(giftSet().sizing)).toBe("");
    const sizing = ring().sizing;
    if (sizing.mode !== "range") throw new Error("Cast ring has a range");
    expect(startSize({ ...sizing, min: "1.5", max: "3" })).toBe("1.5");
    expect(startSize({ ...sizing, min: "0.1", max: "0.5" })).toBe("0.1");
  });
});

describe("currentPicks", () => {
  const typed = (overrides: Partial<TypedPicks> = {}): TypedPicks => ({ ...typedOf(ring()), ...overrides });

  it("keeps what is picked while the product still offers it", () => {
    const now = typed({ options: { [METAL_MATERIAL_GROUP_ID]: GOLD_ID }, size: "1.5", quantity: "4" });
    expect(currentPicks(now, ring())).toEqual({ options: { [METAL_MATERIAL_GROUP_ID]: GOLD_ID, [FINISH_GROUP_ID]: POLISHED_ID }, size: "1.5", quantity: "4" });
  });

  it("falls back to the group's default when the picked value isn't offered any more", () => {
    const product = ring();
    const offered = product.options.map((option) => (option.group_id === METAL_MATERIAL_GROUP_ID ? { ...option, value_ids: option.value_ids.filter((id) => id !== GOLD_ID) } : option));
    const now = typed({ options: { [METAL_MATERIAL_GROUP_ID]: GOLD_ID } });
    expect(currentPicks(now, { ...product, options: offered }).options[METAL_MATERIAL_GROUP_ID]).toBe(SILVER_ID);
  });

  it("drops the pick of a group with no default when its value isn't offered any more, and of a group that isn't offered", () => {
    const product = ring();
    const offered = product.options
      .filter((option) => option.group_id !== FINISH_GROUP_ID)
      .map((option) => ({ ...option, default_value_id: null, value_ids: option.value_ids.filter((id) => id !== GOLD_ID) }));
    const now = typed({ options: { [METAL_MATERIAL_GROUP_ID]: GOLD_ID, [FINISH_GROUP_ID]: POLISHED_ID } });
    expect(currentPicks(now, { ...product, options: offered }).options).toEqual({});
  });

  it("falls back to the start size when a named size is gone, or the sizing is another kind now", () => {
    const sizing = nameplate().sizing;
    if (sizing.mode !== "named") throw new Error("Nameplate is sized by names");
    const without = { ...nameplate(), sizing: { ...sizing, sizes: sizing.sizes.filter((size) => size.key !== "L") } };
    expect(currentPicks({ ...typedOf(nameplate()), size: "L" }, without).size).toBe("M");
    // "M" was a named size's key; the product is now sized by a range.
    expect(currentPicks({ ...typedOf(nameplate()), size: "M" }, { ...ring(), id: NAMEPLATE_ID }).size).toBe("");
    // A scale typed for a range stays while the range is, whatever it holds.
    expect(currentPicks(typed({ size: "abc" }), ring()).size).toBe("abc");
    expect(currentPicks(typed({ size: "2" }), giftSet()).size).toBe("");
  });
});

describe("modelWaitOf", () => {
  it("waits for nothing unless the product is made from a customer's model that isn't measured", () => {
    expect(modelWaitOf("ready_made", "idle", null, true)).toBeNull();
    expect(modelWaitOf("assembly", "idle", null, false)).toBeNull();
    expect(modelWaitOf("custom", "done", "version-1", true)).toBeNull();
  });

  it("says by where the upload is what is awaited", () => {
    expect(modelWaitOf("custom", "idle", null, true)).toBe("upload");
    for (const phase of ["uploading", "completing", "measuring"] as const) expect(modelWaitOf("custom", phase, null, true), phase).toBe("measuring");
    for (const phase of ["failed", "expired"] as const) expect(modelWaitOf("custom", phase, null, true), phase).toBe("failed");
    expect(modelWaitOf("custom", "idle", null, false)).toBe("no_permission");
  });
});

describe("checkBody", () => {
  it("sends the picked groups and values by key", () => {
    expect(checkBody(picks(), ring(), groups())).toEqual({ options: { metal: "silver_925", finish: "polished" } });
  });

  it("sends a range size as a scale", () => {
    expect(checkBody(picks({ size: "1.5" }), ring(), groups())).toEqual({
      options: { metal: "silver_925", finish: "polished" },
      size: { scale: "1.5" },
    });
  });

  it("is null for a size typed with a comma, or out of the scale's reach", () => {
    expect(checkBody(picks({ size: "1,5" }), ring(), groups())).toBeNull();
    expect(checkBody(picks({ size: "101" }), ring(), groups())).toBeNull();
  });

  it("sends a named size as its key", () => {
    const body = checkBody({ ...picksOf(nameplate()), size: "M" }, nameplate(), groups());
    expect(body?.size).toEqual({ named: "M" });
  });

  it("is null for a named size the product doesn't offer", () => {
    expect(checkBody({ ...picksOf(nameplate()), size: "XXL" }, nameplate(), groups())).toBeNull();
  });

  it("leaves the size out when none is typed, and for a product that isn't sized", () => {
    expect(checkBody(picks(), ring(), groups())).not.toHaveProperty("size");
    expect(checkBody({ ...picksOf(giftSet()), size: "2" }, giftSet(), groups())).not.toHaveProperty("size");
  });

  it("leaves a group out when nothing is picked in it", () => {
    const body = checkBody(picks({ options: { [METAL_MATERIAL_GROUP_ID]: GOLD_ID } }), ring(), groups());
    expect(body).toEqual({ options: { metal: "gold_18k" } });
  });

  it("is null while the groups haven't come, or a picked value isn't in them", () => {
    expect(checkBody(picks(), ring(), [])).toBeNull();
    expect(checkBody(picks({ options: { [METAL_MATERIAL_GROUP_ID]: "no-such-value" } }), ring(), groups())).toBeNull();
  });

  it("sends the file only for a customer's-model product", () => {
    const version = "b1b1b1b1-0000-4000-8000-000000000001";
    expect(checkBody(picks({ fileVersionId: version }), ring(), groups())?.file_version_id).toBe(version);
    expect(checkBody({ ...picksOf(nameplate()), fileVersionId: version }, nameplate(), groups())).not.toHaveProperty("file_version_id");
    expect(checkBody({ ...picksOf(giftSet()), fileVersionId: version }, giftSet(), groups())).not.toHaveProperty("file_version_id");
  });

  it("ignores the quantity", () => {
    expect(checkBody(picks({ quantity: "0" }), ring(), groups())).not.toBeNull();
  });
});

describe("previewBody", () => {
  it("adds the product and the quantity as a number, and names no customer, group, speed or partner", () => {
    const body = previewBody(picks({ quantity: "12" }), ring(), groups());
    expect(body).toEqual({ options: { metal: "silver_925", finish: "polished" }, product_id: CAST_RING_ID, quantity: 12 });
    expect(body).not.toHaveProperty("customer_id");
    expect(body).not.toHaveProperty("customer_group");
    expect(body).not.toHaveProperty("delivery_speed");
    expect(body).not.toHaveProperty("partner_id");
  });

  it("is null unless the quantity is a whole number from 1 to 1,000,000 in digits", () => {
    for (const quantity of ["", "0", "1.5", "-1", " 2", "2 ", "+2", "1000001", "1e3", "abc"]) {
      expect(previewBody(picks({ quantity }), ring(), groups()), quantity).toBeNull();
    }
    expect(previewBody(picks({ quantity: "1000000" }), ring(), groups())?.quantity).toBe(1_000_000);
  });

  it("is null when the size isn't valid yet", () => {
    expect(previewBody(picks({ size: "1,5" }), ring(), groups())).toBeNull();
  });

  it("sends the file only for a customer's-model product", () => {
    const version = "b1b1b1b1-0000-4000-8000-000000000001";
    expect(previewBody(picks({ fileVersionId: version }), ring(), groups())?.file_version_id).toBe(version);
    expect(previewBody({ ...picksOf(nameplate()), fileVersionId: version }, nameplate(), groups())).not.toHaveProperty("file_version_id");
  });
});

describe("bodyKey", () => {
  it("is the same for the same picks in another key order", () => {
    const a = { options: { metal: "silver_925", finish: "polished" }, size: { scale: "1.5" } };
    const b = { size: { scale: "1.5" }, options: { finish: "polished", metal: "silver_925" } };
    expect(bodyKey(CAST_RING_ID, a)).toBe(bodyKey(CAST_RING_ID, b));
  });

  it("differs for other picks, and for another product with the same body", () => {
    const body = { options: { metal: "silver_925" } };
    expect(bodyKey(CAST_RING_ID, body)).not.toBe(bodyKey(CAST_RING_ID, { options: { metal: "gold_18k" } }));
    expect(bodyKey(CAST_RING_ID, body)).not.toBe(bodyKey(NAMEPLATE_ID, body));
  });
});

describe("reasonText", () => {
  const context = (overrides: Partial<ReasonContext> = {}): ReasonContext => ({
    product: ring(),
    groups: groups(),
    rules: rules(),
    ...overrides,
  });
  const reason = (overrides: Partial<RefusalReason> & Pick<RefusalReason, "code">): RefusalReason => ({
    message: "gold_18k requires polished",
    ...overrides,
  });

  it("words a rule by its value and what it needs", () => {
    expect(reasonText(reason({ code: "rule_requires", rule_id: GOLD_NEEDS_POLISHED_RULE_ID }), context())).toBe("Gold 18k: only with Polished");
  });

  it("never shows erp-api's message", () => {
    const text = reasonText(reason({ code: "rule_requires", rule_id: GOLD_NEEDS_POLISHED_RULE_ID }), context());
    expect(text).not.toContain("gold_18k");
    expect(reasonText(reason({ code: "rule_excludes" }), context())).toBe("These options can't go together.");
  });

  it("names the group a required pick is missing from", () => {
    expect(reasonText(reason({ code: "required_missing", group_id: METAL_MATERIAL_GROUP_ID }), context())).toBe("Pick a value for Metal.");
    expect(reasonText(reason({ code: "required_missing" }), context())).toBe("Pick a value for every option this product needs.");
  });

  it("says the range of a size that is out of it", () => {
    expect(reasonText(reason({ code: "size_out_of_range" }), context())).toBe("Pick a size from 0.5× to 3×.");
    expect(reasonText(reason({ code: "size_out_of_range" }), context({ product: giftSet() }))).toBe("Pick a size this product offers.");
  });

  it("lists the named sizes by name", () => {
    expect(reasonText(reason({ code: "unknown_size" }), context({ product: nameplate() }))).toBe("Pick one of the sizes: Small, Medium, Large.");
    expect(reasonText(reason({ code: "unknown_size" }), context())).toBe("Pick a size this product offers.");
    expect(reasonText(reason({ code: "not_sizeable" }), context())).toBe("This product comes in one size.");
  });

  it("words the file's state", () => {
    expect(reasonText(reason({ code: "file_required" }), context())).toBe("Upload the customer's model to price it.");
    expect(reasonText(reason({ code: "file_not_measured", file_status: "failed" }), context())).toBe("The model couldn't be measured. Upload it again.");
    expect(reasonText(reason({ code: "file_not_measured", file_status: "measuring" }), context())).toBe("The model isn't measured yet.");
    expect(reasonText(reason({ code: "file_not_measured" }), context())).toBe("The model isn't measured yet.");
  });

  it("words the measures a model lacks", () => {
    expect(reasonText(reason({ code: "measure_missing", measures: ["bounding_box_x"] }), context())).toBe(
      "The model has no size across (x), which this product's category needs.",
    );
    expect(reasonText(reason({ code: "measure_missing", measures: ["volume", "surface_area"] }), context())).toBe(
      "The model has no volume or surface area, which this product's category needs.",
    );
    expect(reasonText(reason({ code: "measure_missing" }), context())).toBe("The model lacks a measure this product's category needs.");
  });

  it("words the material problems", () => {
    expect(reasonText(reason({ code: "no_material" }), context())).toBe("These options don't pick a material.");
    expect(reasonText(reason({ code: "conflicting_materials" }), context())).toBe("These options pick more than one material.");
  });

  it("words a missing price by why, with the material's name when known", () => {
    const materialName = (id: string) => (id === "m1" ? "Silver 925" : null);
    const price = (price_reason?: RefusalReason["price_reason"]) =>
      reasonText(reason({ code: "price_missing", material_id: "m1", ...(price_reason ? { price_reason } : {}) }), context({ materialName }));
    expect(price("manual_missing")).toBe("Silver 925 has no price set.");
    expect(price("feed_missing")).toBe("Silver 925 has no metal price yet, and no fallback price.");
    expect(price("currency_mismatch")).toBe("Silver 925 is priced in another currency.");
    expect(price()).toBe("Silver 925 has no price yet.");
    expect(reasonText(reason({ code: "price_missing", price_reason: "manual_missing" }), context())).toBe("The material has no price set.");
    expect(reasonText(reason({ code: "price_missing", material_id: "m2" }), context({ materialName }))).toBe("The material has no price yet.");
  });

  it("words density and unit problems", () => {
    const materialName = () => "Brass";
    expect(reasonText(reason({ code: "density_missing", material_id: "m" }), context({ materialName }))).toBe("Brass has no density, so it can't be priced by weight.");
    expect(reasonText(reason({ code: "density_missing" }), context())).toBe("The material has no density, so it can't be priced by weight.");
    expect(reasonText(reason({ code: "unit_mismatch", material_id: "m" }), context({ materialName }))).toBe("Brass is priced in a unit this step can't charge.");
    expect(reasonText(reason({ code: "unit_mismatch" }), context())).toBe("A material is priced in a unit this step can't charge.");
  });

  it("names the step with no price by the name erp-api sends, never its key", () => {
    expect(reasonText(reason({ code: "step_price_missing", step: "casting", step_name: "Casting" }), context())).toBe("Casting has no price yet.");
    expect(reasonText(reason({ code: "step_price_missing", step: "casting" }), context())).toBe("A step has no price yet.");
    expect(reasonText(reason({ code: "step_price_missing" }), context())).toBe("A step has no price yet.");
  });

  it("words the quote-level refusals", () => {
    expect(reasonText(reason({ code: "no_steps" }), context())).toBe("No priced step of this product's workflow applies to these options.");
    expect(reasonText(reason({ code: "workflow_missing" }), context())).toBe("This product has no workflow.");
    expect(reasonText(reason({ code: "price_too_large" }), context())).toBe("The total is too large to quote.");
    expect(reasonText(reason({ code: "quantity_too_large" }), context())).toBe("The quantity is too large for one quote.");
  });

  it("says an option no longer offered once for any of its codes", () => {
    for (const code of ["unknown_group", "unknown_value", "value_not_offered"] as const) {
      expect(reasonText(reason({ code }), context())).toBe("An option picked here isn't offered any more.");
    }
  });

  it("gives the general sentence for a reason it has no words for", () => {
    expect(reasonText(reason({ code: "partner_unavailable" }), context())).toBe("This can't be priced right now.");
    expect(reasonText(reason({ code: "something_new" as RefusalReason["code"] }), context())).toBe("This can't be priced right now.");
  });

  it("starts with the part's name when the reason belongs to a part", () => {
    const partName = (position: number) => (position === 0 ? "Nameplate" : null);
    expect(reasonText(reason({ code: "no_steps", part: 0 }), context({ partName }))).toBe("Nameplate: No priced step of this product's workflow applies to these options.");
    expect(reasonText(reason({ code: "no_steps", part: 5 }), context({ partName }))).toBe("No priced step of this product's workflow applies to these options.");
  });
});

describe("verdict", () => {
  const refusedCheck: CheckResult = {
    accepted: false,
    reasons: [{ code: "rule_requires", message: "gold_18k requires polished" }],
  };
  const acceptedCheck: CheckResult = {
    accepted: true,
    options: {},
    scale: "1",
    measures: [],
    material: {
      id: SILVER_ID,
      key: "silver_925",
      name: "Silver 925",
      price: { unit_price: "0.91", currency: "EUR", per_unit: "g", source: "manual", as_of: null, stale: false },
    },
  };
  const refusedPreview: PricePreview = { accepted: false, reasons: [{ code: "no_steps", message: "no steps" }] };

  it("says a refused check can't be made", () => {
    expect(verdict(refusedCheck, null, null)).toEqual({ tone: "refused", text: "This can't be made" });
  });

  it("says what the model needs by where its upload is, before any answer", () => {
    expect(verdict(null, null, "upload")).toEqual({ tone: "waiting", text: "Upload a model to try this" });
    expect(verdict(null, null, "measuring")).toEqual({ tone: "waiting", text: "Waiting for the measures" });
    expect(verdict(null, null, "failed")).toEqual({ tone: "refused", text: "The model couldn't be measured" });
    expect(verdict(null, null, "no_permission")).toEqual({ tone: "refused", text: "Uploading a model needs permission to upload files" });
    expect(verdict(refusedCheck, null, "measuring")?.text).toBe("Waiting for the measures");
    expect(verdict(acceptedCheck, null, "failed")?.text).toBe("The model couldn't be measured");
  });

  it("says This works for an accepted check", () => {
    expect(verdict(acceptedCheck, null, null)).toEqual({ tone: "works", text: "This works" });
  });

  it("says refused when the preview is refused although the check is accepted", () => {
    expect(verdict(acceptedCheck, refusedPreview, null)?.tone).toBe("refused");
  });

  it("says can't be priced yet when every reason is a missing price, and can't be made when any reason isn't", () => {
    const unpriced: PricePreview = {
      accepted: false,
      reasons: [
        { code: "price_missing", message: "no price" },
        { code: "step_price_missing", message: "no step price" },
        { code: "density_missing", message: "no density" },
        { code: "unit_mismatch", message: "wrong unit" },
        { code: "no_steps", message: "no steps" },
        { code: "workflow_missing", message: "no workflow" },
      ],
    };
    expect(verdict(acceptedCheck, unpriced, null)).toEqual({ tone: "refused", text: "This can't be priced yet" });

    const mixed: PricePreview = {
      accepted: false,
      reasons: [
        { code: "price_missing", message: "no price" },
        { code: "rule_requires", message: "needs polished" },
      ],
    };
    expect(verdict(acceptedCheck, mixed, null)).toEqual({ tone: "refused", text: "This can't be made" });

    for (const code of ["price_too_large", "quantity_too_large", "partner_unavailable"] as const) {
      const refused: PricePreview = { accepted: false, reasons: [{ code, message: code }] };
      expect(verdict(acceptedCheck, refused, null)?.text).toBe("This can't be made");
    }
  });

  it("says nothing while there is no answer yet", () => {
    expect(verdict(null, null, null)).toBeNull();
  });
});
