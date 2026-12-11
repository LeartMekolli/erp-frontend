import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { problemResponse, recordProductChanges, type SentChange } from "../../../../test/catalog-requests";
import { CAST_CATEGORY_ID, CAST_RING_ID, DRAFT_PRODUCT_ID, GIFT_SET_ID, LUNA_LOGO_ID, NAMEPLATE_ID, OLD_BADGE_ID, PRINTED_CATEGORY_ID } from "../../../../test/fake-erp-api/catalog-items";
import { CATALOG_EDITOR, FAKE_API_URL, LUNA_ID, STAFF } from "../../../../test/fake-erp-api/seed";
import { fakeState } from "../../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../../test/media";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";

import { ProductPage } from "./product-page";

const navigation = vi.hoisted(() => ({ push: vi.fn(), notFound: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: vi.fn() }),
  usePathname: () => "/catalog/product",
  notFound: navigation.notFound,
}));

/** The changes sent to products and their workflows. */
const sent: SentChange[] = [];

beforeEach(() => {
  setScreenWidth(1280);
  navigation.push.mockReset();
  recordProductChanges(sent);
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.unstubAllGlobals();
});

const heading = (name: string) => screen.findByRole("heading", { level: 1, name });

/** Opens the More menu of the product on the page and picks an item. */
async function pick(product: string, item: string) {
  await userEvent.click(await screen.findByRole("button", { name: `More for ${product}` }));
  await userEvent.click(await screen.findByRole("menuitem", { name: item }));
}

describe("The Published switch", () => {
  it("publishes a product that isn't, and says so in words", async () => {
    renderAs(STAFF, <ProductPage id={DRAFT_PRODUCT_ID} />);
    await heading("Desk tidy");
    const published = screen.getByRole("switch", { name: "Published" });
    expect(published).not.toBeChecked();
    expect(published).toHaveTextContent("Not published");
    await userEvent.click(published);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "PATCH", path: `/catalog/products/${DRAFT_PRODUCT_ID}`, body: { published: true } });
    expect(Object.keys(sent[0]!.body)).toEqual(["published"]);
    await waitFor(() => expect(screen.getByRole("switch", { name: "Published" })).toBeChecked());
    expect(screen.getByRole("switch", { name: "Published" })).toHaveTextContent(/^Published$/);
  });

  it("says what erp-api refused, and leaves the switch as it was", async () => {
    server.use(http.patch(`${FAKE_API_URL}/catalog/products/:id`, () => problemResponse(500, { detail: "Something broke" })));
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await heading("Nameplate");
    await userEvent.click(screen.getByRole("switch", { name: "Published" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Something broke");
    expect(screen.getByRole("switch", { name: "Published" })).toBeChecked();
  });
});

describe("The More menu", () => {
  it("offers Rename, Change category, Who sees it and Retire", async () => {
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await heading("Nameplate");
    await userEvent.click(screen.getByRole("button", { name: "More for Nameplate" }));
    const items = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
    expect(items).toEqual(["Rename", "Change category", "Who sees it", "Retire"]);
  });

  it("leaves out Who sees it for a product made of parts", async () => {
    renderAs(STAFF, <ProductPage id={GIFT_SET_ID} />);
    await heading("Gift set");
    await userEvent.click(screen.getByRole("button", { name: "More for Gift set" }));
    const items = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
    expect(items).toEqual(["Rename", "Change category", "Retire"]);
  });

  it("leaves out Who sees it without customer.read, and the meta line still names the customer", async () => {
    renderAs(CATALOG_EDITOR, <ProductPage id={LUNA_LOGO_ID} />);
    await heading("Luna logo stand");
    expect(screen.getByText("Our model · Printed parts · Only for Luna Jewels")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "More for Luna logo stand" }));
    const items = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
    expect(items).toEqual(["Rename", "Change category", "Retire"]);
  });
});

describe("Rename", () => {
  it("renames the product and shows the new name as the heading", async () => {
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await heading("Nameplate");
    await pick("Nameplate", "Rename");
    const dialog = within(await screen.findByRole("dialog", { name: "Rename Nameplate" }));
    const name = dialog.getByLabelText("Name");
    await userEvent.clear(name);
    await userEvent.type(name, "Door plate");
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "PATCH", body: { name: "Door plate" } });
    expect(await heading("Door plate")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // Focus returns to the menu's button, which opened it.
    await waitFor(() => expect(screen.getByRole("button", { name: "More for Door plate" })).toHaveFocus());
  });

  it("says a name another product has, with a way to open that product", async () => {
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await heading("Nameplate");
    await pick("Nameplate", "Rename");
    const dialog = within(await screen.findByRole("dialog", { name: "Rename Nameplate" }));
    const name = dialog.getByLabelText("Name");
    await userEvent.clear(name);
    await userEvent.type(name, "Gift set");
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    expect(await dialog.findByText("Gift set already exists.")).toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Open Gift set" }));
    expect(navigation.push).toHaveBeenCalledWith(`/catalog/${GIFT_SET_ID}`);
  });
});

