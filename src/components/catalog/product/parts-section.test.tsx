import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { problemResponse, recordProductChanges, type SentChange } from "../../../../test/catalog-requests";
import { DRAFT_PRODUCT_ID, GIFT_SET_ID, NAMEPLATE_ID } from "../../../../test/fake-erp-api/catalog-items";
import { FAKE_API_URL, PRICING_READER, STAFF } from "../../../../test/fake-erp-api/seed";
import { fakeState } from "../../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../../test/media";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";

import { ProductPage } from "./product-page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/catalog/product",
  notFound: vi.fn(),
}));

/** The changes sent to products. */
const sent: SentChange[] = [];

beforeEach(() => {
  setScreenWidth(1280);
  recordProductChanges(sent);
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.unstubAllGlobals();
});

const parts = () => within(screen.getByRole("region", { name: "Parts" }));
/** One part's row in the edit form, by its legend ("Part 1"). */
const part = (position: number) => within(parts().getByRole("group", { name: `Part ${position}` }));

async function open(id: string, user = STAFF) {
  renderAs(user, <ProductPage id={id} />);
  await screen.findByRole("heading", { level: 1 });
}

async function startEditing() {
  await userEvent.click(await parts().findByRole("button", { name: "Edit parts" }));
  // The picker's products come once the form is open.
  await waitFor(() => expect(part(1).getByLabelText("Part")).toHaveValue(NAMEPLATE_ID));
}

/** Gives Desk tidy (a shared ready-made product) a range of scales. */
function sizeDeskTidyAsRange() {
  const changed = fakeState().catalogItems.updateProduct(DRAFT_PRODUCT_ID, { sizing: { mode: "range", min: "0.5", max: "2" } }, []);
  if (!changed.ok) throw new Error("Desk tidy wasn't given a range");
}

