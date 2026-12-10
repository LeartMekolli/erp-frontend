import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CLERK, STAFF } from "../../../test/fake-erp-api/seed";
import { renderAs } from "../../../test/render";

import { CatalogFrame } from "./catalog-frame";

const navigation = vi.hoisted(() => ({ notFound: vi.fn(), pathname: "/catalog/materials" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => navigation.pathname,
  notFound: navigation.notFound,
}));

beforeEach(() => {
  navigation.notFound.mockReset();
  navigation.pathname = "/catalog/materials";
});

describe("CatalogFrame", () => {
  it("shows the title, the action and the row of pages with the current one marked", async () => {
    renderAs(STAFF, <CatalogFrame title="Materials" action={<button type="button">New material</button>}>body</CatalogFrame>);
    expect(await screen.findByRole("heading", { level: 1, name: "Materials" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New material" })).toBeInTheDocument();
    expect(screen.getByText("body")).toBeInTheDocument();

    const nav = screen.getByRole("navigation", { name: "Catalog" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(["Products", "Categories", "Options", "Materials", "Units"]);
    expect(links[3]).toHaveAttribute("href", "/catalog/materials");
    expect(links[3]).toHaveAttribute("aria-current", "page");
    for (const other of [0, 1, 2, 4]) expect(links[other]).not.toHaveAttribute("aria-current");
  });

  it("marks Products on /catalog and on a product's page, and not on /catalog/materials", async () => {
    navigation.pathname = "/catalog";
    const first = renderAs(STAFF, <CatalogFrame title="Products">body</CatalogFrame>);
    const nav = await screen.findByRole("navigation", { name: "Catalog" });
    expect(within(nav).getByRole("link", { name: "Products" })).toHaveAttribute("href", "/catalog");
    expect(within(nav).getByRole("link", { name: "Products" })).toHaveAttribute("aria-current", "page");
    first.unmount();

    navigation.pathname = "/catalog/a1a1a1a1-0000-4000-8000-000000000001";
    const second = renderAs(STAFF, <CatalogFrame title="Cast ring">body</CatalogFrame>);
    expect(await within(await screen.findByRole("navigation", { name: "Catalog" })).findByRole("link", { name: "Products" })).toHaveAttribute("aria-current", "page");
    second.unmount();

    navigation.pathname = "/catalog/materials";
    renderAs(STAFF, <CatalogFrame title="Materials">body</CatalogFrame>);
    const materials = await screen.findByRole("navigation", { name: "Catalog" });
    expect(within(materials).getByRole("link", { name: "Products" })).not.toHaveAttribute("aria-current");
  });

  it("marks Units on /catalog/units", async () => {
    navigation.pathname = "/catalog/units";
    renderAs(STAFF, <CatalogFrame title="Units">body</CatalogFrame>);
    const nav = await screen.findByRole("navigation", { name: "Catalog" });
    expect(within(nav).getByRole("link", { name: "Units" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Materials" })).not.toHaveAttribute("aria-current");
  });

  it("is not found without catalog.read", async () => {
    renderAs(CLERK, <CatalogFrame title="Materials">body</CatalogFrame>);
    await waitFor(() => expect(navigation.notFound).toHaveBeenCalled());
  });
});
