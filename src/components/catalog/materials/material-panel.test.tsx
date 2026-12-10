import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useMaterialsList } from "@/lib/catalog/queries";

import { CAST_RING_ID, materialId } from "../../../../test/fake-erp-api/catalog-items";
import { CATALOG_EDITOR, FAKE_API_URL, PRICING_READER, STAFF } from "../../../../test/fake-erp-api/seed";
import { fakeState } from "../../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../../test/media";
import { server } from "../../../../test/msw";
import { renderAs, WithMe } from "../../../../test/render";

import { MaterialPanel } from "./material-panel";

const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: vi.fn() }),
  usePathname: () => "/catalog/materials",
}));

const SILVER = materialId(1);
const OLD_BRASS = materialId(7);

interface Sent {
  method: string;
  path: string;
  key: string | null;
  body: Record<string, unknown>;
}

/** The changes to materials that were sent, in order. */
const sent: Sent[] = [];
const sentWith = (method: string) => sent.filter((one) => one.method === method);

beforeEach(() => {
  setScreenWidth(1280);
  navigation.push.mockClear();
  sent.length = 0;
  server.events.on("request:start", ({ request }) => {
    const path = new URL(request.url).pathname;
    if (request.method !== "GET" && path.startsWith("/catalog/materials")) {
      void request
        .clone()
        .text()
        .then((text) => sent.push({ method: request.method, path, key: request.headers.get("idempotency-key"), body: text ? (JSON.parse(text) as Record<string, unknown>) : {} }));
    }
  });
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.unstubAllGlobals();
});

/** The materials on the list behind the panel, so a test can see a change reach it. */
function Names() {
  const list = useMaterialsList({ q: "", retired: false });
  return (
    <ul aria-label="Materials on the list">
      {list.items.map((material) => (
        <li key={material.id}>{material.name}</li>
      ))}
    </ul>
  );
}

/** What the Materials page does with the panel: it holds which material is open, and the panel asks to close or switch. */
function Host({ initial, canWrite = true, canOverride = true }: { initial: string | null; canWrite?: boolean; canOverride?: boolean }) {
  const [id, setId] = useState<string | null>(initial);
  return (
    <WithMe>
      <MaterialPanel materialId={id} canWrite={canWrite} canOverride={canOverride} onClose={() => setId(null)} onOpen={setId} />
      <Names />
    </WithMe>
  );
}

const heading = (name: string) => screen.findByRole("heading", { level: 2, name });
const nameField = () => screen.findByRole("textbox", { name: "Name" });
const listed = () => within(screen.getByRole("list", { name: "Materials on the list" }));
const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));

async function type(field: HTMLElement, text: string) {
  await userEvent.clear(field);
  await userEvent.type(field, text);
}

/** Makes a material nothing uses, in the fake API, and gives its id. */
function makePewter(): string {
  const made = fakeState().catalogItems.createMaterial({ name: "Pewter", priced_unit: "g", density_g_cm3: "7.3", price_source: "manual", manual_price: "0.1" }, null);
  if (!made.ok) throw new Error("no Pewter");
  return made.body.id;
}

