import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { materialId } from "../../../../test/fake-erp-api/catalog-items";
import { CATALOG_EDITOR, CLERK, FAKE_API_URL, PRICING_READER, STAFF } from "../../../../test/fake-erp-api/seed";
import { fakeState } from "../../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../../test/media";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";

import { UnitsPage } from "./units-page";

const navigation = vi.hoisted(() => ({ notFound: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: navigation.replace }),
  usePathname: () => "/catalog/units",
  notFound: navigation.notFound,
}));

interface Sent {
  method: string;
  path: string;
  key: string | null;
  body: Record<string, unknown>;
}

/** The changes to units that were sent, in order. */
const sent: Sent[] = [];

/** Standard resin, which the tests price in Pennyweight to make it a unit in use. */
const RESIN = materialId(4);

beforeEach(() => {
  setScreenWidth(1280);
  navigation.notFound.mockReset();
  navigation.push.mockReset();
  navigation.replace.mockReset();
  sent.length = 0;
  server.events.on("request:start", ({ request }) => {
    const path = new URL(request.url).pathname;
    if (request.method !== "GET" && path.startsWith("/catalog/units")) {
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

/** The row of a unit, by the words it reads. */
const rowOf = async (text: string) => within((await screen.findByText(text)).closest("li")!);

/** Prices Standard resin in Pennyweight, so the unit is in use. */
function priceResinInPennyweight() {
  const answer = fakeState().catalogItems.updateMaterial(RESIN, { priced_unit: "pennyweight" });
  if (!answer.ok) throw new Error("the fake refused to price the resin in pennyweight");
}

describe("UnitsPage", () => {
  it("shows a panel for each thing a unit measures, in order, with each unit's factor to the base", async () => {
    renderAs(STAFF, <UnitsPage />);
    expect(await screen.findByRole("heading", { level: 1, name: "Units" })).toBeInTheDocument();
    await screen.findByText("Kilogram = 1000 g");
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(["Weight", "Volume", "Area", "Length", "Count"]);
    const weight = within(screen.getByRole("region", { name: "Weight" }));
    expect(weight.getByText("Gram (base)")).toBeInTheDocument();
    expect(weight.getByText("Kilogram = 1000 g")).toBeInTheDocument();
    expect(weight.getByText("Pennyweight = 1.55517384 g")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Volume" })).getByText("Cubic centimetre = 1000 mm³")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Count" })).getByText("Piece (base)")).toBeInTheDocument();
  });

  it("never shows a unit's key", async () => {
    renderAs(STAFF, <UnitsPage />);
    await screen.findByText("Kilogram = 1000 g");
    for (const key of ["cm3", "mm2", "pennyweight", "piece", "toz"]) expect(screen.queryByText(key)).not.toBeInTheDocument();
  });

  it("gives built-in units no Edit, and the workspace's own Yours, Edit and Retire", async () => {
    renderAs(STAFF, <UnitsPage />);
    const kilogram = await rowOf("Kilogram = 1000 g");
    expect(kilogram.queryByRole("button")).not.toBeInTheDocument();
    expect(kilogram.queryByText("Yours")).not.toBeInTheDocument();

    const pennyweight = await rowOf("Pennyweight = 1.55517384 g");
    expect(pennyweight.getByText("Yours")).toBeInTheDocument();
    expect(pennyweight.getByRole("button", { name: "Edit Pennyweight" })).toBeInTheDocument();
    expect(pennyweight.getByRole("button", { name: "Retire Pennyweight" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Edit / })).toHaveLength(1);
  });

  it("makes a new unit: says it back in words, then sends name, what it measures and factor, with an Idempotency-Key", async () => {
    const before = window.location.href;
    renderAs(STAFF, <UnitsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "New unit" }));
    const dialog = within(await screen.findByRole("dialog", { name: "New unit" }));

    await userEvent.type(dialog.getByLabelText("Name"), "Grain");
    expect(dialog.getByLabelText("What it measures")).toHaveValue("mass");
    expect(dialog.queryByText(/^1 grain/)).not.toBeInTheDocument();
    await userEvent.type(dialog.getByLabelText("Factor"), "0.06479891");
    expect(await dialog.findByText("1 grain = 0.06479891 g")).toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Create" }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "POST", path: "/catalog/units", body: { name: "Grain", dimension: "mass", factor: "0.06479891" } });
    expect(sent[0]!.body).not.toHaveProperty("key");
    expect(sent[0]!.key).toBeTruthy();
    expect(await screen.findByText("Grain = 0.06479891 g")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(window.location.href).toBe(before);
    expect(navigation.push).not.toHaveBeenCalled();
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("says a factor can't be used before sending anything", async () => {
    renderAs(STAFF, <UnitsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "New unit" }));
    const dialog = within(await screen.findByRole("dialog", { name: "New unit" }));
    await userEvent.type(dialog.getByLabelText("Factor"), "0,5");
    expect(dialog.queryByText(/^1 .* = /)).not.toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Create" }));
    expect(await dialog.findByText("Enter a name.")).toBeInTheDocument();
    expect(dialog.getByText("Use a number such as 1.55517384, with at most 9 decimals.")).toBeInTheDocument();
    expect(sent).toHaveLength(0);
  });

  it("changes a unit of the workspace's own and sends only what changed", async () => {
    renderAs(STAFF, <UnitsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Edit Pennyweight" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Edit Pennyweight" }));
    expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.clear(dialog.getByLabelText("Factor"));
    await userEvent.type(dialog.getByLabelText("Factor"), "1.5");
    expect(await dialog.findByText("1 pennyweight = 1.5 g")).toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "PATCH", path: "/catalog/units/pennyweight", body: { factor: "1.5" } });
    expect(await screen.findByText("Pennyweight = 1.5 g")).toBeInTheDocument();
  });

  it("refuses a factor change on a unit in use, under Factor, and says the name can still change", async () => {
    priceResinInPennyweight();
    renderAs(STAFF, <UnitsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Edit Pennyweight" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Edit Pennyweight" }));
    await userEvent.clear(dialog.getByLabelText("Factor"));
    await userEvent.type(dialog.getByLabelText("Factor"), "2");
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));

    expect(await dialog.findByText("Used by 1 material, so its factor can't change. Its name can.")).toBeInTheDocument();
    expect(dialog.getByLabelText("Factor")).toHaveAccessibleDescription(/Used by 1 material/);
  });

  it("says what still uses a unit that can't be retired, and changes nothing", async () => {
    priceResinInPennyweight();
    renderAs(STAFF, <UnitsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Retire Pennyweight" }));
    expect(await screen.findByRole("heading", { name: "Retire Pennyweight?" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retire" }));

    expect(await screen.findByText("Pennyweight is still used, so it can't be retired:")).toBeInTheDocument();
    expect(screen.getByText("Materials: Standard resin")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Got it" }));
    expect(await screen.findByText("Pennyweight = 1.55517384 g")).toBeInTheDocument();
  });

  it("says a taken name is taken, naming the unit that has it", async () => {
    renderAs(STAFF, <UnitsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "New unit" }));
    const dialog = within(await screen.findByRole("dialog", { name: "New unit" }));
    await userEvent.type(dialog.getByLabelText("Name"), "gram");
    await userEvent.type(dialog.getByLabelText("Factor"), "1");
    await userEvent.click(dialog.getByRole("button", { name: "Create" }));
    expect(await dialog.findByText("Gram already exists.")).toBeInTheDocument();
  });

  it("says a taken name belongs to a retired unit when it does", async () => {
    const made = fakeState().catalogItems.createUnit({ name: "Grain", dimension: "mass", factor: "0.06479891" }, null);
    if (!made.ok) throw new Error("the fake refused the unit");
    fakeState().catalogItems.updateUnit(made.body.key, { active: false });
    renderAs(STAFF, <UnitsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "New unit" }));
    const dialog = within(await screen.findByRole("dialog", { name: "New unit" }));
    await userEvent.type(dialog.getByLabelText("Name"), "Grain");
    await userEvent.type(dialog.getByLabelText("Factor"), "0.5");
    await userEvent.click(dialog.getByRole("button", { name: "Create" }));
    expect(await dialog.findByText("Grain already exists, retired.")).toBeInTheDocument();
  });

  it("retires an unused unit, then lists it as Retired with Bring back when Show retired is on, and brings it back", async () => {
    renderAs(STAFF, <UnitsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Retire Pennyweight" }));
    await userEvent.click(await screen.findByRole("button", { name: "Retire" }));
    await waitFor(() => expect(screen.queryByText("Pennyweight = 1.55517384 g")).not.toBeInTheDocument());
    expect(sent[0]).toMatchObject({ method: "PATCH", path: "/catalog/units/pennyweight", body: { active: false } });

    await userEvent.click(screen.getByRole("switch", { name: "Show retired" }));
    const row = await rowOf("Pennyweight = 1.55517384 g");
    expect(row.getByText("Retired")).toBeInTheDocument();
    expect(row.queryByRole("button", { name: "Edit Pennyweight" })).not.toBeInTheDocument();
    await userEvent.click(row.getByRole("button", { name: "Bring back Pennyweight" }));

    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject({ method: "PATCH", path: "/catalog/units/pennyweight", body: { active: true } });
    await waitFor(async () => expect((await rowOf("Pennyweight = 1.55517384 g")).queryByText("Retired")).not.toBeInTheDocument());
  });

  it("offers no New, Edit, Retire or Bring back to someone who may only read", async () => {
    renderAs(PRICING_READER, <UnitsPage />);
    await screen.findByText("Pennyweight = 1.55517384 g");
    expect(screen.queryByRole("button", { name: "New unit" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Edit|Retire|Bring back) / })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("switch", { name: "Show retired" }));
    await screen.findByText("Kilogram = 1000 g");
    expect(screen.queryByRole("button", { name: /^Bring back / })).not.toBeInTheDocument();
  });

  it("offers New unit to someone who may write", async () => {
    renderAs(CATALOG_EDITOR, <UnitsPage />);
    expect(await screen.findByRole("button", { name: "New unit" })).toBeInTheDocument();
  });

  it("shows a way to try again when the units can't be loaded", async () => {
    server.use(http.get(`${FAKE_API_URL}/catalog/units`, () => HttpResponse.json({ type: "about:blank", title: "Error", status: 500 }, { status: 500 })));
    renderAs(STAFF, <UnitsPage />);
    expect(await screen.findByText("Units couldn’t be loaded.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("is not found without catalog.read", async () => {
    renderAs(CLERK, <UnitsPage />);
    await waitFor(() => expect(navigation.notFound).toHaveBeenCalled());
  });
});
