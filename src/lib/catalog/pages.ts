/** One page of the Catalog section, in the row of links under each page's title. */
export interface CatalogPage {
  label: string;
  href: string;
}

/** The shape of an id erp-api makes, written once. */
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** Whether `id` has the shape of an id erp-api makes; anything else can't be a product, so the page isn't found without asking. */
export const isProductId = (id: string): boolean => new RegExp(`^${UUID}$`, "i").test(id);

/** A product's page: `/catalog/` and an id. The other Catalog pages are words, never an id. */
const PRODUCT_PAGE = new RegExp(`^/catalog/${UUID}$`, "i");

/**
 * Whether `page` is the one `pathname` is on. Products is current on `/catalog` and on any product's page; the others on their
 * own address. A product's page doesn't show the row of links today (it has its own crumb), so that branch is for the day the
 * frame appears there.
 */
export function isCurrentCatalogPage(page: CatalogPage, pathname: string): boolean {
  if (page.href === "/catalog") return pathname === page.href || PRODUCT_PAGE.test(pathname);
  return pathname === page.href;
}

/** The Catalog's pages in order. Only the built ones are listed; each later part adds its own. Products is `/catalog` and each product's page, `/catalog/{id}`. */
export const CATALOG_PAGES: readonly CatalogPage[] = [
  { label: "Products", href: "/catalog" },
  { label: "Categories", href: "/catalog/categories" },
  { label: "Options", href: "/catalog/options" },
  { label: "Materials", href: "/catalog/materials" },
  { label: "Units", href: "/catalog/units" },
];