describe("MaterialPanel", () => {
  describe("a material that follows a metal", () => {
    it("shows today's price, where it comes from, the chart's words, the hand-set price and what uses it", async () => {
      renderAs(STAFF, <Host initial={SILVER} />);
      await heading("Silver 925");
      expect(await screen.findByText("Follows Silver · priced per gram")).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Today's price" })).toBeInTheDocument();
      expect(screen.getByText("0.95 EUR / g")).toBeInTheDocument();
      expect(await screen.findByText("Silver: 0.84 to 0.91 EUR / g over 30 days")).toBeInTheDocument();
      expect(screen.getByText("0.95 EUR / g · Ana Kola · 1 Dec 2026 · Supplier quote")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument();

      const used = within(screen.getByRole("heading", { name: "Used by" }).closest("section")!);
      expect(used.getByText("Silver 925")).toBeInTheDocument();
      expect(used.getByText("Option value")).toBeInTheDocument();
    });

    it("links a product that fixes the material to its page", async () => {
      const silver = fakeState().catalogItems.material(SILVER);
      if (!silver.ok) throw new Error("no Silver 925");
      const withProduct = { ...silver.body, used_by: { ...silver.body.used_by, products: [{ id: CAST_RING_ID, name: "Cast ring", active: true }] } };
      server.use(http.get(`${FAKE_API_URL}/catalog/materials/:id`, () => HttpResponse.json(withProduct)));
      renderAs(STAFF, <Host initial={SILVER} />);
      expect(await screen.findByRole("link", { name: "Cast ring" })).toHaveAttribute("href", `/catalog/${CAST_RING_ID}`);
    });

    it("says what the price would be without the hand-set one once it is removed", async () => {
      renderAs(STAFF, <Host initial={SILVER} />);
      await screen.findByText("0.95 EUR / g");
      await click("Remove");
      const dialog = await screen.findByRole("dialog", { name: "Remove the hand-set price?" });
      expect(within(dialog).getByText("Silver 925 goes back to following the metal.")).toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

      expect(await screen.findByText("0.924 EUR / g")).toBeInTheDocument();
      expect(sentWith("DELETE").map((one) => one.path)).toEqual([`/catalog/materials/${SILVER}/price-override`]);
      expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Set price by hand" })).toBeInTheDocument();
    });

    it("keeps the hand-set price when Remove is turned down", async () => {
      renderAs(STAFF, <Host initial={SILVER} />);
      await screen.findByText("0.95 EUR / g");
      await click("Remove");
      await userEvent.click(within(await screen.findByRole("dialog", { name: "Remove the hand-set price?" })).getByRole("button", { name: "Keep it" }));
      expect(screen.getByText("0.95 EUR / g")).toBeInTheDocument();
      expect(sentWith("DELETE")).toHaveLength(0);
    });
  });

  describe("Set by hand", () => {
    it("sends the price and the reason in one PUT and shows the new price", async () => {
      renderAs(STAFF, <Host initial={SILVER} />);
      await screen.findByText("0.95 EUR / g");
      await click("Change price");
      const dialog = await screen.findByRole("dialog", { name: "Set a price for Silver 925 by hand" });
      await type(within(dialog).getByRole("textbox", { name: "Price" }), "0.97");
      await type(within(dialog).getByRole("textbox", { name: "Reason (optional)" }), "New supplier");
      await userEvent.click(within(dialog).getByRole("button", { name: "Set price" }));

      await waitFor(() => expect(sentWith("PUT")).toHaveLength(1));
      expect(sentWith("PUT")[0]).toMatchObject({ path: `/catalog/materials/${SILVER}/price-override`, body: { price: "0.97", reason: "New supplier" } });
      expect(sentWith("PUT")[0]!.key).toBeTruthy();
      expect(await screen.findByText("0.97 EUR / g")).toBeInTheDocument();
      expect(screen.getByText(/^0\.97 EUR \/ g · Dana · .+ · New supplier$/)).toBeInTheDocument();
    });

    it("refuses a price typed with a comma under the field, sends nothing and keeps the text", async () => {
      renderAs(STAFF, <Host initial={SILVER} />);
      await screen.findByText("0.95 EUR / g");
      await click("Change price");
      const dialog = await screen.findByRole("dialog", { name: "Set a price for Silver 925 by hand" });
      const price = within(dialog).getByRole("textbox", { name: "Price" });
      await type(price, "0,97");
      await userEvent.click(within(dialog).getByRole("button", { name: "Set price" }));

      expect(await within(dialog).findByText("Use a number such as 0.85, with a point and at most 6 decimals.")).toBeInTheDocument();
      expect(price).toHaveValue("0,97");
      expect(price).toHaveAttribute("aria-invalid", "true");
      expect(sentWith("PUT")).toHaveLength(0);
    });

    it("leaves the reason out when none is typed", async () => {
      renderAs(STAFF, <Host initial={materialId(4)} />);
      await screen.findByText("0.05 EUR / g");
      await click("Set price by hand");
      const dialog = await screen.findByRole("dialog", { name: "Set a price for Standard resin by hand" });
      await type(within(dialog).getByRole("textbox", { name: "Price" }), "0.07");
      await userEvent.click(within(dialog).getByRole("button", { name: "Set price" }));
      await waitFor(() => expect(sentWith("PUT")).toHaveLength(1));
      expect(sentWith("PUT")[0]!.body).toEqual({ price: "0.07" });
    });

    it("offers neither Set price by hand nor Remove without material.price.override, but still says who set the price", async () => {
      renderAs(CATALOG_EDITOR, <Host initial={SILVER} canOverride={false} />);
      await screen.findByText("0.95 EUR / g");
      expect(screen.getByText("0.95 EUR / g · Ana Kola · 1 Dec 2026 · Supplier quote")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Change price" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Set price by hand" })).not.toBeInTheDocument();
    });

    it("leaves out the Set by hand section when nothing was set and the person may not", async () => {
      renderAs(CATALOG_EDITOR, <Host initial={materialId(4)} canOverride={false} />);
      await heading("Standard resin");
      await screen.findByText("0.05 EUR / g");
      expect(screen.queryByRole("heading", { name: "Set by hand" })).not.toBeInTheDocument();
    });
  });

  describe("a new material", () => {
    it("creates one that follows a metal with one POST, no key, from the metals the feed lists", async () => {
      renderAs(STAFF, <Host initial="new" />);
      await heading("New material");
      await type(await nameField(), "Silver 999");
      await type(screen.getByRole("textbox", { name: "Density" }), "10.49");
      await click("Follows a metal");

      expect(await screen.findByRole("radio", { name: "Silver · 0.84 EUR / g today" })).toBeInTheDocument();
      expect(screen.getByRole("radio", { name: "Gold · 60.1 EUR / g today" })).toBeInTheDocument();
      expect(screen.getByRole("radio", { name: "Platinum · No price in EUR yet" })).toBeInTheDocument();
      // Only the feed's three metals, and none picked until someone picks one.
      expect(screen.getAllByRole("radio")).toHaveLength(3);
      expect(screen.getAllByRole("radio").filter((radio) => (radio as HTMLInputElement).checked)).toEqual([]);
      await userEvent.click(screen.getByRole("radio", { name: "Silver · 0.84 EUR / g today" }));
      await type(screen.getByRole("textbox", { name: "Add-on" }), "8");
      await type(screen.getByRole("textbox", { name: "Fallback price" }), "0.90");
      await click("Create material");

      await waitFor(() => expect(sentWith("POST")).toHaveLength(1));
      const post = sentWith("POST")[0]!;
      expect(post.path).toBe("/catalog/materials");
      expect(post.body).toEqual({
        name: "Silver 999",
        priced_unit: "g",
        density_g_cm3: "10.49",
        price_source: "feed",
        feed_metal: "silver",
        addon_percent: "8",
        addon_amount: "0",
        fallback_price: "0.90",
      });
      expect(post.body).not.toHaveProperty("key");
      expect(post.key).toBeTruthy();

      // The panel shows the material that was made, with Save, and the list has it.
      expect(await heading("Silver 999")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Create material" })).not.toBeInTheDocument();
      await waitFor(() => expect(listed().getByText("Silver 999")).toBeInTheDocument());
    });

    it("creates one at a fixed price per piece", async () => {
      renderAs(STAFF, <Host initial="new" />);
      await type(await nameField(), "Chain");
      await screen.findByRole("option", { name: "Piece" });
      await userEvent.selectOptions(screen.getByRole("combobox", { name: "Priced per" }), "piece");
      await type(screen.getByRole("textbox", { name: "Price" }), "3.00");
      await click("Create material");
      await waitFor(() => expect(sentWith("POST")).toHaveLength(1));
      expect(sentWith("POST")[0]!.body).toEqual({ name: "Chain", priced_unit: "piece", density_g_cm3: null, price_source: "manual", manual_price: "3.00" });
    });

    it("refuses a fallback typed with a comma under its field, sends nothing and keeps the text", async () => {
      renderAs(STAFF, <Host initial="new" />);
      await type(await nameField(), "Silver 999");
      await type(screen.getByRole("textbox", { name: "Density" }), "10.49");
      await click("Follows a metal");
      await userEvent.click(await screen.findByRole("radio", { name: "Silver · 0.84 EUR / g today" }));
      const fallback = screen.getByRole("textbox", { name: "Fallback price" });
      await type(fallback, "0,9");
      await click("Create material");

      expect(await screen.findByText("Use a number such as 0.85, with a point and at most 6 decimals.")).toBeInTheDocument();
      expect(fallback).toHaveValue("0,9");
      expect(fallback).toHaveAttribute("aria-invalid", "true");
      expect(sentWith("POST")).toHaveLength(0);
    });

    it("says what is missing before anything is sent", async () => {
      renderAs(STAFF, <Host initial="new" />);
      await nameField();
      // The density is only asked for once the units have come and the unit is known to be a weight.
      await screen.findByRole("option", { name: "Gram (g)" });
      await click("Create material");
      expect(await screen.findByText("Enter a name.")).toBeInTheDocument();
      expect(screen.getByText("Needed to price parts measured by volume")).toBeInTheDocument();
      expect(screen.getByText("Enter a price.")).toBeInTheDocument();
      expect(sentWith("POST")).toHaveLength(0);
    });

    it("says a retired material has the name, and opens it, where Bring back is", async () => {
      renderAs(STAFF, <Host initial="new" />);
      await type(await nameField(), "Brass (old supplier)");
      await type(screen.getByRole("textbox", { name: "Density" }), "8.5");
      await type(screen.getByRole("textbox", { name: "Price" }), "0.02");
      await click("Create material");

      expect(await screen.findByText("Brass (old supplier) already exists, retired.")).toBeInTheDocument();
      await click("Open it");
      // What was typed is asked about first, as when leaving any panel with changes.
      const ask = await screen.findByRole("dialog", { name: "Discard this new material?" });
      await userEvent.click(within(ask).getByRole("button", { name: "Discard" }));

      expect(await heading("Brass (old supplier)")).toBeInTheDocument();
      expect(await screen.findByRole("button", { name: "Bring back" })).toBeInTheDocument();
    });

    it("says an active material has the name, and offers to open it by name", async () => {
      renderAs(STAFF, <Host initial="new" />);
      await type(await nameField(), "silver 925");
      await type(screen.getByRole("textbox", { name: "Density" }), "10.36");
      await type(screen.getByRole("textbox", { name: "Price" }), "0.02");
      await click("Create material");
      expect(await screen.findByText("Silver 925 already exists.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Open Silver 925" })).toBeInTheDocument();
    });

    it("keeps what was typed and says so under the field when erp-api refuses a field", async () => {
      renderAs(STAFF, <Host initial="new" />);
      await type(await nameField(), "Pewter");
      await type(screen.getByRole("textbox", { name: "Density" }), "7.3");
      await type(screen.getByRole("textbox", { name: "Price" }), "0.1");
      server.use(
        http.post(`${FAKE_API_URL}/catalog/materials`, () =>
          HttpResponse.json({ type: "about:blank", title: "Bad Request", status: 400, errors: [{ path: "manual_price", message: "must be a decimal with at most 6 places" }] }, { status: 400, headers: { "content-type": "application/problem+json" } }),
        ),
      );
      await click("Create material");
      expect(await screen.findByText("must be a decimal with at most 6 places")).toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "Price" })).toHaveValue("0.1");
    });
  });

  describe("retiring and bringing back", () => {
    it("lists what still uses a material when erp-api refuses, and changes nothing", async () => {
      renderAs(STAFF, <Host initial={SILVER} />);
      await heading("Silver 925");
      await screen.findByText("0.95 EUR / g");
      await click("Retire");
      const ask = await screen.findByRole("dialog", { name: "Retire Silver 925?" });
      await userEvent.click(within(ask).getByRole("button", { name: "Retire" }));

      const refused = await screen.findByRole("dialog", { name: "Silver 925 is still used, so it can't be retired:" });
      expect(within(refused).getByText("Option values: Silver 925")).toBeInTheDocument();
      expect(within(refused).queryByRole("button", { name: "Retire" })).not.toBeInTheDocument();
      await userEvent.click(within(refused).getByRole("button", { name: "Got it" }));

      // The panel is a dialog too, and stays open.
      expect(screen.queryByRole("dialog", { name: "Silver 925 is still used, so it can't be retired:" })).not.toBeInTheDocument();
      expect(listed().getByText("Silver 925")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Retire" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Bring back" })).not.toBeInTheDocument();
    });

    it("retires a material nothing uses, which leaves the list, and brings it back again", async () => {
      renderAs(STAFF, <Host initial={makePewter()} />);
      await heading("Pewter");
      await waitFor(() => expect(listed().getByText("Pewter")).toBeInTheDocument());
      await click("Retire");
      await userEvent.click(within(await screen.findByRole("dialog", { name: "Retire Pewter?" })).getByRole("button", { name: "Retire" }));

      await waitFor(() => expect(listed().queryByText("Pewter")).not.toBeInTheDocument());
      await waitFor(() => expect(sentWith("PATCH")[0]?.body).toEqual({ active: false }));
      expect(await screen.findByText(/^Retired · Fixed price/)).toBeInTheDocument();

      await click("Bring back");
      await waitFor(() => expect(listed().getByText("Pewter")).toBeInTheDocument());
      await waitFor(() => expect(sentWith("PATCH")[1]?.body).toEqual({ active: true }));
      expect(screen.getByRole("button", { name: "Retire" })).toBeInTheDocument();
    });

    it("brings a retired material back", async () => {
      renderAs(STAFF, <Host initial={OLD_BRASS} />);
      await heading("Brass (old supplier)");
      expect(await screen.findByText(/^Retired · Fixed price/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Retire" })).not.toBeInTheDocument();
      await click("Bring back");
      await waitFor(() => expect(listed().getByText("Brass (old supplier)")).toBeInTheDocument());
    });
  });

  describe("saving and leaving", () => {
    it("saves only what changed", async () => {
      renderAs(STAFF, <Host initial={SILVER} />);
      const name = await nameField();
      await waitFor(() => expect(name).toHaveValue("Silver 925"));
      expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
      await type(name, "Silver 925 plus");
      await click("Save");
      await waitFor(() => expect(sentWith("PATCH")).toHaveLength(1));
      expect(sentWith("PATCH")[0]!.body).toEqual({ name: "Silver 925 plus" });
      expect(sentWith("PATCH")[0]!.key).toBeTruthy();
      expect(await heading("Silver 925 plus")).toBeInTheDocument();
      expect(await screen.findByText("Saved.")).toBeInTheDocument();
    });

    it("asks before dropping a changed name on Esc, and keeps editing when asked to", async () => {
      renderAs(STAFF, <Host initial={SILVER} />);
      const name = await nameField();
      await waitFor(() => expect(name).toHaveValue("Silver 925"));
      await type(name, "Silver 925 plus");
      await userEvent.keyboard("{Escape}");

      const ask = await screen.findByRole("dialog", { name: "Discard changes to Silver 925?" });
      await userEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
      expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Silver 925 plus");

      await userEvent.keyboard("{Escape}");
      await userEvent.click(within(await screen.findByRole("dialog", { name: "Discard changes to Silver 925?" })).getByRole("button", { name: "Discard" }));
      await waitFor(() => expect(screen.queryByRole("heading", { level: 2, name: "Silver 925" })).not.toBeInTheDocument());
    });

    it("closes at once on Esc with nothing changed", async () => {
      renderAs(STAFF, <Host initial={SILVER} />);
      await heading("Silver 925");
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("heading", { level: 2, name: "Silver 925" })).not.toBeInTheDocument());
    });

    describe("a click on a link inside AMI while the panel holds changes", () => {
      /** Silver 925 with a product that fixes it, so Used by has a link, and an edit made to the name. */
      async function editedWithProductLink() {
        const silver = fakeState().catalogItems.material(SILVER);
        if (!silver.ok) throw new Error("no Silver 925");
        const withProduct = { ...silver.body, used_by: { ...silver.body.used_by, products: [{ id: CAST_RING_ID, name: "Cast ring", active: true }] } };
        server.use(http.get(`${FAKE_API_URL}/catalog/materials/:id`, () => HttpResponse.json(withProduct)));
        renderAs(STAFF, <Host initial={SILVER} />);
        const name = await nameField();
        await waitFor(() => expect(name).toHaveValue("Silver 925"));
        await type(name, "Silver 925 plus");
        return screen.getByRole("link", { name: "Cast ring" });
      }

      it("asks first, and Keep editing keeps the change and goes nowhere", async () => {
        const link = await editedWithProductLink();
        await userEvent.click(link);
        const ask = await screen.findByRole("dialog", { name: "Leave without saving?" });
        await userEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
        expect(navigation.push).not.toHaveBeenCalled();
        expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Silver 925 plus");
      });

      it("goes to the product on Leave", async () => {
        const link = await editedWithProductLink();
        await userEvent.click(link);
        await userEvent.click(within(await screen.findByRole("dialog", { name: "Leave without saving?" })).getByRole("button", { name: "Leave" }));
        expect(navigation.push).toHaveBeenCalledWith(`/catalog/${CAST_RING_ID}`);
      });
    });
  });

  describe("without permission to write", () => {
    it("only reads: no fields to change, no Save, Retire or Bring back", async () => {
      renderAs(PRICING_READER, <Host initial={SILVER} canWrite={false} canOverride={false} />);
      const name = await nameField();
      expect(name).toHaveAttribute("readonly");
      await screen.findByText("0.95 EUR / g");
      for (const label of ["Save", "Create material", "Retire", "Bring back", "Cancel"]) {
        expect(screen.queryByRole("button", { name: label })).not.toBeInTheDocument();
      }
      expect(screen.queryByRole("combobox", { name: "Priced per" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Fixed price" })).not.toBeInTheDocument();
    });
  });
});
