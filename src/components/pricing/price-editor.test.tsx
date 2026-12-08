import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { FAKE_API_URL, PRICING_EDITOR } from "../../../test/fake-erp-api/seed";
import { fakeState } from "../../../test/fake-erp-api/state";
import { server } from "../../../test/msw";
import { renderAs } from "../../../test/render";

import { PriceSection } from "./price-section";

function idOf(key: string): string {
  const answer = fakeState().pricing.list();
  if (!answer.ok) throw new Error("the fake has no steps");
  return answer.body.data.find((step) => step.key === key)!.id;
}

function show(key: string, name: string, onDirtyChange?: (dirty: boolean) => void) {
  return renderAs(PRICING_EDITOR, <PriceSection stepTypeId={idOf(key)} stepName={name} canWrite onDirtyChange={onDirtyChange} />);
}

const button = (name: string) => screen.getByRole("button", { name });
const field = (name: string) => screen.getByRole("textbox", { name });
const choice = (name: string) => screen.getByRole("combobox", { name });

/** Opens the editor for a new material price on a step, and picks the material. */
async function newMaterialPrice(material: string) {
  await userEvent.click(await screen.findByRole("button", { name: "Add a material price" }));
  await userEvent.selectOptions(await screen.findByRole("combobox", { name: "For which material" }), material);
}

