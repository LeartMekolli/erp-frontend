import { describe, expect, it } from "vitest";

import { CATALOG_PAGES, isCurrentCatalogPage, isProductId } from "./pages";

const PRODUCTS = CATALOG_PAGES[0]!;
const MATERIALS = CATALOG_PAGES.find((page) => page.label === "Materials")!;

describe("CATALOG_PAGES", () => {
  it("lists the built pages in order, each with its own plain address", () => {
    expect(CATALOG_PAGES.map((page) => page.label)).toEqual(["Products", "Categories", "Options", "Materials", "Units"]);
    expect(CATALOG_PAGES.map((page) => page.href)).toEqual(["/catalog", "/catalog/categories", "/catalog/options", "/catalog/materials", "/catalog/units"]);
    for (const page of CATALOG_PAGES) expect(page.href).not.toMatch(/[?#]/);
  });
});

describe("isProductId", () => {
  it("accepts the shape of an id erp-api makes, in either case, and nothing else", () => {
    expect(isProductId("0b8f4f0e-6d0e-4b8e-9f3a-5d2c7a1e9b64")).toBe(true);
    expect(isProductId("0B8F4F0E-6D0E-4B8E-9F3A-5D2C7A1E9B64")).toBe(true);
    expect(isProductId("materials")).toBe(false);
    expect(isProductId("")).toBe(false);
    expect(isProductId("0b8f4f0e-6d0e-4b8e-9f3a-5d2c7a1e9b64/extra")).toBe(false);
  });
});

describe("isCurrentCatalogPage", () => {
  it("marks Products on /catalog and on a product's page, but not on the other Catalog pages", () => {
    expect(isCurrentCatalogPage(PRODUCTS, "/catalog")).toBe(true);
    expect(isCurrentCatalogPage(PRODUCTS, "/catalog/0b8f4f0e-6d0e-4b8e-9f3a-5d2c7a1e9b64")).toBe(true);
    expect(isCurrentCatalogPage(PRODUCTS, "/catalog/materials")).toBe(false);
    expect(isCurrentCatalogPage(PRODUCTS, "/catalog/categories")).toBe(false);
  });

  it("marks every other page only on its own address", () => {
    expect(isCurrentCatalogPage(MATERIALS, "/catalog/materials")).toBe(true);
    expect(isCurrentCatalogPage(MATERIALS, "/catalog")).toBe(false);
    expect(isCurrentCatalogPage(MATERIALS, "/catalog/units")).toBe(false);
  });
});
