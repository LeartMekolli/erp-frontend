import { describe, expect, it } from "vitest";

import type { Product, ProductSizing } from "@/lib/api/schema-types";

import {
  optionProblems,
  optionRowsOf,
  optionsBody,
  partProblems,
  partRowsOf,
  partsBody,
  keyFromName,
  sizingBody,
  sizingDraftOf,
  sizingProblems,
  type OptionRow,
  type PartRow,
} from "./product-form";

const NONE_ID = "00000000-0000-4000-8000-000000000001";
const RANGE_ID = "00000000-0000-4000-8000-000000000002";
const NAMED_ID = "00000000-0000-4000-8000-000000000003";

function productWith(id: string, sizing: ProductSizing): Product {
  return {
    id,
    category_id: "c",
    category: { id: "c", name: "Printed" },
    key: id,
    name: id,
    kind: "ready_made",
    active: true,
    material_id: null,
    material: null,
    sizing,
    design_file: null,
    options: [],
    published: true,
    customer_id: null,
    customer: null,
    own_workflow: false,
    parts: [],
  };
}

const products = [
  productWith(NONE_ID, { mode: "none" }),
  productWith(RANGE_ID, { mode: "range", min: "0.5", max: "2" }),
  productWith(NAMED_ID, {
    mode: "named",
    sizes: [
      { key: "S", name: "Small", scale: "0.8" },
      { key: "L", name: "Large", scale: "1.25" },
    ],
  }),
];

