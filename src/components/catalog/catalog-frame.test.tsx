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
    expect(links.map((link) => link.textContent)).toEqual(["Categories", "Options", "Materials", "Units"]);
    expect(links[2]).toHaveAttribute("href", "/catalog/materials");
    expect(links[2]).toHaveAttribute("aria-current", "page");
    expect(links[0]).not.toHaveAttribute("aria-current");
    expect(links[1]).not.toHaveAttribute("aria-current");
    expect(links[3]).not.toHaveAttribute("aria-current");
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
