import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { problemResponse, recordProductChanges, type SentChange } from "../../../../test/catalog-requests";
import { CAST_RING_ID, GIFT_SET_ID, materialId, NAMEPLATE_ID } from "../../../../test/fake-erp-api/catalog-items";
import { FAKE_API_URL, ORDER_TAKER, PRICING_READER, STAFF } from "../../../../test/fake-erp-api/seed";
import { fakeState } from "../../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../../test/media";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";
import { REAL_UPLOAD, REAL_UPLOAD_TEST_MS, settle } from "../../../../test/wait";

import { useMe } from "@/components/session/session-gate";
import type { CheckBody, PreviewBody } from "@/lib/api/schema-types";
import { useProduct } from "@/lib/catalog/queries";

import { productAccessOf } from "./access";
import { OptionsSection } from "./options-section";
import { ProductPage } from "./product-page";
import { SectionsProvider } from "./section";
import { TryItTicket } from "./try-it-ticket";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/catalog/product",
  notFound: vi.fn(),
}));

/** The changes sent to products. Trying a configuration is not one. */
const sent: SentChange[] = [];
/** What Try it asked, in order. */
const checks: CheckBody[] = [];
const previews: PreviewBody[] = [];

beforeEach(() => {
  setScreenWidth(1280);
  recordProductChanges(sent);
  checks.length = 0;
  previews.length = 0;
  server.events.on("request:start", ({ request }) => {
    if (request.method !== "POST") return;
    const path = new URL(request.url).pathname;
    if (path.endsWith("/check")) void request.clone().json().then((body: CheckBody) => checks.push(body));
    if (path === "/pricing/quotes/preview") void request.clone().json().then((body: PreviewBody) => previews.push(body));
  });
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const ticket = () => within(screen.getByRole("complementary", { name: "Try it" }));
const found = () => screen.getByRole("group", { name: "What Try it found" });
const ring = () => new File(["solid ring"], "ring.stl", { type: "model/stl" });

/** The Total row of the price on screen. */
const totalRow = () => within(ticket().getByRole("list", { name: "Totals" })).getByText("Total").closest("li") as HTMLElement;

/** The Total row, once a price has come. */
async function total() {
  await ticket().findByRole("list", { name: "Totals" });
  return totalRow();
}

/**
 * The ticket as the product page gives it, and the Options section beside it when asked, so a test can change the product under it.
 * Most tests hand it a delay of nothing: they aren't about the wait, which would otherwise be 400 ms inside each of their waits.
 */
function Ticket({ id, delayMs, withOptions = false }: { id: string; delayMs?: number; withOptions?: boolean }) {
  const { data: me } = useMe();
  const query = useProduct(id);
  if (!me || !query.data) return null;
  const access = productAccessOf(me);
  return (
    <SectionsProvider>
      <h1>{query.data.name}</h1>
      {withOptions && <OptionsSection product={query.data} canWrite={access.write} />}
      <aside aria-label="Try it">
        <TryItTicket product={query.data} access={access} delayMs={delayMs} />
      </aside>
    </SectionsProvider>
  );
}

async function open(id: string, user = STAFF, options: { delayMs?: number; withOptions?: boolean } = {}) {
  renderAs(user, <Ticket id={id} delayMs={options.delayMs ?? 0} withOptions={options.withOptions} />);
  await screen.findByRole("heading", { level: 1 });
}

/**
 * A held answer: the preview for any body `holds` says yes to waits until `release` is called; every other goes straight to the fake
 * erp-api. `answered` is settled once the held one has really been answered, so a test can look at what a late answer did.
 */
function holdPreview(holds: (body: PreviewBody) => boolean) {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let answer = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  const held = new Set<string>();
  server.events.on("response:mocked", ({ requestId }) => {
    if (held.has(requestId)) answer();
  });
  server.use(
    http.post(`${FAKE_API_URL}/pricing/quotes/preview`, async ({ request, requestId }) => {
      const body = (await request.clone().json()) as PreviewBody;
      if (holds(body)) {
        held.add(requestId);
        await gate;
      }
      return undefined;
    }),
  );
  return { release, answered };
}

describe("The ticket on the page", () => {
  it("is the one complementary landmark, named Try it, after the sections, with its heading and two fixed lines", async () => {
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.getAllByRole("complementary")).toHaveLength(1);
    const aside = screen.getByRole("complementary", { name: "Try it" });
    expect(within(aside).getByRole("heading", { level: 2, name: "Try it" })).toBeInTheDocument();
    expect(within(aside).getByText(/Base price: no customer discount or faster delivery\./)).toBeInTheDocument();
    expect(within(aside).getByText(/Trying doesn't save a quote\./)).toBeInTheDocument();
    const details = screen.getByRole("region", { name: "Details" });
    expect(details.compareDocumentPosition(aside) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("Trying Nameplate", () => {
  it("starts at the medium size and says it works, with what was measured and the total", async () => {
    await open(NAMEPLATE_ID);
    expect(await ticket().findByText("This works")).toBeInTheDocument();
    expect(ticket().getByRole("combobox", { name: "Size" })).toHaveValue("M");
    expect(await ticket().findByText(/^Medium · /)).toBeInTheDocument();
    expect(await total()).toHaveTextContent("€13.00");
    expect(checks[0]).toEqual({ options: { print_material: "resin_standard" }, size: { named: "M" } });
    expect(previews[0]).toEqual(expect.objectContaining({ product_id: NAMEPLATE_ID, quantity: 1, size: { named: "M" } }));
    expect(previews[0]).not.toHaveProperty("customer_id");
  });

  it("asks again when PLA is picked, keeps the last answer dimmed and busy until the new one comes, and changes nothing", async () => {
    // The answer for PLA is held until the dimmed state has been seen; every other goes straight to the fake erp-api.
    const { release } = holdPreview((body) => body.options?.print_material === "pla");
    await open(NAMEPLATE_ID);
    expect(await total()).toHaveTextContent("€13.00");

    await userEvent.selectOptions(ticket().getByRole("combobox", { name: "Material" }), "PLA");
    // The picks changed and the answer for them hasn't come: the old one stays, dimmed.
    expect(found()).toHaveAttribute("aria-busy", "true");
    expect(found()).toHaveClass("opacity-60");
    expect(totalRow()).toHaveTextContent("€13.00");

    release();
    await waitFor(() => expect(totalRow()).toHaveTextContent("€11.00"));
    await waitFor(() => expect(found()).not.toHaveAttribute("aria-busy", "true"));
    expect(found()).not.toHaveClass("opacity-60");
    expect(previews.map((body) => body.options?.print_material)).toEqual(["resin_standard", "pla"]);
    expect(sent).toEqual([]);
  });

  it("shows the answer for the latest picks when an older one comes late", async () => {
    // The answer for Standard resin is held; any other goes straight to the fake erp-api.
    const { release, answered } = holdPreview((body) => body.options?.print_material === "resin_standard");
    await open(NAMEPLATE_ID);
    await waitFor(() => expect(previews).toHaveLength(1));

    await userEvent.selectOptions(ticket().getByRole("combobox", { name: "Material" }), "PLA");
    expect(await total()).toHaveTextContent("€11.00");
    await waitFor(() => expect(found()).not.toHaveAttribute("aria-busy", "true"));

    release();
    // The late answer has really come; it must not have taken the place of the latest picks'.
    await answered;
    await settle();
    expect(await total()).toHaveTextContent("€11.00");
    expect(ticket().getByRole("combobox", { name: "Material" })).toHaveDisplayValue("PLA");
    expect(found()).not.toHaveClass("opacity-60");
  });

  it("says a quantity that isn't a whole number can't be sent, in the new order page's words, and keeps the last answer dimmed", async () => {
    await open(NAMEPLATE_ID);
    expect(await total()).toHaveTextContent("€13.00");
    const quantity = ticket().getByRole("textbox", { name: "Quantity" });
    await userEvent.clear(quantity);
    await userEvent.type(quantity, "0");
    expect(ticket().getByText("Enter a whole number from 1 to 1,000,000.")).toBeInTheDocument();
    expect(quantity).toHaveAttribute("aria-invalid", "true");
    await waitFor(() => expect(found()).not.toHaveAttribute("aria-busy", "true"));
    expect(previews.every((body) => body.quantity === 1)).toBe(true);
    expect(found()).toHaveClass("opacity-60");
  });

  it("says Pricing… where the price goes while the check has answered and the price hasn't", async () => {
    const { release } = holdPreview(() => true);
    await open(NAMEPLATE_ID);
    expect(await ticket().findByText("This works")).toBeInTheDocument();
    expect(await ticket().findByText("Pricing…")).toBeInTheDocument();
    expect(ticket().getByText("This works. Pricing…")).toHaveAttribute("role", "status");
    expect(ticket().queryByRole("list", { name: "Totals" })).not.toBeInTheDocument();

    release();
    expect(await total()).toHaveTextContent("€13.00");
    expect(ticket().queryByText("Pricing…")).not.toBeInTheDocument();
  });
});

describe("What a screen reader is told", () => {
  it("is one short line in a status, not the whole answer, with Try again outside it", async () => {
    await open(NAMEPLATE_ID);
    expect(await total()).toHaveTextContent("€13.00");
    const status = ticket().getByText("This works. Total €13.00.");
    expect(status).toHaveAttribute("role", "status");
    expect(status).toHaveClass("sr-only");
    // The measures, the material and the price rows are read by moving through the page, not said again at each change.
    expect(status).not.toContainElement(ticket().getByRole("list", { name: "Totals" }));
    expect(found()).not.toHaveAttribute("role", "status");
    expect(found()).toContainElement(status);
  });

  it("keeps the failure's Try again button out of it", async () => {
    server.use(http.post(`${FAKE_API_URL}/catalog/products/:id/check`, () => problemResponse(500)));
    await open(NAMEPLATE_ID);
    const retry = await ticket().findByRole("button", { name: "Try again" });
    expect(ticket().getByText("Couldn't try this.")).toHaveAttribute("role", "status");
    expect(ticket().getByText("Couldn't try this.")).not.toContainElement(retry);
  });
});

describe("The wait before asking", () => {
  it("asks nothing before the picks have stood still for the delay, then asks once", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderAs(STAFF, <Ticket id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1 });
    await waitFor(() => expect(previews).toHaveLength(1));

    await user.selectOptions(ticket().getByRole("combobox", { name: "Material" }), "PLA");
    expect(previews).toHaveLength(1);
    expect(checks).toHaveLength(1);

    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    await waitFor(() => expect(previews).toHaveLength(2));
    expect(previews[1]?.options?.print_material).toBe("pla");
    await waitFor(() => expect(checks).toHaveLength(2));
  });

  it("keeps waiting while the typed scale changes after one that can't be sent, instead of asking at each keystroke", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderAs(STAFF, <Ticket id={CAST_RING_ID} />);
    await screen.findByRole("heading", { level: 1 });
    const scale = await ticket().findByRole("textbox", { name: "Scale" });
    await waitFor(() => expect(checks).toHaveLength(1));

    // A scale that can't be sent: both bodies are nothing once the picks have stood still.
    await user.type(scale, "x");
    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    await waitFor(() => expect(found()).not.toHaveAttribute("aria-busy", "true"));
    checks.length = 0;

    await user.clear(scale);
    await user.type(scale, "12");
    expect(checks).toEqual([]);
    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    await waitFor(() => expect(checks).toHaveLength(1));
    await settle();
    expect(checks).toEqual([{ options: { finish: "polished", metal: "silver_925" }, size: { scale: "12" } }]);
  });
});

describe("When the product changes under the ticket", () => {
  it("brings a picked value that isn't offered any more back to the default, in the select and in the next question", async () => {
    await open(NAMEPLATE_ID, STAFF, { withOptions: true });
    expect(await total()).toHaveTextContent("€13.00");
    await userEvent.selectOptions(ticket().getByRole("combobox", { name: "Material" }), "Nylon PA12");
    await waitFor(() => expect(previews.at(-1)?.options?.print_material).toBe("nylon_pa12"));

    // Options saved without Nylon PA12.
    const options = within(screen.getByRole("region", { name: "Options" }));
    await userEvent.click(await options.findByRole("button", { name: "Edit options" }));
    await userEvent.click(within(options.getByRole("group", { name: "Material" })).getByRole("checkbox", { name: "Nylon PA12" }));
    await userEvent.click(options.getByRole("button", { name: "Save" }));
    expect(await options.findByText("Required · Standard resin, PLA · Default Standard resin")).toBeInTheDocument();

    // The select shows what is asked: no value the product has stopped offering.
    expect(ticket().getByRole("combobox", { name: "Material" })).toHaveDisplayValue("Standard resin");
    await waitFor(() => expect(checks.at(-1)?.options).toEqual({ print_material: "resin_standard" }));
    await waitFor(() => expect(previews.at(-1)?.options?.print_material).toBe("resin_standard"));
    expect(await ticket().findByText("This works")).toBeInTheDocument();
    expect(ticket().queryByText("An option picked here isn't offered any more.")).not.toBeInTheDocument();
  });
});

describe("Trying a product with a range of sizes", () => {
  it("shows a field error for a scale that isn't valid yet, and sends no request for it", async () => {
    await open(CAST_RING_ID);
    const scale = await ticket().findByRole("textbox", { name: "Scale" });
    expect(ticket().getByText("From 0.5× to 3×. Empty for the design as it is.")).toBeInTheDocument();
    await userEvent.type(scale, "abc");
    expect(ticket().getByText("Use a number from 0.01 to 100 with at most 4 decimals, such as 1.5.")).toBeInTheDocument();
    expect(scale).toHaveAttribute("aria-invalid", "true");
    await waitFor(() => expect(found()).not.toHaveAttribute("aria-busy", "true"));
    await settle();
    // Only what was asked before the first letter: no size is sent for any of them.
    expect(checks.every((body) => body.size === undefined)).toBe(true);
    expect(previews.every((body) => body.size === undefined)).toBe(true);
  });
});

describe("Trying a customer's model product", () => {
  it("asks for a model, asks no price, until one is uploaded and measured; then prices it and refuses Gold 18k with Raw", async () => {
    await open(CAST_RING_ID);
    expect(await ticket().findByText("Upload a model to try this")).toBeInTheDocument();
    await settle();
    expect(previews).toEqual([]);

    await userEvent.upload(ticket().getByLabelText("Upload a model"), ring());
    expect(await ticket().findByText("Ready", {}, REAL_UPLOAD)).toBeInTheDocument();
    expect(await ticket().findByText("This works")).toBeInTheDocument();
    expect(await total()).toHaveTextContent("€75.00");
    expect(previews.at(-1)).toHaveProperty("file_version_id");

    await userEvent.selectOptions(ticket().getByRole("combobox", { name: "Metal" }), "Gold 18k");
    await userEvent.selectOptions(ticket().getByRole("combobox", { name: "Finish" }), "Raw");
    expect(await ticket().findByText("This can't be made")).toBeInTheDocument();
    expect(await ticket().findByText("Gold 18k: only with Polished")).toBeInTheDocument();
    expect(ticket().getByText("No price")).toBeInTheDocument();
    expect(ticket().getByText("This can't be made. 1 reason.")).toHaveAttribute("role", "status");
    expect(ticket().queryByRole("list", { name: "Totals" })).not.toBeInTheDocument();
    expect(sent).toEqual([]);
  }, REAL_UPLOAD_TEST_MS);

  it("puts focus back on the file input when the upload is removed", async () => {
    await open(CAST_RING_ID);
    await userEvent.upload(await ticket().findByLabelText("Upload a model"), ring());
    await userEvent.click(await ticket().findByRole("button", { name: "Remove" }));
    expect(ticket().getByLabelText("Upload a model")).toHaveFocus();
    expect(await ticket().findByText("Upload a model to try this")).toBeInTheDocument();
  });

  it("says once that uploading a model needs permission, with nothing to upload and nothing asked, without file.write", async () => {
    await open(CAST_RING_ID, ORDER_TAKER);
    expect(await ticket().findByText("Uploading a model needs permission to upload files")).toBeInTheDocument();
    expect(ticket().getByText("Uploading a model needs permission to upload files.")).toHaveAttribute("role", "status");
    expect(ticket().queryByText("Waiting for the measures")).not.toBeInTheDocument();
    expect(ticket().queryByLabelText("Upload a model")).not.toBeInTheDocument();
    await settle();
    expect(previews).toEqual([]);
  });

  it("says a material priced in another currency can't be priced, once the model is measured", async () => {
    // Silver 925's material is priced in a currency the workspace doesn't use.
    expect(fakeState().catalogItems.updateMaterial(materialId(1), { currency: "USD" }).ok).toBe(true);
    await open(CAST_RING_ID);
    await userEvent.upload(await ticket().findByLabelText("Upload a model"), ring());
    expect(await ticket().findByText("Ready", {}, REAL_UPLOAD)).toBeInTheDocument();
    expect(await ticket().findByText("This can't be priced yet")).toBeInTheDocument();
    expect(ticket().queryByText("This can't be made")).not.toBeInTheDocument();
    expect(await ticket().findByText(/ is priced in another currency\.$/)).toBeInTheDocument();
    expect(ticket().getByText("No price")).toBeInTheDocument();
    expect(ticket().queryByRole("list", { name: "Totals" })).not.toBeInTheDocument();
  }, REAL_UPLOAD_TEST_MS);
});

describe("What the person may see", () => {
  it("shows the check and the measures without quote.create, says prices need permission, and asks for no price", async () => {
    await open(NAMEPLATE_ID, PRICING_READER);
    expect(await ticket().findByText("This works")).toBeInTheDocument();
    expect(await ticket().findByText(/^Medium · /)).toBeInTheDocument();
    expect(ticket().getByText("Prices need permission to quote.")).toBeInTheDocument();
    expect(ticket().queryByRole("list", { name: "Totals" })).not.toBeInTheDocument();
    await settle();
    expect(previews).toEqual([]);
  });

  it("shows an assembly's parts per set with pricing.read, at the part's own price each, with the set's unit price and total at its quantity", async () => {
    await open(GIFT_SET_ID);
    expect(await ticket().findByText("This works")).toBeInTheDocument();
    expect(await total()).toHaveTextContent("€50.00");
    expect(await ticket().findByText("Nameplate × 2")).toBeInTheDocument();
    expect(within(ticket().getByText("Nameplate × 2").closest("li") as HTMLElement).getByText("€13.00 each")).toBeInTheDocument();

    const quantity = ticket().getByRole("textbox", { name: "Quantity" });
    await userEvent.clear(quantity);
    await userEvent.type(quantity, "3");
    await waitFor(() => expect(totalRow()).toHaveTextContent("€150.00"));
    const totals = within(ticket().getByRole("list", { name: "Totals" }));
    expect(totals.getByText("Unit price").closest("li")).toHaveTextContent("€50.00");
    // The part is still said per set and per piece, not for the 6 Nameplates this quantity makes.
    expect(ticket().getByText("Nameplate × 2")).toBeInTheDocument();
    expect(ticket().queryByText(/Nameplate × 6/)).not.toBeInTheDocument();
    expect(ticket().getByText("€13.00 each")).toBeInTheDocument();
  });

  it("shows the summary's lines and the total, not the parts, without pricing.read", async () => {
    await open(GIFT_SET_ID, ORDER_TAKER);
    expect(await ticket().findByText("This works")).toBeInTheDocument();
    const totals = await total();
    expect(totals).toHaveTextContent("€50.00");
    const price = ticket().getByRole("list", { name: "Price" });
    expect(within(price).getByText("Material")).toBeInTheDocument();
    expect(within(price).getByText("Making")).toBeInTheDocument();
    expect(within(price).getByText("Finishing")).toBeInTheDocument();
    expect(ticket().queryByText("Nameplate × 2")).not.toBeInTheDocument();
  });
});

describe("When asking fails", () => {
  it("says so in a short line, and Try again asks again", async () => {
    let fail = true;
    // While it fails the check answers 500; once it stops the request goes on to the fake erp-api.
    server.use(http.post(`${FAKE_API_URL}/catalog/products/:id/check`, () => (fail ? problemResponse(500) : undefined)));
    await open(NAMEPLATE_ID);
    expect(await ticket().findByText("This couldn’t be tried just now.")).toBeInTheDocument();

    fail = false;
    await userEvent.click(ticket().getByRole("button", { name: "Try again" }));
    expect(await ticket().findByText("This works")).toBeInTheDocument();
    expect(ticket().queryByText("This couldn’t be tried just now.")).not.toBeInTheDocument();
  });

  it("says the person is offline when the browser is", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    server.use(http.post(`${FAKE_API_URL}/catalog/products/:id/check`, () => problemResponse(500)));
    await open(NAMEPLATE_ID);
    expect(await ticket().findByText("You’re offline, so this can’t be tried.")).toBeInTheDocument();
    expect(ticket().getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
