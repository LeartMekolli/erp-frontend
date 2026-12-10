/** One page of the Catalog section, in the row of links under each page's title. */
export interface CatalogPage {
  label: string;
  href: string;
}

/** The Catalog's pages in order. Only the built ones are listed; each later part adds its own. */
export const CATALOG_PAGES: readonly CatalogPage[] = [
  { label: "Categories", href: "/catalog/categories" },
  { label: "Options", href: "/catalog/options" },
  { label: "Materials", href: "/catalog/materials" },
  { label: "Units", href: "/catalog/units" },
];