describe("PriceEditor", () => {
  it("offers only materials without a price here, and fixes the material once saved", async () => {
    show("finish", "Finish");
    await userEvent.click(await screen.findByRole("button", { name: "Add a material price" }));
    const forSelect = await screen.findByRole("combobox", { name: "For which material" });
    const options = within(forSelect)
      .getAllByRole("option")
      .map((option) => option.textContent);
    // Finish already has a Silver 925 price.
    expect(options).not.toContain("Silver 925");
    expect(options).toEqual(expect.arrayContaining(["Gold 18k", "Brass", "Standard resin", "Nylon PA12", "PLA"]));

    await userEvent.selectOptions(forSelect, "Brass");
    await userEvent.click(button("Fixed per piece"));
    await userEvent.type(field("Fixed per piece amount"), "8");
    await userEvent.click(button("Save price"));

    expect(await screen.findByText("Fixed: €8.00 per piece")).toBeInTheDocument();
    expect(screen.getByText("Saved. New quotes use this price; quotes already given keep theirs.")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Edit Brass price" }));
    expect(await screen.findByRole("heading", { name: "Brass price" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "For which material" })).not.toBeInTheDocument();
  });

  it("saves a Labour block with time per measure and shows it in words", async () => {
    show("polishing", "Polishing");
    await newMaterialPrice("Brass");
    await userEvent.click(button("Labour"));
    await userEvent.type(field("Labour base time"), "5");
    await userEvent.click(button("Labour add time per measure"));
    await userEvent.type(field("Labour extra minutes"), "1");
    await userEvent.selectOptions(choice("Labour extra time unit"), "cm2");
    await userEvent.type(field("Labour hourly rate"), "30");
    await userEvent.clear(field("Failure allowance"));
    await userEvent.type(field("Failure allowance"), "2");
    await userEvent.click(button("Save price"));

    expect(await screen.findByText("Labour: 5 min, plus 1 min per cm² of surface area, at €30.00 an hour")).toBeInTheDocument();
    expect(screen.getByText("Failure allowance: 2%")).toBeInTheDocument();
    expect(screen.getByText("Saved. New quotes use this price; quotes already given keep theirs.")).toBeInTheDocument();
  });

  it("shows and saves a rate of six decimals exactly as typed", async () => {
    const requests: Request[] = [];
    server.events.on("request:start", ({ request }) => requests.push(request.clone()));
    try {
      show("print", "Print");
      await newMaterialPrice("Brass");
      await userEvent.click(button("Rate per measure"));
      // The measure first: changing it clears a unit of another kind.
      await userEvent.selectOptions(choice("Rate per measure measure"), "volume");
      await userEvent.selectOptions(choice("Rate per measure unit"), "mm3");
      await userEvent.type(field("Rate per measure rate"), "0.000125");
      expect(field("Rate per measure rate")).toHaveValue("0.000125");
      await userEvent.click(button("Save price"));

      expect(await screen.findByText("Rate: €0.000125 per mm³ of volume")).toBeInTheDocument();
      const put = requests.find((request) => request.method === "PUT" && new URL(request.url).pathname === `/pricing/step-types/${idOf("print")}/prices`);
      expect(put).toBeDefined();
      expect(await put!.json()).toMatchObject({
        failure_percent: "0",
        blocks: [{ kind: "per_measure", measure: "volume", unit: "mm3", rate: "0.000125" }],
      });
    } finally {
      server.events.removeAllListeners();
    }
  });

  it("puts each of erp-api's two refusals under its own field, keeps what was typed, and focuses the first", async () => {
    show("print", "Print");
    await newMaterialPrice("Brass");
    await userEvent.click(button("Material"));
    await userEvent.selectOptions(choice("Material which material"), "PLA");
    await userEvent.type(field("Material loss"), "0");
    await userEvent.click(button("Fixed per piece"));
    await userEvent.type(field("Fixed per piece amount"), "1");
    await userEvent.click(button("Rate per measure"));
    await userEvent.selectOptions(choice("Rate per measure unit"), "cm2");
    await userEvent.type(field("Rate per measure rate"), "0.5");

    server.use(
      http.put(
        `${FAKE_API_URL}/pricing/step-types/:id/prices`,
        () =>
          HttpResponse.json(
            {
              type: "urn:problem:step-price-invalid",
              title: "Some of the price's blocks can't be used",
              status: 400,
              code: "step_price_invalid",
              errors: [
                { path: "blocks.0.source.material_id", code: "density_missing", message: "The material has no density." },
                { path: "blocks.2.unit", code: "unit_wrong_dimension", message: "Not a unit of area." },
              ],
            },
            { status: 400, headers: { "Content-Type": "application/problem+json" } },
          ),
      ),
    );
    await userEvent.click(button("Save price"));

    const material = await screen.findByText("PLA has no density, so it can't be charged by weight");
    const unit = screen.getByText("That unit can't measure surface area. Pick a unit of area");
    expect(choice("Material which material")).toHaveAccessibleDescription("PLA has no density, so it can't be charged by weight");
    expect(choice("Rate per measure unit")).toHaveAccessibleDescription("That unit can't measure surface area. Pick a unit of area");
    expect(material).toBeInTheDocument();
    expect(unit).toBeInTheDocument();
    expect(screen.getByText("This price wasn’t saved. Fix what’s marked, then save again.")).toBeInTheDocument();

    await waitFor(() => expect(choice("Material which material")).toHaveFocus());
    // Nothing typed is lost.
    expect(choice("Material which material")).toHaveValue(fakeMaterialId("PLA"));
    expect(field("Material loss")).toHaveValue("0");
    expect(field("Fixed per piece amount")).toHaveValue("1");
    expect(choice("Rate per measure unit")).toHaveValue("cm2");
    expect(field("Rate per measure rate")).toHaveValue("0.5");
  });

  it("shows a refusal about a block that is gone at the top, with erp-api's own message", async () => {
    startPricing("packing");
    show("packing", "Packing");
    await userEvent.click(await screen.findByRole("button", { name: "Add a default price" }));
    await userEvent.click(button("Fixed per piece"));
    await userEvent.type(field("Fixed per piece amount"), "1");

    server.use(
      http.put(`${FAKE_API_URL}/pricing/step-types/:id/prices`, () =>
        HttpResponse.json(
          {
            type: "urn:problem:step-price-invalid",
            title: "Some of the price's blocks can't be used",
            status: 400,
            code: "step_price_invalid",
            errors: [{ path: "blocks.4.unit", code: "unit_unknown", message: "Block 5 uses a unit that is gone." }],
          },
          { status: 400, headers: { "Content-Type": "application/problem+json" } },
        ),
      ),
    );
    await userEvent.click(button("Save price"));

    expect(await screen.findByText("Block 5 uses a unit that is gone.")).toBeInTheDocument();
    expect(field("Fixed per piece amount")).toHaveValue("1");
  });

  it("doesn't offer a second Setup, and turns Add a block off at 10 blocks", async () => {
    startPricing("packing");
    show("packing", "Packing");
    await userEvent.click(await screen.findByRole("button", { name: "Add a default price" }));

    await userEvent.click(button("Setup per run"));
    expect(button("Setup per run · already added")).toBeDisabled();
    expect(button("Batch")).toBeEnabled();

    for (let added = 1; added < 10; added += 1) await userEvent.click(button("Fixed per piece"));
    expect(button("Fixed per piece")).toBeDisabled();
    expect(button("Labour")).toBeDisabled();
    expect(screen.getByText("A price has at most 10 blocks.")).toBeInTheDocument();
  });

  it("moves a block down and up again, and removes a card", async () => {
    startPricing("packing");
    show("packing", "Packing");
    await userEvent.click(await screen.findByRole("button", { name: "Add a default price" }));
    await userEvent.click(button("Fixed per piece"));
    await userEvent.click(button("Setup per run"));

    const order = () => screen.getAllByRole("button", { name: /^Move .* up$/ }).map((up) => up.getAttribute("aria-label"));
    expect(order()).toEqual(["Move Fixed per piece up", "Move Setup per run up"]);
    expect(button("Move Fixed per piece up")).toBeDisabled();

    await userEvent.click(button("Move Fixed per piece down"));
    expect(order()).toEqual(["Move Setup per run up", "Move Fixed per piece up"]);
    await userEvent.click(button("Move Fixed per piece up"));
    expect(order()).toEqual(["Move Fixed per piece up", "Move Setup per run up"]);

    await userEvent.click(button("Remove Setup per run"));
    expect(screen.queryByRole("group", { name: "Setup per run" })).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Fixed per piece" })).toBeInTheDocument();
  });

  it("keeps a batch size as typed, and marks it on Save", async () => {
    startPricing("packing");
    show("packing", "Packing");
    await userEvent.click(await screen.findByRole("button", { name: "Add a default price" }));
    await userEvent.click(button("Batch"));
    const size = field("Batch pieces per batch");
    await userEvent.clear(size);
    await userEvent.type(size, "1a");
    expect(size).toHaveValue("1a");

    await userEvent.click(button("Save price"));
    expect(await screen.findByText("Use a whole number from 1 to 10000")).toBeInTheDocument();
    expect(field("Batch pieces per batch")).toHaveValue("1a");
  });

  it("keeps focus on the card that was moved, and near the one that was removed", async () => {
    startPricing("packing");
    show("packing", "Packing");
    await userEvent.click(await screen.findByRole("button", { name: "Add a default price" }));
    await userEvent.click(button("Fixed per piece"));
    await userEvent.click(button("Setup per run"));
    await userEvent.click(button("Labour"));

    // Fixed, Setup, Labour. Into the middle, the same button stays focused on the moved card.
    await userEvent.click(button("Move Labour up"));
    expect(button("Move Labour up")).toHaveFocus();
    // Fixed, Labour, Setup. At the top Move up is disabled, so focus goes to Move down.
    await userEvent.click(button("Move Labour up"));
    expect(button("Move Labour down")).toHaveFocus();
    // Labour, Fixed, Setup. At the bottom Move down is disabled, so focus goes to Move up.
    await userEvent.click(button("Move Fixed per piece down"));
    expect(button("Move Fixed per piece up")).toHaveFocus();

    // Labour, Setup, Fixed. Removing a card focuses the Remove button of the card before it.
    await userEvent.click(button("Remove Fixed per piece"));
    expect(button("Remove Setup per run")).toHaveFocus();
    // Labour, Setup. Removing the first card focuses the new first card's.
    await userEvent.click(button("Remove Labour"));
    expect(button("Remove Setup per run")).toHaveFocus();
    // With no card left, focus goes to the first Add a block button.
    await userEvent.click(button("Remove Setup per run"));
    expect(button("Material")).toHaveFocus();
  });

  it("leaves without asking when nothing changed, and asks first when something did", async () => {
    startPricing("packing");
    const dirty = vi.fn();
    show("packing", "Packing", dirty);
    await userEvent.click(await screen.findByRole("button", { name: "Add a default price" }));
    await userEvent.click(button("Cancel"));
    expect(await screen.findByText("No prices yet")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    await userEvent.click(button("Add a default price"));
    await userEvent.click(button("Fixed per piece"));
    await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(true));
    await userEvent.click(button("Cancel"));
    const asking = await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    await userEvent.click(within(asking).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(button("Save price")).toBeInTheDocument();

    await userEvent.click(button("Cancel"));
    await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard changes" }));
    expect(await screen.findByText("No prices yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save price" })).not.toBeInTheDocument();
    await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false));
  });

  it("closes with a note and the not-priced state when someone stopped pricing the step meanwhile", async () => {
    startPricing("packing");
    show("packing", "Packing");
    await userEvent.click(await screen.findByRole("button", { name: "Add a default price" }));
    await userEvent.click(button("Fixed per piece"));
    await userEvent.type(field("Fixed per piece amount"), "8");

    // Another tab stops pricing it (it has no price, so erp-api allows it).
    fakeState().pricing.setGroup(idOf("packing"), { summary_group: null });
    await userEvent.click(button("Save price"));

    expect(await screen.findByText("Someone stopped pricing Packing, so it can't have a price.")).toBeInTheDocument();
    expect(await screen.findByText("Not priced: it runs, but quotes never charge it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save price" })).not.toBeInTheDocument();
  });

  it("checks amounts before sending and sends nothing while one is wrong", async () => {
    startPricing("packing");
    const puts: string[] = [];
    server.events.on("request:start", ({ request }) => {
      if (request.method === "PUT") puts.push(request.url);
    });
    try {
      show("packing", "Packing");
      await userEvent.click(await screen.findByRole("button", { name: "Add a default price" }));
      await userEvent.click(button("Save price"));
      expect(await screen.findByText("Add at least one block")).toBeInTheDocument();

      await userEvent.click(button("Fixed per piece"));
      await userEvent.type(field("Fixed per piece amount"), "1,5");
      await userEvent.click(button("Save price"));
      expect(await screen.findByText("Use digits and a dot, with at most 6 decimals, like 0.85")).toBeInTheDocument();
      await waitFor(() => expect(field("Fixed per piece amount")).toHaveFocus());
      expect(field("Fixed per piece amount")).toHaveValue("1,5");
      expect(puts).toHaveLength(0);
    } finally {
      server.events.removeAllListeners();
    }
  });
});

/** A seeded material's id, by name. */
function fakeMaterialId(name: string): string {
  const page = fakeState().catalogItems.materials(new URLSearchParams());
  if (!page.ok) throw new Error("the fake has no materials");
  return page.body.data.find((material) => material.name === name)!.id;
}

/** Starts pricing a step in the fake, as another person would have before this screen opened. */
function startPricing(key: string) {
  fakeState().pricing.setGroup(idOf(key), { summary_group: "making" });
}
