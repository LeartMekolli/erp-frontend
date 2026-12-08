import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CLERK, FAKE_API_URL, PRICING_READER, STAFF } from "../../../../test/fake-erp-api/seed";
import { fakeState } from "../../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../../test/media";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";

import { MaterialsPage } from "./materials-page";

const navigation = vi.hoisted(() => ({ notFound: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: navigation.replace }),
  usePathname: () => "/catalog/materials",
  notFound: navigation.notFound,
}));

beforeEach(() => {
  setScreenWidth(1280);
  navigation.notFound.mockReset();
  navigation.push.mockReset();
  navigation.replace.mockReset();
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.unstubAllGlobals();
});

/** The requests for the list of materials, in order. */
function recordListRequests(): URL[] {
  const urls: URL[] = [];
  server.events.on("request:start", ({ request }) => {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/catalog/materials") urls.push(url);
  });
  return urls;
}

const rowOf = async (name: string) => within((await screen.findByRole("button", { name })).closest("tr")!);

/** What the fake holds as the list answers it, so a test can change one material and serve the rest as they are. */
function everyMaterial() {
  const page = fakeState().catalogItems.materials(new URLSearchParams("sort=name"));
  if (!page.ok) throw new Error("no materials");
  return page.body.data;
}

describe("MaterialsPage", () => {
  it("lists the materials with the columns Material, Price, Price from and Used by", async () => {
    renderAs(STAFF, <MaterialsPage />);
    expect(await screen.findByRole("heading", { level: 1, name: "Materials" })).toBeInTheDocument();
    const section = within(screen.getByRole("region", { name: "Materials" }));
    const headers = await section.findAllByRole("columnheader");
    expect(headers.map((header) => header.textContent)).toEqual(["Material", "Price", "Price from", "Used by"]);
    for (const name of ["Brass", "Gold 18k", "Nylon PA12", "PLA", "Silver 925", "Standard resin"]) {
      expect(await section.findByRole("button", { name })).toBeInTheDocument();
    }
    // Retired ones stay out until asked for.
    expect(section.queryByRole("button", { name: "Brass (old supplier)" })).not.toBeInTheDocument();
  });

  it("reads Silver 925 as its hand-set price, set by hand, used by one option value", async () => {
    renderAs(STAFF, <MaterialsPage />);
    const row = await rowOf("Silver 925");
    expect(row.getByText("0.95 EUR / g")).toBeInTheDocument();
    expect(row.getByText("Set by hand")).toBeInTheDocument();
    expect(row.getByText("1 option value")).toBeInTheDocument();
  });

  it("says where the other prices come from, with the metal named and the fixed ones fixed", async () => {
    renderAs(STAFF, <MaterialsPage />);
    const gold = await rowOf("Gold 18k");
    expect(gold.getByText("Gold feed + 10% · 2 hours ago")).toBeInTheDocument();
    const resin = await rowOf("Standard resin");
    expect(resin.getByText("0.05 EUR / g")).toBeInTheDocument();
    expect(resin.getByText("Fixed price")).toBeInTheDocument();
  });

  it("says why a material has no price, in words", async () => {
    const [first, ...rest] = everyMaterial();
    const unpriced = { ...first!, current_price: null, price_missing: "Material has no feed price and no fallback price" };
    server.use(http.get(`${FAKE_API_URL}/catalog/materials`, () => HttpResponse.json({ data: [unpriced, ...rest], next_cursor: null })));
    renderAs(STAFF, <MaterialsPage />);
    const row = await rowOf(unpriced.name);
    expect(row.getByText("No price")).toBeInTheDocument();
    expect(row.getByText("No price: material has no feed price and no fallback price")).toBeInTheDocument();
  });

  it("asks erp-api to search, starting from the first page, and shows what it finds", async () => {
    const asked = recordListRequests();
    renderAs(STAFF, <MaterialsPage />);
    await screen.findByRole("button", { name: "Silver 925" });
    await userEvent.type(screen.getByRole("searchbox", { name: "Search materials" }), "res");

    await waitFor(() => expect(screen.queryByRole("button", { name: "Silver 925" })).not.toBeInTheDocument());
    expect(await screen.findByRole("button", { name: "Standard resin" })).toBeInTheDocument();
    const search = asked.at(-1)!.searchParams;
    expect([search.get("q"), search.get("sort"), search.get("cursor")]).toEqual(["res", "name", null]);
  });

  it("says nothing matches a search, with the way back", async () => {
    renderAs(STAFF, <MaterialsPage />);
    await screen.findByRole("button", { name: "Silver 925" });
    await userEvent.type(screen.getByRole("searchbox", { name: "Search materials" }), "zzz");
    expect(await screen.findByText("No materials match “zzz”")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(await screen.findByRole("button", { name: "Silver 925" })).toBeInTheDocument();
  });

  it("adds the retired materials, marked Retired, when Show retired is on", async () => {
    renderAs(STAFF, <MaterialsPage />);
    await screen.findByRole("button", { name: "Silver 925" });
    const toggle = screen.getByRole("switch", { name: "Show retired" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "true");

    const row = await rowOf("Brass (old supplier)");
    expect(row.getByText("Retired")).toBeInTheDocument();
    await userEvent.click(toggle);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Brass (old supplier)" })).not.toBeInTheDocument());
  });

  it("says what a material is when none is active, that retired ones hide, and offers the first to those who may write", async () => {
    server.use(http.get(`${FAKE_API_URL}/catalog/materials`, () => HttpResponse.json({ data: [], next_cursor: null })));
    renderAs(STAFF, <MaterialsPage />);
    expect(await screen.findByText("No active materials")).toBeInTheDocument();
    expect(screen.getByText("A material sets what a product is made of and what it costs. Retired ones show with Show retired.")).toBeInTheDocument();
    const section = within(screen.getByRole("region", { name: "Materials" }));
    expect(section.getByRole("button", { name: "New material" })).toBeInTheDocument();
  });

  it("says there are no materials yet only when the retired ones are shown too", async () => {
    server.use(http.get(`${FAKE_API_URL}/catalog/materials`, () => HttpResponse.json({ data: [], next_cursor: null })));
    renderAs(STAFF, <MaterialsPage />);
    await userEvent.click(await screen.findByRole("switch", { name: "Show retired" }));
    expect(await screen.findByText("No materials yet")).toBeInTheDocument();
    expect(screen.getByText("A material sets what a product is made of and what it costs.")).toBeInTheDocument();
  });

  it("offers no New material to someone who may only read", async () => {
    server.use(http.get(`${FAKE_API_URL}/catalog/materials`, () => HttpResponse.json({ data: [], next_cursor: null })));
    renderAs(PRICING_READER, <MaterialsPage />);
    expect(await screen.findByText("No active materials")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New material" })).not.toBeInTheDocument();
  });

  it("still lists the materials when the feed's metals can't be loaded, without naming the metal, and offers to try again", async () => {
    server.use(http.get(`${FAKE_API_URL}/catalog/feed-metals`, () => HttpResponse.json({ status: 500, title: "Server error" }, { status: 500 })));
    renderAs(STAFF, <MaterialsPage />);
    const gold = await rowOf("Gold 18k");
    expect(await gold.findByText("Follows a metal + 10% · 2 hours ago")).toBeInTheDocument();
    expect(await screen.findByText("The feed’s metals couldn’t be loaded, so a price that follows a metal doesn’t name it.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    // The rest of the list doesn't need the metals.
    const silver = await rowOf("Silver 925");
    expect(silver.getByText("Set by hand")).toBeInTheDocument();
  });

  it("opens a material's panel from its row, and New material's from the title, without changing the address", async () => {
    const before = window.location.href;
    renderAs(STAFF, <MaterialsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Silver 925" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Silver 925" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "New material" }));
    expect(await screen.findByRole("heading", { level: 2, name: "New material" })).toBeInTheDocument();
    expect(window.location.href).toBe(before);
    expect(navigation.push).not.toHaveBeenCalled();
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("opens a row on a click anywhere in it", async () => {
    renderAs(STAFF, <MaterialsPage />);
    const row = await rowOf("Standard resin");
    await userEvent.click(row.getByText("Fixed price"));
    expect(await screen.findByRole("heading", { level: 2, name: "Standard resin" })).toBeInTheDocument();
  });

  it("opens a material for someone who may only read, without the way to change it", async () => {
    renderAs(PRICING_READER, <MaterialsPage />);
    expect(screen.queryByRole("button", { name: "New material" })).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Silver 925" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Silver 925" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retire" })).not.toBeInTheDocument();
  });

  it("shows a way to try again when the list can't be loaded", async () => {
    server.use(http.get(`${FAKE_API_URL}/catalog/materials`, () => HttpResponse.json({ type: "about:blank", title: "Error", status: 500 }, { status: 500 })));
    renderAs(STAFF, <MaterialsPage />);
    expect(await screen.findByText("Materials couldn’t be loaded.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("is not found without catalog.read", async () => {
    renderAs(CLERK, <MaterialsPage />);
    await waitFor(() => expect(navigation.notFound).toHaveBeenCalled());
  });
});