describe("Change category", () => {
  it("says where the product's workflow comes from, then moves it", async () => {
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await heading("Nameplate");
    await pick("Nameplate", "Change category");
    const dialog = within(await screen.findByRole("dialog", { name: "Change category" }));
    await dialog.findByRole("option", { name: "Cast metal parts" });
    // The category it is in isn't offered.
    expect(dialog.queryByRole("option", { name: "Printed parts" })).not.toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Change category" })).toBeDisabled();
    await userEvent.selectOptions(dialog.getByLabelText("Category"), "Cast metal parts");
    expect(dialog.getByText("Nameplate moves to the workflow of Cast metal parts.")).toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Change category" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "PATCH", body: { category_id: CAST_CATEGORY_ID } });
    expect(Object.keys(sent[0]!.body)).toEqual(["category_id"]);
    expect(await screen.findByText("Our model · Cast metal parts · Shared")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says a category with no workflow leaves the product with none", async () => {
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await heading("Nameplate");
    await pick("Nameplate", "Change category");
    const dialog = within(await screen.findByRole("dialog", { name: "Change category" }));
    await dialog.findByRole("option", { name: "Assemblies" });
    await userEvent.selectOptions(dialog.getByLabelText("Category"), "Assemblies");
    expect(dialog.getByText("Assemblies has no workflow, so Nameplate will have none unless it has its own.")).toBeInTheDocument();
  });

  it("says a product with its own workflow keeps it", async () => {
    renderAs(STAFF, <ProductPage id={LUNA_LOGO_ID} />);
    await heading("Luna logo stand");
    await pick("Luna logo stand", "Change category");
    const dialog = within(await screen.findByRole("dialog", { name: "Change category" }));
    await dialog.findByRole("option", { name: "Cast metal parts" });
    await userEvent.selectOptions(dialog.getByLabelText("Category"), "Cast metal parts");
    expect(dialog.getByText("Luna logo stand keeps its own workflow.")).toBeInTheDocument();
  });

  it("names the measures a model lacks and the category, from the refusal's own members, never erp-api's message", async () => {
    server.use(
      http.patch(`${FAKE_API_URL}/catalog/products/:id`, () =>
        problemResponse(409, {
          code: "file_measure_missing",
          detail: "The file version lacks the measures the category requires: bounding_box_z",
          measures: ["bounding_box_z"],
          category: { id: CAST_CATEGORY_ID, name: "Cast metal parts" },
        }),
      ),
    );
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await heading("Nameplate");
    await pick("Nameplate", "Change category");
    const dialog = within(await screen.findByRole("dialog", { name: "Change category" }));
    await dialog.findByRole("option", { name: "Cast metal parts" });
    await userEvent.selectOptions(dialog.getByLabelText("Category"), "Cast metal parts");
    await userEvent.click(dialog.getByRole("button", { name: "Change category" }));
    expect(await dialog.findByText("Nameplate's model can't move to Cast metal parts. It has no size across (z), which Cast metal parts needs.")).toBeInTheDocument();
    expect(screen.queryByText(/bounding_box_z/)).not.toBeInTheDocument();
    // The choice stays, and so does the product's category.
    expect(dialog.getByLabelText("Category")).toHaveValue(CAST_CATEGORY_ID);
    expect(screen.getByText("Our model · Printed parts · Shared")).toBeInTheDocument();
  });

  it("says a model lacks a measure without naming it when the refusal carries none", async () => {
    server.use(http.patch(`${FAKE_API_URL}/catalog/products/:id`, () => problemResponse(409, { code: "file_measure_missing", detail: "The file version lacks the measures the category requires" })));
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await heading("Nameplate");
    await pick("Nameplate", "Change category");
    const dialog = within(await screen.findByRole("dialog", { name: "Change category" }));
    await dialog.findByRole("option", { name: "Cast metal parts" });
    await userEvent.selectOptions(dialog.getByLabelText("Category"), "Cast metal parts");
    await userEvent.click(dialog.getByRole("button", { name: "Change category" }));
    expect(await dialog.findByText("Nameplate's model doesn't have every measure Cast metal parts needs, so it can't move there.")).toBeInTheDocument();
  });

  it("says a move that changes what customers are charged needs someone who can change prices, naming the steps", async () => {
    // The refusal erp-api sends when Cast ring's move to Printed parts changes the priced steps and the person can't change prices.
    server.use(http.patch(`${FAKE_API_URL}/catalog/products/:id`, () => problemResponse(403, { code: "pricing_permission_required", detail: "Changing what customers are charged needs pricing.write", steps: ["finish", "print"] })));
    renderAs(STAFF, <ProductPage id={CAST_RING_ID} />);
    await heading("Cast ring");
    await pick("Cast ring", "Change category");
    const dialog = within(await screen.findByRole("dialog", { name: "Change category" }));
    await dialog.findByRole("option", { name: "Printed parts" });
    await userEvent.selectOptions(dialog.getByLabelText("Category"), "Printed parts");
    await userEvent.click(dialog.getByRole("button", { name: "Change category" }));
    expect(await dialog.findByText("Saving this changes what customers are charged for Finish and Print, which needs permission to edit pricing.")).toBeInTheDocument();
    expect(screen.queryByText(/pricing\.write/)).not.toBeInTheDocument();
    // The choice stays, and so does the product's category.
    expect(dialog.getByLabelText("Category")).toHaveValue(PRINTED_CATEGORY_ID);
  });

  it("is refused by the fake as erp-api refuses someone without pricing.write: the steps are named once the workflows can be read, else 'a priced step'", async () => {
    renderAs(CATALOG_EDITOR, <ProductPage id={CAST_RING_ID} />);
    await heading("Cast ring");
    await pick("Cast ring", "Change category");
    const dialog = within(await screen.findByRole("dialog", { name: "Change category" }));
    await dialog.findByRole("option", { name: "Printed parts" });
    await userEvent.selectOptions(dialog.getByLabelText("Category"), "Printed parts");
    await userEvent.click(dialog.getByRole("button", { name: "Change category" }));
    expect(await dialog.findByText(/Saving this changes what customers are charged for .*, which needs permission to edit pricing\./)).toBeInTheDocument();
    expect(screen.getByText("Customer's model · Cast metal parts · Shared")).toBeInTheDocument();
  });

  it("says a retired category can't be picked, under the field", async () => {
    server.use(http.patch(`${FAKE_API_URL}/catalog/products/:id`, () => problemResponse(409, { code: "category_retired", path: "category_id", detail: "Category is retired" })));
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await heading("Nameplate");
    await pick("Nameplate", "Change category");
    const dialog = within(await screen.findByRole("dialog", { name: "Change category" }));
    await dialog.findByRole("option", { name: "Cast metal parts" });
    await userEvent.selectOptions(dialog.getByLabelText("Category"), "Cast metal parts");
    await userEvent.click(dialog.getByRole("button", { name: "Change category" }));
    expect(await dialog.findByText("Cast metal parts is retired. Pick another category.")).toBeInTheDocument();
  });

  it("sends nothing on Cancel, and focus goes back to More", async () => {
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await heading("Nameplate");
    await pick("Nameplate", "Change category");
    const dialog = within(await screen.findByRole("dialog", { name: "Change category" }));
    await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sent).toHaveLength(0);
    await waitFor(() => expect(screen.getByRole("button", { name: "More for Nameplate" })).toHaveFocus());
  });
});

