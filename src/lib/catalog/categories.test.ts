import { describe, expect, it } from "vitest";

import { measureChoices, measureMissingText, measuresText, orderedMeasures, workflowRefusalText } from "./categories";

describe("measureChoices", () => {
  it("offers the 3D measures, then any other measure the category already needs", () => {
    expect(measureChoices([])).toEqual(["volume", "surface_area", "bounding_box_x", "bounding_box_y", "bounding_box_z"]);
    expect(measureChoices(["page_count", "volume"])).toEqual(["volume", "surface_area", "bounding_box_x", "bounding_box_y", "bounding_box_z", "page_count"]);
  });

  it("offers a measure once when it is both needed and ticked", () => {
    expect(measureChoices(["page_count", "page_count"])).toEqual(["volume", "surface_area", "bounding_box_x", "bounding_box_y", "bounding_box_z", "page_count"]);
  });
});

describe("orderedMeasures", () => {
  it("puts measures in the checklist's order, once each", () => {
    expect(orderedMeasures(["surface_area", "page_count", "volume", "volume"])).toEqual(["volume", "surface_area", "page_count"]);
  });
});

describe("measuresText", () => {
  it("says the measures in words, and None for no requirement", () => {
    expect(measuresText(["surface_area", "volume"])).toBe("Volume, Surface area");
    expect(measuresText(["bounding_box_x"])).toBe("Size across (x)");
    expect(measuresText([])).toBe("None");
  });
});

describe("measureMissingText", () => {
  it("names the product and the measure for one product", () => {
    expect(measureMissingText([{ name: "Nameplate" }], ["page_count"])).toEqual({ text: "Nameplate's model has no page count, so it can't be required.", names: [] });
  });

  it("lists several products under a sentence", () => {
    expect(measureMissingText([{ name: "Nameplate" }, { name: "Desk tidy" }], ["page_count"])).toEqual({
      text: "These products' models have no page count, so it can't be required:",
      names: ["Nameplate", "Desk tidy"],
    });
  });

  it("names several measures with or", () => {
    expect(measureMissingText([{ name: "Nameplate" }], ["page_count", "resolution"]).text).toBe("Nameplate's model has no page count or resolution, so they can't be required.");
  });
});

describe("workflowRefusalText", () => {
  const steps = [
    { key: "print", name: "Print" },
    { key: "finish", name: "Finish" },
  ];

  it("names the steps by their names, from either workflow", () => {
    expect(workflowRefusalText(["finish", "print"], steps)).toBe("Saving this changes what customers are charged for Finish and Print, which needs permission to edit pricing.");
  });

  it("says a priced step for a key found in neither workflow, never the key", () => {
    const text = workflowRefusalText(["gone_step", "other_gone"], steps);
    expect(text).toBe("Saving this changes what customers are charged for a priced step, which needs permission to edit pricing.");
    expect(text).not.toContain("gone_step");
  });
});