describe("a product's sizing as form state", () => {
  it("copies each kind of sizing into a draft and back", () => {
    for (const sizing of [{ mode: "none" }, { mode: "range", min: "0.5", max: "3" }, { mode: "named", sizes: [{ key: "S", name: "Small", scale: "0.8" }] }] satisfies ProductSizing[]) {
      expect(sizingBody(sizingDraftOf(sizing))).toEqual(sizing);
    }
  });

  it("does not share the named sizes with the product", () => {
    const sizing: ProductSizing = { mode: "named", sizes: [{ key: "S", name: "Small", scale: "0.8" }] };
    const draft = sizingDraftOf(sizing);
    if (draft.mode === "named") draft.sizes[0]!.scale = "9";
    expect(sizing).toEqual({ mode: "named", sizes: [{ key: "S", name: "Small", scale: "0.8" }] });
  });

  it("sends a size's name trimmed and keeps the key of a size that has one", () => {
    expect(sizingBody({ mode: "named", sizes: [{ key: "S", name: "  Extra small ", scale: " 0.8 " }] })).toEqual({
      mode: "named",
      sizes: [{ key: "S", name: "Extra small", scale: "0.8" }],
    });
  });

  it("makes a new size's key from its name, apart from every other key", () => {
    const body = sizingBody({
      mode: "named",
      sizes: [
        { key: "small", name: "Small", scale: "0.8" },
        { key: "", name: "Small!", scale: "0.9" },
        { key: "", name: "Extra  Large (XL)", scale: "1.5" },
        { key: "", name: "!!!", scale: "2" },
      ],
    });
    if (body.mode !== "named") throw new Error("expected named sizes");
    expect(body.sizes.map((size) => size.key)).toEqual(["small", "small-2", "extra-large-xl", "size"]);
  });

  it("makes keys of at most 32 characters that start with a letter or digit", () => {
    const taken = new Set<string>();
    const long = keyFromName("A".repeat(50), taken);
    expect(long).toBe("a".repeat(32));
    taken.add(long);
    const next = keyFromName("A".repeat(50), taken);
    expect(next).toHaveLength(32);
    expect(next.endsWith("-2")).toBe(true);
    expect(keyFromName("-- Big --", new Set())).toBe("big");
  });

  it("puts a range whose smallest scale is not below its largest on max", () => {
    expect(sizingProblems({ mode: "range", min: "2", max: "0.5" })).toEqual({ max: "Must be more than the smallest size." });
    expect(sizingProblems({ mode: "range", min: "1", max: "1" })).toEqual({ max: "Must be more than the smallest size." });
    expect(sizingProblems({ mode: "range", min: "0.5", max: "2" })).toEqual({});
  });

  it("checks each scale, and compares only scales that are fine", () => {
    const problems = sizingProblems({ mode: "range", min: "abc", max: "101" });
    expect(Object.keys(problems).sort()).toEqual(["max", "min"]);
    expect(problems.max).not.toBe("Must be more than the smallest size.");
  });

  it("compares scales as decimals, not numbers", () => {
    expect(sizingProblems({ mode: "range", min: "0.0001", max: "0.0002" })).toEqual({ min: expect.any(String), max: expect.any(String) });
    expect(sizingProblems({ mode: "range", min: "1.2345", max: "1.2346" })).toEqual({});
  });

  it("refuses a size name another size has, in any case, on the later row", () => {
    const problems = sizingProblems({
      mode: "named",
      sizes: [
        { key: "S", name: "Small", scale: "1" },
        { key: "", name: " small ", scale: "2" },
      ],
    });
    expect(problems).toEqual({ "sizes.1.name": "Another size already has this name." });
  });

  it("wants a name of 1 to 40 characters on every size", () => {
    const problems = sizingProblems({
      mode: "named",
      sizes: [
        { key: "S", name: "Small", scale: "1" },
        { key: "M", name: "   ", scale: "1" },
        { key: "L", name: "x".repeat(41), scale: "1" },
        { key: "XL", name: "x".repeat(40), scale: "1" },
      ],
    });
    expect(problems).toEqual({ "sizes.1.name": "Give this size a name.", "sizes.2.name": "Use at most 40 characters." });
  });

  it("puts a bad scale on its own row", () => {
    const problems = sizingProblems({
      mode: "named",
      sizes: [
        { key: "S", name: "Small", scale: "1" },
        { key: "", name: "Big", scale: "0" },
      ],
    });
    expect(problems["sizes.1.scale"]).toEqual(expect.any(String));
    expect(problems["sizes.0.scale"]).toBeUndefined();
  });

  it("wants 1 to 20 named sizes", () => {
    expect(sizingProblems({ mode: "named", sizes: [] }).sizes).toEqual(expect.any(String));
    const twentyOne = Array.from({ length: 21 }, (_, index) => ({ key: `S${index}`, name: `Size ${index}`, scale: "1" }));
    expect(sizingProblems({ mode: "named", sizes: twentyOne }).sizes).toEqual(expect.any(String));
    expect(sizingProblems({ mode: "named", sizes: twentyOne.slice(0, 20) })).toEqual({});
  });

  it("sends the typed text trimmed", () => {
    expect(sizingBody({ mode: "range", min: " 0.5 ", max: "2 " })).toEqual({ mode: "range", min: "0.5", max: "2" });
  });
});

describe("a product's options as form state", () => {
  const rows: OptionRow[] = [
    { groupId: "g2", required: false, valueIds: ["b", "a"], defaultValueId: null },
    { groupId: "g1", required: true, valueIds: ["c"], defaultValueId: "c" },
  ];

  it("keeps the order of the rows and leaves default_value_id out when it is null", () => {
    expect(optionsBody(rows)).toEqual({
      groups: [
        { group_id: "g2", required: false, value_ids: ["b", "a"] },
        { group_id: "g1", required: true, value_ids: ["c"], default_value_id: "c" },
      ],
    });
    expect(optionsBody(rows).groups[0]).not.toHaveProperty("default_value_id");
  });

  it("makes rows from a product, with its default or none", () => {
    const product = productWith(NONE_ID, { mode: "none" });
    product.options = [{ group_id: "g1", required: true, default_value_id: null, value_ids: ["a", "b"] }];
    expect(optionRowsOf(product)).toEqual([{ groupId: "g1", required: true, valueIds: ["a", "b"], defaultValueId: null }]);
  });

  it("wants a value ticked in every group, and the default among them", () => {
    const problems = optionProblems([
      { groupId: "g1", required: true, valueIds: [], defaultValueId: null },
      { groupId: "g2", required: false, valueIds: ["a"], defaultValueId: "z" },
      { groupId: "g3", required: false, valueIds: ["a"], defaultValueId: "a" },
    ]);
    expect(Object.keys(problems).sort()).toEqual(["groups.0.value_ids", "groups.1.default_value_id"]);
  });

  it("refuses a group twice and more than 50 groups", () => {
    const row = (groupId: string): OptionRow => ({ groupId, required: false, valueIds: ["a"], defaultValueId: null });
    expect(optionProblems([row("g1"), row("g1")]).groups).toEqual(expect.any(String));
    expect(optionProblems(Array.from({ length: 51 }, (_, index) => row(`g${index}`))).groups).toEqual(expect.any(String));
    expect(optionProblems([row("g1"), row("g2")])).toEqual({});
  });
});

