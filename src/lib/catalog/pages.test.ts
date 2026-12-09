import { describe, expect, it } from "vitest";

import { CATALOG_PAGES } from "./pages";

describe("CATALOG_PAGES", () => {
  it("lists the built pages in order, each with its own plain address", () => {
    expect(CATALOG_PAGES.map((page) => page.label)).toEqual(["Categories", "Options", "Materials", "Units"]);
    expect(CATALOG_PAGES.map((page) => page.href)).toEqual(["/catalog/categories", "/catalog/options", "/catalog/materials", "/catalog/units"]);
    for (const page of CATALOG_PAGES) expect(page.href).not.toMatch(/[?#]/);
  });
});