/** Makes Cast ring Luna's own in the fake erp-api, before the page is shown. It has no design file of its own to stop that. */
function makeCastRingLunas(): void {
  const made = fakeState().catalogItems.updateProduct(CAST_RING_ID, { customer_id: LUNA_ID }, []);
  if (!made.ok) throw new Error("Cast ring wasn't made Luna's");
}

describe("Who sees it", () => {
  it("finds a customer by name and makes the product theirs alone", async () => {
    renderAs(STAFF, <ProductPage id={CAST_RING_ID} />);
    await heading("Cast ring");
    await pick("Cast ring", "Who sees it");
    const dialog = within(await screen.findByRole("dialog", { name: "Who sees it" }));
    expect(dialog.getByRole("radio", { name: "Shared" })).toBeChecked();
    expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.click(dialog.getByRole("radio", { name: "Only for one customer" }));
    // Only for one customer, but none picked yet: nothing to save.
    expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.type(dialog.getByLabelText("Customer"), "Luna");
    await userEvent.click(await dialog.findByRole("button", { name: "Luna Jewels" }));
    expect(dialog.getByText("Luna Jewels")).toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "PATCH", body: { customer_id: LUNA_ID } });
    expect(Object.keys(sent[0]!.body)).toEqual(["customer_id"]);
    expect(await screen.findByText("Customer's model · Cast metal parts · Only for Luna Jewels")).toBeInTheDocument();
  });

  it("makes a private product shared again with null", async () => {
    makeCastRingLunas();
    renderAs(STAFF, <ProductPage id={CAST_RING_ID} />);
    await heading("Cast ring");
    await pick("Cast ring", "Who sees it");
    const dialog = within(await screen.findByRole("dialog", { name: "Who sees it" }));
    expect(dialog.getByRole("radio", { name: "Only for one customer" })).toBeChecked();
    expect(dialog.getByText("Luna Jewels")).toBeInTheDocument();
    await userEvent.click(dialog.getByRole("radio", { name: "Shared" }));
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({ customer_id: null });
    expect(await screen.findByText("Customer's model · Cast metal parts · Shared")).toBeInTheDocument();
  });

  it("says a model that is the customer's own must be changed first, without erp-api's sentence", async () => {
    // The fake refuses as erp-api does: Luna's own design file stays on Luna's products, with a 409 `file_other_customer`.
    renderAs(STAFF, <ProductPage id={LUNA_LOGO_ID} />);
    await heading("Luna logo stand");
    await pick("Luna logo stand", "Who sees it");
    const dialog = within(await screen.findByRole("dialog", { name: "Who sees it" }));
    await userEvent.click(dialog.getByRole("radio", { name: "Shared" }));
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    expect(await dialog.findByText("Luna logo stand carries a customer's own model; pin another model before changing who sees it.")).toBeInTheDocument();
    expect(screen.queryByText(/pin another file/)).not.toBeInTheDocument();
  });
});

