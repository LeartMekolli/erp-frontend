import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { recordProductChanges, type SentChange } from "../../../../test/catalog-requests";
import { CAST_RING_ID, GIFT_SET_ID, NAMEPLATE_ID } from "../../../../test/fake-erp-api/catalog-items";
import { CLERK, FAKE_API_URL, PRICING_READER, STAFF } from "../../../../test/fake-erp-api/seed";
import { fakeState } from "../../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../../test/media";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";

import { ProductPage } from "./product-page";

const navigation = vi.hoisted(() => ({ notFound: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: vi.fn() }),
  usePathname: () => "/catalog/product",
  notFound: navigation.notFound,
}));

/** The changes sent to products and their workflows. */
const sent: SentChange[] = [];

beforeEach(() => {
  setScreenWidth(1280);
  navigation.notFound.mockReset();
  navigation.push.mockReset();
  recordProductChanges(sent);
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.unstubAllGlobals();
});

const region = (name: string) => within(screen.getByRole("region", { name }));
const edit = (name: string) => userEvent.click(screen.getByRole("button", { name }));

describe("ProductPage at rest", () => {
  it("reads Nameplate: its header, sizing, material and workflow", async () => {
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Nameplate" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText("Our model · Printed parts · Shared")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toContainElement(screen.getByRole("link", { name: "Products" }));
    expect(screen.getByRole("link", { name: "Products" })).toHaveAttribute("href", "/catalog");
    expect(screen.getByRole("switch", { name: "Published" })).toBeChecked();

    const sizing = region("Sizing and material");
    expect(sizing.getByText("Small 0.8× · Medium 1× · Large 1.25×")).toBeInTheDocument();
    expect(sizing.getByText("Chosen with the Material option")).toBeInTheDocument();
    expect(await region("Workflow").findByText("Standard production (from the category)")).toBeInTheDocument();
    // The address is the product's own: nothing on the page asks for another.
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("says Cast ring's model type and what it means in its Details", async () => {
    renderAs(STAFF, <ProductPage id={CAST_RING_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Cast ring" });
    expect(screen.getByText("Customer's model · Cast metal parts · Shared")).toBeInTheDocument();
    const details = region("Details");
    expect(details.getByText("Customer's model")).toBeInTheDocument();
    expect(details.getByText("The customer uploads their file with each order.")).toBeInTheDocument();
    expect(details.getByText("Cast metal parts")).toBeInTheDocument();
    expect(details.getByText("Every customer")).toBeInTheDocument();
    // Its sizing is a range.
    expect(region("Sizing and material").getByText("From 0.5× to 3×")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Model" })).not.toBeInTheDocument();
  });

  it("gives Gift set, made of parts, no Sizing and material, and counts its parts in Details", async () => {
    renderAs(STAFF, <ProductPage id={GIFT_SET_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Gift set" });
    expect(screen.getByText("Made of parts · Assemblies · Shared")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Sizing and material" })).not.toBeInTheDocument();
    const details = region("Details");
    expect(details.getByText("Made of parts")).toBeInTheDocument();
    expect(details.getByText("1 part")).toBeInTheDocument();
    // Assemblies goes through no workflow.
    expect(await region("Workflow").findByText("No workflow")).toBeInTheDocument();
  });

  it("shows a placeholder while the product loads", async () => {
    // The product's answer is held back until the placeholder has been seen, then goes on to the fake erp-api.
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(`${FAKE_API_URL}/catalog/products/:id`, async () => {
        await gate;
        return undefined;
      }),
    );
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    expect(await screen.findByRole("status", { name: "Loading the product" })).toBeInTheDocument();
    release();
    await screen.findByRole("heading", { level: 1, name: "Nameplate" });
    expect(screen.queryByRole("status", { name: "Loading the product" })).not.toBeInTheDocument();
  });
});

describe("ProductPage when there is no such product", () => {
  it("says so, with a link back to Products, for an id nobody has", async () => {
    renderAs(STAFF, <ProductPage id="a1a1a1a1-0000-4000-8000-0000000000ff" />);
    expect(await screen.findByText("This product doesn't exist or was removed.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Products" })).toHaveAttribute("href", "/catalog");
  });

  it("calls notFound for an id that isn't an id, without asking erp-api", async () => {
    const asked: string[] = [];
    server.events.on("request:start", ({ request }) => {
      const path = new URL(request.url).pathname;
      if (path.startsWith("/catalog/products/")) asked.push(path);
    });
    renderAs(STAFF, <ProductPage id="nameplate" />);
    // Checked on the first render, before the person is even known, so no product is ever asked for.
    expect(navigation.notFound).toHaveBeenCalled();
    expect(asked).toEqual([]);
  });

  it("calls notFound without catalog.read", async () => {
    renderAs(CLERK, <ProductPage id={NAMEPLATE_ID} />);
    await waitFor(() => expect(navigation.notFound).toHaveBeenCalled());
    expect(screen.queryByRole("heading", { level: 1, name: "Nameplate" })).not.toBeInTheDocument();
  });

  it("keeps a failed load with a way to try again", async () => {
    let fail = true;
    // While it fails the answer is a 500; once it stops the request goes on to the fake erp-api.
    server.use(
      http.get(`${FAKE_API_URL}/catalog/products/:id`, () =>
        fail ? HttpResponse.json({ type: "about:blank", title: "Server Error", status: 500 }, { status: 500, headers: { "content-type": "application/problem+json" } }) : undefined,
      ),
    );
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Products" })).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Nameplate" })).toBeInTheDocument();
  });
});

describe("ProductPage without catalog.write", () => {
  it("has no Edit, no Change, no switch and no menu, and says Published and Not published in words", async () => {
    renderAs(PRICING_READER, <ProductPage id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Nameplate" });
    expect(screen.queryByRole("button", { name: /^Edit/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Change/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^More for/ })).not.toBeInTheDocument();
    // Published is still said, as words.
    expect(screen.getAllByText("Published").length).toBeGreaterThan(0);
    // It has no workflow.read either, so the Workflow section isn't there at all.
    expect(screen.queryByRole("region", { name: "Workflow" })).not.toBeInTheDocument();
    expect(region("Sizing and material").getByText("Small 0.8× · Medium 1× · Large 1.25×")).toBeInTheDocument();
  });
});

describe("Sizing and material", () => {
  it("sends a range of 0.5 to 2 and reads it afterwards", async () => {
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Nameplate" });
    await edit("Edit sizing and material");
    const sizing = region("Sizing and material");
    await userEvent.click(sizing.getByRole("radio", { name: "A range" }));
    await userEvent.type(sizing.getByLabelText("From"), "0.5");
    await userEvent.type(sizing.getByLabelText("To"), "2");
    await userEvent.click(sizing.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "PATCH", path: `/catalog/products/${NAMEPLATE_ID}`, body: { sizing: { mode: "range", min: "0.5", max: "2" } } });
    // Only what changed: the material was left alone.
    expect(Object.keys(sent[0]!.body)).toEqual(["sizing"]);
    expect(await sizing.findByText("From 0.5× to 2×")).toBeInTheDocument();
    expect(sizing.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    // Focus goes back to the button that opened the form.
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit sizing and material" })).toHaveFocus());
  });

  it("says a scale typed as 2,5 isn't one, under its field, and sends nothing", async () => {
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Nameplate" });
    await edit("Edit sizing and material");
    const sizing = region("Sizing and material");
    await userEvent.click(sizing.getByRole("radio", { name: "A range" }));
    await userEvent.type(sizing.getByLabelText("From"), "2,5");
    await userEvent.type(sizing.getByLabelText("To"), "3");
    await userEvent.click(sizing.getByRole("button", { name: "Save" }));
    expect(await sizing.findByText(/Use a number from 0.01 to 100 with at most 4 decimals/)).toBeInTheDocument();
    expect(sizing.getByLabelText("From")).toHaveAttribute("aria-invalid", "true");
    expect(sent).toHaveLength(0);
  });

  it("refuses a size name that another size already has, before sending", async () => {
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Nameplate" });
    await edit("Edit sizing and material");
    const sizing = region("Sizing and material");
    // The sizes now are Small, Medium and Large: giving the third one the second's name, in another case, repeats a name.
    await userEvent.clear(sizing.getAllByLabelText("Size name")[2]!);
    await userEvent.type(sizing.getAllByLabelText("Size name")[2]!, "MEDIUM");
    await userEvent.click(sizing.getByRole("button", { name: "Save" }));
    expect(await sizing.findByText("Another size already has this name.")).toBeInTheDocument();
    expect(sizing.getAllByLabelText("Size name")[2]).toHaveAttribute("aria-invalid", "true");
    expect(sent).toHaveLength(0);
  });

  it("asks for a name on a size left without one, before sending", async () => {
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Nameplate" });
    await edit("Edit sizing and material");
    const sizing = region("Sizing and material");
    await userEvent.click(sizing.getByRole("button", { name: "Add size" }));
    await userEvent.click(sizing.getByRole("button", { name: "Save" }));
    expect(await sizing.findByText("Give this size a name.")).toBeInTheDocument();
    expect(sent).toHaveLength(0);
  });

  it("renames a size and sends it with the key it had", async () => {
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Nameplate" });
    await edit("Edit sizing and material");
    const sizing = region("Sizing and material");
    const first = sizing.getAllByLabelText("Size name")[0]!;
    await userEvent.clear(first);
    await userEvent.type(first, "Petite");
    await userEvent.click(sizing.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({
      sizing: {
        mode: "named",
        sizes: [
          { key: "S", name: "Petite", scale: "0.8" },
          { key: "M", name: "Medium", scale: "1" },
          { key: "L", name: "Large", scale: "1.25" },
        ],
      },
    });
    expect(await sizing.findByText("Petite 0.8× · Medium 1× · Large 1.25×")).toBeInTheDocument();
  });

  it("edits named sizes: removes one, adds one, and sends them all", async () => {
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Nameplate" });
    await edit("Edit sizing and material");
    const sizing = region("Sizing and material");
    expect(sizing.getAllByLabelText("Size name")).toHaveLength(3);
    await userEvent.click(sizing.getByRole("button", { name: "Remove size Small" }));
    expect(sizing.getAllByLabelText("Size name")).toHaveLength(2);
    await userEvent.click(sizing.getByRole("button", { name: "Add size" }));
    const names = sizing.getAllByLabelText("Size name");
    expect(names).toHaveLength(3);
    await userEvent.type(names[2]!, "Extra large");
    const scale = sizing.getAllByLabelText("Scale")[2]!;
    await userEvent.clear(scale);
    await userEvent.type(scale, "1.5");
    await userEvent.click(sizing.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({
      sizing: {
        mode: "named",
        sizes: [
          { key: "M", name: "Medium", scale: "1" },
          { key: "L", name: "Large", scale: "1.25" },
          { key: "extra-large", name: "Extra large", scale: "1.5" },
        ],
      },
    });
    expect(await sizing.findByText("Medium 1× · Large 1.25× · Extra large 1.5×")).toBeInTheDocument();
  });

  it("names the assemblies whose parts no longer fit when a size is removed, and keeps the form", async () => {
    // Gift set makes Nameplate at Medium; erp-api refuses a sizing without it, with a 409 in_use naming the assembly.
    expect(fakeState().catalogItems.setParts(GIFT_SET_ID, { parts: [{ product_id: NAMEPLATE_ID, quantity: 1, size: { named: "M" } }] }).ok).toBe(true);
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Nameplate" });
    await edit("Edit sizing and material");
    const sizing = region("Sizing and material");
    await userEvent.click(sizing.getByRole("button", { name: "Remove size Medium" }));
    await userEvent.click(sizing.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(await sizing.findByText("Gift set uses Nameplate at a size this sizing no longer has. Change Gift set's parts first.")).toBeInTheDocument();
    expect(sizing.queryByText(/in_use/)).not.toBeInTheDocument();
    // Still editing, and nothing was saved.
    expect(sizing.getAllByLabelText("Size name")).toHaveLength(2);
    expect(fakeState().catalogItems.product(NAMEPLATE_ID)).toMatchObject({ ok: true, body: { sizing: { mode: "named", sizes: expect.arrayContaining([expect.objectContaining({ key: "M" })]) as unknown } } });
  });

  it("offers at most 20 named sizes", async () => {
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Nameplate" });
    await edit("Edit sizing and material");
    const sizing = region("Sizing and material");
    for (let count = 3; count < 20; count += 1) await userEvent.click(sizing.getByRole("button", { name: "Add size" }));
    expect(sizing.getAllByLabelText("Size name")).toHaveLength(20);
    expect(sizing.getByRole("button", { name: "Add size" })).toBeDisabled();
  });

  it("makes the material always one of the active ones, and reads it afterwards", async () => {
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Nameplate" });
    await edit("Edit sizing and material");
    const sizing = region("Sizing and material");
    await userEvent.click(sizing.getByRole("radio", { name: "Always one material" }));
    await sizing.findByRole("option", { name: "Standard resin" });
    await userEvent.selectOptions(sizing.getByLabelText("Material"), "Standard resin");
    await userEvent.click(sizing.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(Object.keys(sent[0]!.body)).toEqual(["material_id"]);
    expect(sent[0]!.body.material_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await sizing.findByText("Always Standard resin")).toBeInTheDocument();
  });

  it("asks for a material when one is always used but none is picked", async () => {
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Nameplate" });
    await edit("Edit sizing and material");
    const sizing = region("Sizing and material");
    await userEvent.click(sizing.getByRole("radio", { name: "Always one material" }));
    await userEvent.click(sizing.getByRole("button", { name: "Save" }));
    expect(await sizing.findByText("Pick a material.")).toBeInTheDocument();
    expect(sent).toHaveLength(0);
  });

  it("keeps what was typed and shows erp-api's field error under its field", async () => {
    server.use(
      http.patch(`${FAKE_API_URL}/catalog/products/:id`, () =>
        HttpResponse.json(
          { type: "about:blank", title: "Bad Request", status: 400, errors: [{ path: "sizing.max", message: "Too large for this product" }] },
          { status: 400, headers: { "content-type": "application/problem+json" } },
        ),
      ),
    );
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Nameplate" });
    await edit("Edit sizing and material");
    const sizing = region("Sizing and material");
    await userEvent.click(sizing.getByRole("radio", { name: "A range" }));
    await userEvent.type(sizing.getByLabelText("From"), "0.5");
    await userEvent.type(sizing.getByLabelText("To"), "2");
    await userEvent.click(sizing.getByRole("button", { name: "Save" }));
    expect(await sizing.findByText("Too large for this product")).toBeInTheDocument();
    expect(sizing.getByLabelText("To")).toHaveValue("2");
    expect(sizing.getByLabelText("From")).toHaveValue("0.5");
    expect(sizing.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("says a retired material can't be picked, under the material field", async () => {
    server.use(
      http.patch(`${FAKE_API_URL}/catalog/products/:id`, () =>
        HttpResponse.json(
          { type: "about:blank", title: "Conflict", status: 409, code: "material_retired", path: "material_id", detail: "Material is retired" },
          { status: 409, headers: { "content-type": "application/problem+json" } },
        ),
      ),
    );
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Nameplate" });
    await edit("Edit sizing and material");
    const sizing = region("Sizing and material");
    await userEvent.click(sizing.getByRole("radio", { name: "Always one material" }));
    await sizing.findByRole("option", { name: "Standard resin" });
    await userEvent.selectOptions(sizing.getByLabelText("Material"), "Standard resin");
    await userEvent.click(sizing.getByRole("button", { name: "Save" }));
    expect(await sizing.findByText("This material is retired. Pick another.")).toBeInTheDocument();
  });

  it("goes back to what is saved after Cancel, and Save needs a change", async () => {
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Nameplate" });
    await edit("Edit sizing and material");
    let sizing = region("Sizing and material");
    expect(sizing.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.click(sizing.getByRole("radio", { name: "Not sized" }));
    expect(sizing.getByRole("button", { name: "Save" })).toBeEnabled();
    await userEvent.click(sizing.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Edit sizing and material" })).toHaveFocus();
    sizing = region("Sizing and material");
    expect(sizing.getByText("Small 0.8× · Medium 1× · Large 1.25×")).toBeInTheDocument();
    await edit("Edit sizing and material");
    expect(region("Sizing and material").getByRole("radio", { name: "Named sizes" })).toBeChecked();
    expect(sent).toHaveLength(0);
  });
});

describe("Layout", () => {
  // jsdom applies no stylesheet, so what is checked is the structure the classes act on; the sizes are for the Playwright run.
  it("puts the sections and the Try it ticket in one grid: the ticket is a 380px column from 1280px and last below that", async () => {
    setScreenWidth(1280);
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Nameplate" });
    const aside = screen.getByRole("complementary", { name: "Try it" });
    const sections = screen.getByRole("region", { name: "Sizing and material" }).parentElement!;
    const wrapper = sections.parentElement!;
    expect(wrapper).toBe(aside.parentElement);
    expect(wrapper).toHaveClass("xl:grid-cols-[minmax(0,1fr)_380px]");
    // The sections keep two columns from 768px, one while the ticket sits beside them, two again from 1536px.
    expect(sections).toHaveClass("md:grid-cols-2", "xl:grid-cols-1", "2xl:grid-cols-2");
    // The ticket comes after the sections in the page, so on a phone or a tablet it is the last thing.
    expect(wrapper.lastElementChild).toBe(aside);
  });
});