describe("an assembly's parts as form state", () => {
  const row = (productId: string, quantity = "1", size: string | null = null): PartRow => ({ productId, quantity, size });

  it("sends no size for a part whose sizing is none, even if one was left on the row", () => {
    const body = partsBody([row(NONE_ID, "2", "S")], products);
    expect(body).toEqual({ parts: [{ product_id: NONE_ID, quantity: 2 }] });
    expect(body.parts[0]).not.toHaveProperty("size");
  });

  it("sends a named size as named and a range's size as a scale", () => {
    expect(partsBody([row(NAMED_ID, "3", "L"), row(RANGE_ID, "1", "1.5"), row(RANGE_ID, "1")], products)).toEqual({
      parts: [
        { product_id: NAMED_ID, quantity: 3, size: { named: "L" } },
        { product_id: RANGE_ID, quantity: 1, size: { scale: "1.5" } },
        { product_id: RANGE_ID, quantity: 1 },
      ],
    });
  });

  it("makes rows from an assembly's parts", () => {
    const assembly = productWith("assembly", { mode: "none" });
    assembly.parts = [
      { product: { id: NAMED_ID, name: "Nameplate" }, quantity: 2, size: { named: "S", name: "Small" } },
      { product: { id: RANGE_ID, name: "Stand" }, quantity: 1, size: { scale: "1.5" } },
      { product: { id: NONE_ID, name: "Box" }, quantity: 4, size: null },
    ];
    expect(partRowsOf(assembly)).toEqual([row(NAMED_ID, "2", "S"), row(RANGE_ID, "1", "1.5"), row(NONE_ID, "4", null)]);
  });

  it("wants a whole quantity from 1 to 100", () => {
    for (const bad of ["", "0", "101", "1.5", "-1", "abc", "010"]) {
      expect(partProblems([row(NONE_ID, bad)], products)["parts.0.quantity"], bad).toBe("A whole number from 1 to 100.");
    }
    for (const good of ["1", "100", "37"]) expect(partProblems([row(NONE_ID, good)], products), good).toEqual({});
  });

  it("wants a size the part offers", () => {
    const problems = partProblems([row(NAMED_ID, "1", "XL"), row(RANGE_ID, "1", "2.5"), row(NONE_ID, "1", "S")], products);
    expect(Object.keys(problems).sort()).toEqual(["parts.0.size", "parts.1.size", "parts.2.size"]);
    expect(partProblems([row(NAMED_ID, "1", "L"), row(RANGE_ID, "1", "0.5")], products)).toEqual({});
  });

  it("accepts no size on a part when the part's natural scale of 1 is in its range", () => {
    expect(partProblems([row(RANGE_ID)], products)).toEqual({});
    const outside = [productWith(RANGE_ID, { mode: "range", min: "1.5", max: "2" })];
    expect(partProblems([row(RANGE_ID)], outside)["parts.0.size"]).toEqual(expect.any(String));
  });

  it("wants 1 to 20 parts and no product twice", () => {
    expect(partProblems([], products).parts).toEqual(expect.any(String));
    expect(partProblems([row(NONE_ID), row(NONE_ID)], products).parts).toEqual(expect.any(String));
    const many = Array.from({ length: 21 }, (_, index) => row(`p${index}`));
    expect(partProblems(many, products).parts).toEqual(expect.any(String));
  });
});
