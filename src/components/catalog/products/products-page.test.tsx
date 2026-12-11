import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { leaveArrivalNote, resetArrivalNotes } from "@/lib/navigation/arrival-note";

import { CAST_RING_ID, LUNA_LOGO_ID, PRINTED_CATEGORY_ID } from "../../../../test/fake-erp-api/catalog-items";
import { CATALOG_EDITOR, CLERK, FAKE_API_URL, PRICING_READER, STAFF } from "../../../../test/fake-erp-api/seed";
import { fakeState } from "../../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../../test/media";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";

import { ProductsPage } from "./products-page";

const navigation = vi.hoisted(() => ({ notFound: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: navigation.replace }),
  usePathname: () => "/catalog",
  notFound: navigation.notFound,
}));

interface Sent {
  method: string;
  path: string;
  body: Record<string, unknown>;
}

/** The changes to products that were sent, in order. */
const sent: Sent[] = [];
/** The requests for the list of products, in order. */
const asked: URL[] = [];

beforeEach(() => {
  setScreenWidth(1280);
  navigation.notFound.mockReset();
  navigation.push.mockReset();
  navigation.replace.mockReset();
  sent.length = 0;
  asked.length = 0;
  server.events.on("request:start", ({ request }) => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/catalog/products")) return;
    if (request.method === "GET") {
      if (url.pathname === "/catalog/products") asked.push(url);
      return;
    }
    void request
      .clone()
      .text()
      .then((text) => sent.push({ method: request.method, path: url.pathname, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} }));
  });
});
afterEach(() => {
  resetArrivalNotes();
  server.events.removeAllListeners();
  vi.unstubAllGlobals();
});

const rowOf = async (name: string) => within((await screen.findByRole("link", { name })).closest("tr")!);
const cellsOf = (row: ReturnType<typeof within>) => row.getAllByRole("cell").map((cell: HTMLElement) => cell.textContent);

/** Makes a retired category, "Old resin", in the fake API. */
function makeRetiredCategory(): void {
  const made = fakeState().catalogItems.createCategory({ name: "Old resin" }, null);
  if (!made.ok) throw new Error("no Old resin");
  const retired = fakeState().catalogItems.updateCategory(made.body.id, { active: false });
  if (!retired.ok) throw new Error("Old resin wasn't retired");
}