describe("Retire and Bring back", () => {
  it("lists what still uses the product when erp-api refuses, and changes nothing", async () => {
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await heading("Nameplate");
    await pick("Nameplate", "Retire");
    const ask = within(await screen.findByRole("dialog", { name: "Retire Nameplate?" }));
    await userEvent.click(ask.getByRole("button", { name: "Retire" }));
    const refused = within(await screen.findByRole("dialog", { name: "Nameplate is still used, so it can't be retired:" }));
    expect(refused.getByText("Made of parts: Gift set")).toBeInTheDocument();
    await userEvent.click(refused.getByRole("button", { name: "Got it" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("switch", { name: "Published" })).toBeInTheDocument();
    expect(screen.queryByText("Retired")).not.toBeInTheDocument();
  });

  it("retires a product nothing uses, and then offers Bring back", async () => {
    renderAs(STAFF, <ProductPage id={DRAFT_PRODUCT_ID} />);
    await heading("Desk tidy");
    await pick("Desk tidy", "Retire");
    const ask = within(await screen.findByRole("dialog", { name: "Retire Desk tidy?" }));
    await userEvent.click(ask.getByRole("button", { name: "Retire" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "PATCH", body: { active: false } });
    expect(Object.keys(sent[0]!.body)).toEqual(["active"]);
    // Said in the header and in Details, as a word.
    expect(await screen.findAllByText("Retired")).toHaveLength(2);
    // A retired product has no switch to publish it.
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "More for Desk tidy" }));
    expect(await screen.findByRole("menuitem", { name: "Bring back" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Retire" })).not.toBeInTheDocument();
  });

  it("brings a retired product back", async () => {
    renderAs(STAFF, <ProductPage id={OLD_BADGE_ID} />);
    await heading("Old badge");
    expect(screen.getAllByText("Retired")).toHaveLength(2);
    await pick("Old badge", "Bring back");
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "PATCH", body: { active: true } });
    expect(await screen.findByRole("switch", { name: "Published" })).toBeInTheDocument();
  });

  it("says in words what stops a product coming back", async () => {
    server.use(http.patch(`${FAKE_API_URL}/catalog/products/:id`, () => problemResponse(409, { code: "category_retired", path: "category_id", detail: "Category is retired" })));
    renderAs(STAFF, <ProductPage id={OLD_BADGE_ID} />);
    await heading("Old badge");
    await pick("Old badge", "Bring back");
    expect(await screen.findByRole("alert")).toHaveTextContent("Old badge can't come back yet: its category is retired. Bring that back or change it first.");
    expect(screen.getAllByText("Retired")).toHaveLength(2);
  });
});