describe("Parts at rest", () => {
  it("reads quantity, part and size for each part", async () => {
    await open(GIFT_SET_ID);
    expect(await parts().findByText("2 × Nameplate, as it is")).toBeInTheDocument();
  });

  it("is only there for a product made of parts, and Gift set has no Model or Sizing", async () => {
    await open(GIFT_SET_ID);
    expect(screen.queryByRole("region", { name: "Model" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Sizing and material" })).not.toBeInTheDocument();
  });

  it("is not on a ready-made product", async () => {
    await open(NAMEPLATE_ID);
    expect(screen.queryByRole("region", { name: "Parts" })).not.toBeInTheDocument();
  });

  it("says a named size by its label and a scale as at {scale}×", async () => {
    sizeDeskTidyAsRange();
    fakeState().catalogItems.setParts(GIFT_SET_ID, {
      parts: [
        { product_id: NAMEPLATE_ID, quantity: 1, size: { named: "L" } },
        { product_id: DRAFT_PRODUCT_ID, quantity: 4, size: { scale: "1.5" } },
      ],
    });
    await open(GIFT_SET_ID);
    expect(await parts().findByText("1 × Nameplate, Large")).toBeInTheDocument();
    expect(parts().getByText("4 × Desk tidy, at 1.5×")).toBeInTheDocument();
  });

  it("has no Edit without catalog.write", async () => {
    await open(GIFT_SET_ID, PRICING_READER);
    expect(await parts().findByText("2 × Nameplate, as it is")).toBeInTheDocument();
    expect(parts().queryByRole("button", { name: "Edit parts" })).not.toBeInTheDocument();
  });
});

describe("Parts edit", () => {
  it("lists the shared ready-made products by name, and a size picker that fits the part", async () => {
    await open(GIFT_SET_ID);
    await startEditing();
    const picker = part(1).getByLabelText("Part");
    expect(within(picker).getAllByRole("option").map((one) => one.textContent)).toEqual(["Pick a product", "Desk tidy", "Nameplate"]);
    // Nameplate has named sizes.
    const size = part(1).getByLabelText("Size");
    expect(within(size).getAllByRole("option").map((one) => one.textContent)).toEqual(["As it is", "Small", "Medium", "Large"]);
    expect(part(1).getByLabelText("Quantity")).toHaveValue("2");
  });

  it("sends the new quantity: a PUT with the rows", async () => {
    await open(GIFT_SET_ID);
    await startEditing();
    const quantity = part(1).getByLabelText("Quantity");
    await userEvent.clear(quantity);
    await userEvent.type(quantity, "3");
    await userEvent.click(parts().getByRole("button", { name: "Save" }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "PUT", path: `/catalog/products/${GIFT_SET_ID}/parts` });
    expect(sent[0]!.body).toEqual({ parts: [{ product_id: NAMEPLATE_ID, quantity: 3 }] });
    expect(await parts().findByText("3 × Nameplate, as it is")).toBeInTheDocument();
  });

  it("sends a named size as { named }", async () => {
    await open(GIFT_SET_ID);
    await startEditing();
    await userEvent.selectOptions(part(1).getByLabelText("Size"), "Medium");
    await userEvent.click(parts().getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({ parts: [{ product_id: NAMEPLATE_ID, quantity: 2, size: { named: "M" } }] });
    expect(await parts().findByText("2 × Nameplate, Medium")).toBeInTheDocument();
  });

  it("adds a part, leaves out a product another row has, and sends both rows", async () => {
    await open(GIFT_SET_ID);
    await startEditing();
    await userEvent.click(parts().getByRole("button", { name: "Add part" }));
    const picker = part(2).getByLabelText("Part");
    expect(within(picker).getAllByRole("option").map((one) => one.textContent)).toEqual(["Pick a product", "Desk tidy"]);
    await userEvent.selectOptions(picker, "Desk tidy");
    // Desk tidy comes in one size, so there is no size picker.
    expect(part(2).queryByLabelText("Size")).not.toBeInTheDocument();
    expect(part(2).queryByLabelText("Scale")).not.toBeInTheDocument();
    await userEvent.click(parts().getByRole("button", { name: "Save" }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({
      parts: [
        { product_id: NAMEPLATE_ID, quantity: 2 },
        { product_id: DRAFT_PRODUCT_ID, quantity: 1 },
      ],
    });
  });

  it("asks for a scale inside the part's range, and sends it as { scale }", async () => {
    sizeDeskTidyAsRange();
    await open(GIFT_SET_ID);
    await startEditing();
    await userEvent.click(parts().getByRole("button", { name: "Add part" }));
    await userEvent.selectOptions(part(2).getByLabelText("Part"), "Desk tidy");
    const scale = part(2).getByLabelText("Scale");
    expect(scale).toHaveAttribute("placeholder", "As it is");
    expect(part(2).getByText("Leave empty for as it is. From 0.5× to 2×.")).toBeInTheDocument();

    await userEvent.type(scale, "3");
    await userEvent.click(parts().getByRole("button", { name: "Save" }));
    expect(await part(2).findByText("Use a scale from 0.5 to 2.")).toBeInTheDocument();
    expect(sent).toHaveLength(0);

    await userEvent.clear(scale);
    await userEvent.type(scale, "1.5");
    await userEvent.click(parts().getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({
      parts: [
        { product_id: NAMEPLATE_ID, quantity: 2 },
        { product_id: DRAFT_PRODUCT_ID, quantity: 1, size: { scale: "1.5" } },
      ],
    });
  });

  it("says what is wrong under its field, and sends nothing", async () => {
    await open(GIFT_SET_ID);
    await startEditing();
    const quantity = part(1).getByLabelText("Quantity");
    await userEvent.clear(quantity);
    await userEvent.type(quantity, "0");
    await userEvent.click(parts().getByRole("button", { name: "Add part" }));
    await userEvent.click(parts().getByRole("button", { name: "Save" }));
    expect(await part(1).findByText("A whole number from 1 to 100.")).toBeInTheDocument();
    expect(part(2).getByText("Pick a product.")).toBeInTheDocument();
    expect(sent).toHaveLength(0);
  });

  it("needs at least one part", async () => {
    await open(GIFT_SET_ID);
    await startEditing();
    await userEvent.click(parts().getByRole("button", { name: "Remove part 1" }));
    await userEvent.click(parts().getByRole("button", { name: "Save" }));
    expect(await parts().findByText("Add at least one part.")).toBeInTheDocument();
    expect(sent).toHaveLength(0);
  });

  it("stops adding at 20 parts", async () => {
    await open(GIFT_SET_ID);
    await startEditing();
    const add = parts().getByRole("button", { name: "Add part" });
    for (let count = 1; count < 20; count += 1) await userEvent.click(add);
    expect(add).toBeDisabled();
    expect(parts().getAllByRole("group", { name: /^Part \d+$/ })).toHaveLength(20);
  });

  it("puts erp-api's field error under its row", async () => {
    server.use(
      http.put(`${FAKE_API_URL}/catalog/products/:id/parts`, () =>
        problemResponse(400, { errors: [{ path: "parts.0.quantity", message: "must be a whole number from 1 to 100" }] }),
      ),
    );
    await open(GIFT_SET_ID);
    await startEditing();
    await userEvent.type(part(1).getByLabelText("Quantity"), "0");
    await userEvent.click(parts().getByRole("button", { name: "Save" }));
    expect(await part(1).findByText("must be a whole number from 1 to 100")).toBeInTheDocument();
  });

  it("says {name} is retired. under the row for a 409 product_retired", async () => {
    server.use(
      http.put(`${FAKE_API_URL}/catalog/products/:id/parts`, () =>
        problemResponse(409, { code: "product_retired", path: "parts.0.product_id", detail: "Product is retired" }),
      ),
    );
    await open(GIFT_SET_ID);
    await startEditing();
    await userEvent.type(part(1).getByLabelText("Quantity"), "5");
    await userEvent.click(parts().getByRole("button", { name: "Save" }));
    expect(await part(1).findByText("Nameplate is retired.")).toBeInTheDocument();
    expect(parts().queryByText("Product is retired")).not.toBeInTheDocument();
  });

  it("shows a placeholder while the products load, never an id", async () => {
    server.use(http.get(`${FAKE_API_URL}/catalog/products`, () => new Promise<Response>(() => {})));
    await open(GIFT_SET_ID);
    await userEvent.click(await parts().findByRole("button", { name: "Edit parts" }));
    expect(parts().getByRole("status", { name: "Loading the products" })).toBeInTheDocument();
    expect(parts().queryByText(new RegExp(NAMEPLATE_ID))).not.toBeInTheDocument();
    expect(parts().getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("keeps a failed load of the products inside the section, with Try again", async () => {
    let fail = true;
    server.use(http.get(`${FAKE_API_URL}/catalog/products`, () => (fail ? problemResponse(500, { title: "Server Error" }) : undefined)));
    await open(GIFT_SET_ID);
    await userEvent.click(await parts().findByRole("button", { name: "Edit parts" }));
    expect(await parts().findByRole("button", { name: "Try again" })).toBeInTheDocument();
    fail = false;
    await userEvent.click(parts().getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(part(1).getByLabelText("Part")).toHaveValue(NAMEPLATE_ID));
  });
});