describe("ProductsPage", () => {
  it("lists the products with the columns Product, Model type, Category, Options and Status", async () => {
    renderAs(STAFF, <ProductsPage />);
    expect(await screen.findByRole("heading", { level: 1, name: "Products" })).toBeInTheDocument();
    const section = within(screen.getByRole("region", { name: "Products" }));
    const headers = await section.findAllByRole("columnheader");
    expect(headers.map((header) => header.textContent)).toEqual(["Product", "Model type", "Category", "Options", "Status"]);
    for (const name of ["Cast ring", "Desk tidy", "Gift set", "Luna logo stand", "Nameplate"]) {
      expect(await section.findByRole("link", { name })).toBeInTheDocument();
    }
    // Retired ones stay out until asked for.
    expect(section.queryByRole("link", { name: "Old badge" })).not.toBeInTheDocument();
  });

  it("reads an assembly's model type with its part count", async () => {
    renderAs(STAFF, <ProductsPage />);
    const row = await rowOf("Gift set");
    expect(row.getByText("Made of parts (1)")).toBeInTheDocument();
    expect(row.getByText("Assemblies")).toBeInTheDocument();
    expect(row.getByText("None")).toBeInTheDocument();
  });

  it("reads a product's Options as its group names, then its named sizes", async () => {
    renderAs(STAFF, <ProductsPage />);
    const nameplate = await rowOf("Nameplate");
    await waitFor(() => expect(cellsOf(nameplate)[3]).toBe("Material · Small Medium Large"));
    expect(cellsOf(nameplate)[1]).toBe("Our model");
    expect(cellsOf(await rowOf("Cast ring"))[3]).toBe("Metal · Finish");
  });

  it("says a private product is only for its customer, also without customer.read", async () => {
    renderAs(CATALOG_EDITOR, <ProductsPage />);
    const row = await rowOf("Luna logo stand");
    expect(row.getByText(/Only for Luna Jewels/)).toBeInTheDocument();
  });

  it("says in words that a private product isn't published, not by the dot's colour", async () => {
    const unpublished = fakeState().catalogItems.updateProduct(LUNA_LOGO_ID, { published: false }, []);
    if (!unpublished.ok) throw new Error("Luna logo stand wasn't unpublished");
    renderAs(STAFF, <ProductsPage />);
    const row = await rowOf("Luna logo stand");
    expect(row.getByText("Not published · Only for Luna Jewels")).toBeInTheDocument();
  });

  it("says a product that isn't published is not published, and a published one is", async () => {
    renderAs(STAFF, <ProductsPage />);
    expect((await rowOf("Desk tidy")).getByText("Not published")).toBeInTheDocument();
    expect((await rowOf("Cast ring")).getByText("Published")).toBeInTheDocument();
  });

  it("opens a product's page from its name, a real link, and from the row", async () => {
    renderAs(STAFF, <ProductsPage />);
    const link = await screen.findByRole("link", { name: "Cast ring" });
    expect(link).toHaveAttribute("href", `/catalog/${CAST_RING_ID}`);
    await userEvent.click(link.closest("tr")!.querySelectorAll("td")[2]!);
    expect(navigation.push).toHaveBeenCalledWith(`/catalog/${CAST_RING_ID}`);
  });

  it("adds the retired products, marked Retired, when Show retired is on", async () => {
    renderAs(STAFF, <ProductsPage />);
    await screen.findByRole("link", { name: "Cast ring" });
    await userEvent.click(screen.getByRole("switch", { name: "Show retired" }));
    const old = await rowOf("Old badge");
    expect(old.getByText("Retired")).toBeInTheDocument();
    expect(asked.at(-1)!.searchParams.get("include_retired")).toBe("true");
  });

  it("asks erp-api to search by name from the first page", async () => {
    renderAs(STAFF, <ProductsPage />);
    await screen.findByRole("link", { name: "Cast ring" });
    await userEvent.type(screen.getByRole("searchbox", { name: "Search products" }), "nameplate");
    await waitFor(() => expect(screen.queryByRole("link", { name: "Cast ring" })).not.toBeInTheDocument());
    expect(await screen.findByRole("link", { name: "Nameplate" })).toBeInTheDocument();
    const search = asked.at(-1)!.searchParams;
    expect([search.get("q"), search.get("sort"), search.get("cursor")]).toEqual(["nameplate", "name", null]);
  });

  describe("opened from a category's products", () => {
    it("shows only that category's products, and the Category filter reads it", async () => {
      leaveArrivalNote("/catalog", { catalogCategory: PRINTED_CATEGORY_ID });
      renderAs(STAFF, <ProductsPage />);
      expect(await screen.findByRole("link", { name: "Desk tidy" })).toBeInTheDocument();
      for (const name of ["Nameplate", "Luna logo stand"]) expect(screen.getByRole("link", { name })).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Cast ring" })).not.toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Gift set" })).not.toBeInTheDocument();
      expect(asked[0]!.searchParams.get("category_id")).toBe(PRINTED_CATEGORY_ID);
      await waitFor(() => expect(screen.getByLabelText("Category")).toHaveDisplayValue("Printed parts"));
    });

    it("shows every product when no note was left, as after a reload", async () => {
      renderAs(STAFF, <ProductsPage />);
      for (const name of ["Cast ring", "Nameplate", "Gift set", "Luna logo stand", "Desk tidy"]) expect(await screen.findByRole("link", { name })).toBeInTheDocument();
      expect(asked[0]!.searchParams.has("category_id")).toBe(false);
      expect(screen.getByLabelText("Category")).toHaveDisplayValue("Any category");
    });
  });

  describe("filters", () => {
    it("asks for Our model only when Model type is Our model, and without kind once it is cleared", async () => {
      renderAs(STAFF, <ProductsPage />);
      await screen.findByRole("link", { name: "Cast ring" });
      expect(asked[0]!.searchParams.has("kind")).toBe(false);

      await userEvent.selectOptions(screen.getByLabelText("Model type"), "Our model");
      await waitFor(() => expect(screen.queryByRole("link", { name: "Cast ring" })).not.toBeInTheDocument());
      expect(asked.at(-1)!.searchParams.get("kind")).toBe("ready_made");
      expect(asked.at(-1)!.searchParams.has("cursor")).toBe(false);
      for (const name of ["Nameplate", "Luna logo stand", "Desk tidy"]) expect(screen.getByRole("link", { name })).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Gift set" })).not.toBeInTheDocument();

      await userEvent.selectOptions(screen.getByLabelText("Model type"), "Any model type");
      expect(await screen.findByRole("link", { name: "Cast ring" })).toBeInTheDocument();
      expect(asked.at(-1)!.searchParams.has("kind")).toBe(false);
      expect(screen.getByRole("link", { name: "Gift set" })).toBeInTheDocument();
    });

    it("asks for the chosen category, publication and scope", async () => {
      renderAs(STAFF, <ProductsPage />);
      await screen.findByRole("link", { name: "Cast ring" });
      await waitFor(() => expect(within(screen.getByLabelText("Category")).getByRole("option", { name: "Printed parts" })).toBeInTheDocument());
      await userEvent.selectOptions(screen.getByLabelText("Category"), "Printed parts");
      await userEvent.selectOptions(screen.getByLabelText("Published"), "Not published");
      await userEvent.selectOptions(screen.getByLabelText("Shared or private"), "Shared");
      await waitFor(() => {
        const query = asked.at(-1)!.searchParams;
        expect([query.has("category_id"), query.get("published"), query.get("scope")]).toEqual([true, "false", "shared"]);
      });
      expect(await screen.findByRole("link", { name: "Desk tidy" })).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Nameplate" })).not.toBeInTheDocument();
    });

    it("offers only active categories", async () => {
      makeRetiredCategory();
      renderAs(STAFF, <ProductsPage />);
      await screen.findByRole("link", { name: "Cast ring" });
      const options = await within(screen.getByLabelText("Category")).findAllByRole("option");
      expect(options.map((option) => option.textContent)).toEqual(["Any category", "Cast metal parts", "Printed parts", "Assemblies"]);
    });

    it("says nothing matches, with Clear filters to start again", async () => {
      renderAs(STAFF, <ProductsPage />);
      await screen.findByRole("link", { name: "Cast ring" });
      await userEvent.type(screen.getByRole("searchbox", { name: "Search products" }), "zzz");
      expect(await screen.findByText("No products match these filters.")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
      expect(await screen.findByRole("link", { name: "Cast ring" })).toBeInTheDocument();
      expect(screen.getByRole("searchbox", { name: "Search products" })).toHaveValue("");
    });

    it("keeps the address at /catalog", async () => {
      renderAs(STAFF, <ProductsPage />);
      await screen.findByRole("link", { name: "Cast ring" });
      await userEvent.selectOptions(screen.getByLabelText("Model type"), "Our model");
      await userEvent.click(screen.getByRole("switch", { name: "Show retired" }));
      expect(navigation.push).not.toHaveBeenCalled();
      expect(navigation.replace).not.toHaveBeenCalled();
      expect(window.location.search).toBe("");
      expect(window.location.hash).toBe("");
    });
  });

  describe("states", () => {
    it("says there are no products, and offers New product to someone who can write", async () => {
      server.use(http.get(`${FAKE_API_URL}/catalog/products`, () => HttpResponse.json({ data: [], next_cursor: null })));
      renderAs(STAFF, <ProductsPage />);
      // With Show retired off, only the active ones are known to be missing.
      expect(await screen.findByText("No active products")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("switch", { name: "Show retired" }));
      expect(await screen.findByText("No products yet")).toBeInTheDocument();
      expect(screen.getByText("A product is what customers order: its model, options and sizes.")).toBeInTheDocument();
      // One in the title's row and one here.
      expect(screen.getAllByRole("button", { name: "New product" })).toHaveLength(2);
    });

    it("offers no New product to someone who can't write", async () => {
      server.use(http.get(`${FAKE_API_URL}/catalog/products`, () => HttpResponse.json({ data: [], next_cursor: null })));
      renderAs(PRICING_READER, <ProductsPage />);
      expect(await screen.findByText("No active products")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "New product" })).not.toBeInTheDocument();
    });

    it("says, with Show retired off, that retired products show with Show retired", async () => {
      server.use(http.get(`${FAKE_API_URL}/catalog/products`, () => HttpResponse.json({ data: [], next_cursor: null })));
      renderAs(STAFF, <ProductsPage />);
      expect(await screen.findByText(/Retired ones show with Show retired\./)).toBeInTheDocument();
    });

    it("says the products couldn't be loaded, with Try again", async () => {
      server.use(http.get(`${FAKE_API_URL}/catalog/products`, () => HttpResponse.json({ type: "about:blank", title: "Error", status: 500 }, { status: 500 })));
      renderAs(STAFF, <ProductsPage />);
      expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    });
  });

  describe("screen sizes", () => {
    it("folds the filters into a Filters button below 640px", async () => {
      setScreenWidth(375);
      renderAs(STAFF, <ProductsPage />);
      await screen.findByRole("link", { name: "Cast ring" });
      expect(screen.queryByLabelText("Model type")).not.toBeInTheDocument();
      expect(screen.getByRole("searchbox", { name: "Search products" })).toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Filters" }));
      const sheet = within(await screen.findByRole("dialog", { name: "Filters" }));
      await userEvent.selectOptions(sheet.getByLabelText("Model type"), "Our model");
      await userEvent.click(sheet.getByRole("button", { name: "Done" }));
      expect(await screen.findByRole("button", { name: "Filters · 1" })).toBeInTheDocument();
      await waitFor(() => expect(asked.at(-1)!.searchParams.get("kind")).toBe("ready_made"));
    });

    it("stacks each product's model type, category, options and status under its name on a phone", async () => {
      setScreenWidth(375);
      renderAs(STAFF, <ProductsPage />);
      const row = await rowOf("Gift set");
      expect(row.getByText("Made of parts (1) · Assemblies")).toBeInTheDocument();
      expect(row.getByText("Published")).toBeInTheDocument();
      expect(screen.queryByRole("columnheader", { name: "Category" })).not.toBeInTheDocument();
    });
  });

  describe("permissions", () => {
    it("isn't found without catalog.read", async () => {
      renderAs(CLERK, <ProductsPage />);
      await waitFor(() => expect(navigation.notFound).toHaveBeenCalled());
    });
  });

  describe("New product", () => {
    async function openDialog() {
      await userEvent.click(await screen.findByRole("button", { name: "New product" }));
      return within(await screen.findByRole("dialog", { name: "New product" }));
    }

    it("keeps Create off until the name, the category and the model type are set", async () => {
      renderAs(STAFF, <ProductsPage />);
      const dialog = await openDialog();
      const create = dialog.getByRole("button", { name: "Create" });
      expect(create).toBeDisabled();
      await userEvent.type(dialog.getByRole("textbox", { name: "Name" }), "   ");
      expect(create).toBeDisabled();
      await userEvent.type(dialog.getByRole("textbox", { name: "Name" }), "Pendant");
      expect(create).toBeDisabled();
      await waitFor(() => expect(dialog.getByRole("option", { name: "Printed parts" })).toBeInTheDocument());
      await userEvent.selectOptions(dialog.getByRole("combobox", { name: "Category" }), "Printed parts");
      expect(create).toBeDisabled();
      await userEvent.click(dialog.getByRole("radio", { name: /Our model/ }));
      expect(create).toBeEnabled();
    });

    it("offers the three model types, each with its line, and only active categories", async () => {
      makeRetiredCategory();
      renderAs(STAFF, <ProductsPage />);
      const dialog = await openDialog();
      expect(dialog.getAllByRole("radio")).toHaveLength(3);
      expect(dialog.getByRole("radio", { name: /Customer's model/ })).toHaveAccessibleDescription("The customer uploads their file with each order.");
      expect(dialog.getByRole("radio", { name: /Our model/ })).toHaveAccessibleDescription("You upload one model; customers pick size and options.");
      expect(dialog.getByRole("radio", { name: /Made of parts/ })).toHaveAccessibleDescription("Built from products you already have.");
      await waitFor(() => expect(dialog.getByRole("option", { name: "Printed parts" })).toBeInTheDocument());
      expect(dialog.getAllByRole("option").map((option) => option.textContent)).toEqual(["Choose a category", "Cast metal parts", "Printed parts", "Assemblies"]);
    });

    it("creates Pendant with exactly its name, category and model type, and opens its page", async () => {
      renderAs(STAFF, <ProductsPage />);
      const dialog = await openDialog();
      await userEvent.type(dialog.getByRole("textbox", { name: "Name" }), "  Pendant ");
      await waitFor(() => expect(dialog.getByRole("option", { name: "Printed parts" })).toBeInTheDocument());
      await userEvent.selectOptions(dialog.getByRole("combobox", { name: "Category" }), "Printed parts");
      await userEvent.click(dialog.getByRole("radio", { name: /Our model/ }));
      await userEvent.click(dialog.getByRole("button", { name: "Create" }));

      await waitFor(() => expect(navigation.push).toHaveBeenCalledTimes(1));
      expect(sent).toHaveLength(1);
      expect(sent[0]!.method).toBe("POST");
      expect(sent[0]!.path).toBe("/catalog/products");
      expect(sent[0]!.body).toEqual({ name: "Pendant", category_id: expect.any(String) as string, kind: "ready_made" });
      expect(navigation.push).toHaveBeenCalledWith(expect.stringMatching(/^\/catalog\/[0-9a-f-]{36}$/));
    });

    it("says a taken name is taken, and Open takes the person to that product", async () => {
      renderAs(STAFF, <ProductsPage />);
      const dialog = await openDialog();
      await userEvent.type(dialog.getByRole("textbox", { name: "Name" }), "cast ring");
      await waitFor(() => expect(dialog.getByRole("option", { name: "Cast metal parts" })).toBeInTheDocument());
      await userEvent.selectOptions(dialog.getByRole("combobox", { name: "Category" }), "Cast metal parts");
      await userEvent.click(dialog.getByRole("radio", { name: /Customer's model/ }));
      await userEvent.click(dialog.getByRole("button", { name: "Create" }));
      expect(await dialog.findByText("Cast ring already exists.")).toBeInTheDocument();
      await userEvent.click(dialog.getByRole("button", { name: "Open Cast ring" }));
      expect(navigation.push).toHaveBeenCalledWith(`/catalog/${CAST_RING_ID}`);
    });

    it("says a retired product has the name, and Open it goes to it", async () => {
      renderAs(STAFF, <ProductsPage />);
      const dialog = await openDialog();
      await userEvent.type(dialog.getByRole("textbox", { name: "Name" }), "Old badge");
      await waitFor(() => expect(dialog.getByRole("option", { name: "Cast metal parts" })).toBeInTheDocument());
      await userEvent.selectOptions(dialog.getByRole("combobox", { name: "Category" }), "Cast metal parts");
      await userEvent.click(dialog.getByRole("radio", { name: /Our model/ }));
      await userEvent.click(dialog.getByRole("button", { name: "Create" }));
      expect(await dialog.findByText("Old badge already exists, retired.")).toBeInTheDocument();
      await userEvent.click(dialog.getByRole("button", { name: "Open it" }));
      expect(navigation.push).toHaveBeenCalledWith(expect.stringMatching(/^\/catalog\/[0-9a-f-]{36}$/));
    });

    it("shows erp-api's field errors under their fields", async () => {
      server.use(
        http.post(`${FAKE_API_URL}/catalog/products`, () =>
          HttpResponse.json(
            { type: "about:blank", title: "Bad Request", status: 400, errors: [{ path: "name", message: "Too long" }, { path: "category_id", message: "Invalid UUID" }] },
            { status: 400 },
          ),
        ),
      );
      renderAs(STAFF, <ProductsPage />);
      const dialog = await openDialog();
      await userEvent.type(dialog.getByRole("textbox", { name: "Name" }), "Pendant");
      await waitFor(() => expect(dialog.getByRole("option", { name: "Printed parts" })).toBeInTheDocument());
      await userEvent.selectOptions(dialog.getByRole("combobox", { name: "Category" }), "Printed parts");
      await userEvent.click(dialog.getByRole("radio", { name: /Our model/ }));
      await userEvent.click(dialog.getByRole("button", { name: "Create" }));
      expect(await dialog.findByText("Too long")).toBeInTheDocument();
      expect(dialog.getByRole("textbox", { name: "Name" })).toHaveAccessibleDescription("Too long");
      expect(dialog.getByText("Invalid UUID")).toBeInTheDocument();
      expect(navigation.push).not.toHaveBeenCalled();
    });

    it("says a retired category is retired, under the category", async () => {
      server.use(
        http.post(`${FAKE_API_URL}/catalog/products`, () =>
          HttpResponse.json(
            { type: "about:blank", title: "Conflict", status: 409, code: "category_retired", path: "category_id", detail: "That category is retired." },
            { status: 409 },
          ),
        ),
      );
      renderAs(STAFF, <ProductsPage />);
      const dialog = await openDialog();
      await userEvent.type(dialog.getByRole("textbox", { name: "Name" }), "Pendant");
      await waitFor(() => expect(dialog.getByRole("option", { name: "Printed parts" })).toBeInTheDocument());
      await userEvent.selectOptions(dialog.getByRole("combobox", { name: "Category" }), "Printed parts");
      await userEvent.click(dialog.getByRole("radio", { name: /Our model/ }));
      await userEvent.click(dialog.getByRole("button", { name: "Create" }));
      expect(await dialog.findByText("That category is retired.")).toBeInTheDocument();
      expect(dialog.getByRole("combobox", { name: "Category" })).toHaveAccessibleDescription("That category is retired.");
    });
  });
});
