import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetArrivalNotes } from "@/lib/navigation/arrival-note";

import { takeArrivalNote } from "../../../../test/arrival-note";
import { ASSEMBLY_CATEGORY_ID, CAST_CATEGORY_ID, NAMEPLATE_ID, PRINTED_CATEGORY_ID } from "../../../../test/fake-erp-api/catalog-items";
import { FAKE_API_URL, PRICING_READER, STAFF, WORKFLOW_EDITOR } from "../../../../test/fake-erp-api/seed";
import { fakeState } from "../../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../../test/media";
import { server } from "../../../../test/msw";
import { renderAs, WithMe } from "../../../../test/render";

import { CategoryPanel } from "./category-panel";

const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: vi.fn() }),
  usePathname: () => "/catalog/categories",
}));

interface Sent {
  method: string;
  path: string;
  body: Record<string, unknown>;
}

/** The changes to categories and their workflows that were sent, in order. */
const sent: Sent[] = [];
const sentTo = (prefix: string) => sent.filter((one) => one.path.startsWith(prefix));

beforeEach(() => {
  setScreenWidth(1280);
  navigation.push.mockClear();
  sent.length = 0;
  server.events.on("request:start", ({ request }) => {
    const path = new URL(request.url).pathname;
    if (request.method !== "GET" && (path.startsWith("/catalog/categories") || path.startsWith("/workflow/categories"))) {
      void request
        .clone()
        .text()
        .then((text) => sent.push({ method: request.method, path, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} }));
    }
  });
});
afterEach(() => {
  resetArrivalNotes();
  server.events.removeAllListeners();
  vi.unstubAllGlobals();
});

/** What the Categories page does with the panel: it holds which category is open, and the panel asks to close or switch. */
function Host({ initial, canWrite = true, canWorkflow = { read: true, write: true } }: { initial: string | null; canWrite?: boolean; canWorkflow?: { read: boolean; write: boolean } }) {
  const [id, setId] = useState<string | null>(initial);
  return (
    <WithMe>
      <CategoryPanel categoryId={id} canWrite={canWrite} canWorkflow={canWorkflow} onClose={() => setId(null)} onOpen={setId} />
    </WithMe>
  );
}

const heading = (name: string) => screen.findByRole("heading", { level: 2, name });
const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));

/** Makes a category with no products, in the fake API, and gives its id. */
function makeEmpty(measures: string[] = []): string {
  const made = fakeState().catalogItems.createCategory({ name: "Resin figurines", required_measures: measures }, null);
  if (!made.ok) throw new Error("no Resin figurines");
  return made.body.id;
}

const problem = (status: number, extra: Record<string, unknown>) => HttpResponse.json({ type: "about:blank", title: "Refused", status, ...extra }, { status, headers: { "content-type": "application/problem+json" } });

describe("CategoryPanel", () => {
  describe("an existing category", () => {
    it("shows its name, the measures as a checklist in words, how many products are in it and its workflow", async () => {
      renderAs(STAFF, <Host initial={PRINTED_CATEGORY_ID} />);
      await heading("Printed parts");
      expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Printed parts");

      const boxes = screen.getAllByRole("checkbox");
      expect(boxes.map((box) => box.getAttribute("aria-checked"))).toEqual(["true", "true", "false", "false", "false"]);
      expect(screen.getByRole("checkbox", { name: "Volume" })).toBeChecked();
      expect(screen.getByRole("checkbox", { name: "Surface area" })).toBeChecked();
      for (const name of ["Size across (x)", "Size across (y)", "Size across (z)"]) expect(screen.getByRole("checkbox", { name })).not.toBeChecked();

      const products = within(screen.getByRole("heading", { name: "Products in it" }).closest("section")!);
      expect(products.getByRole("link", { name: "3 products" })).toHaveAttribute("href", "/catalog");

      const workflow = within(screen.getByRole("heading", { name: "Workflow" }).closest("section")!);
      expect(workflow.getByText("Standard production")).toBeInTheDocument();
    });

    it("never shows a key", async () => {
      renderAs(STAFF, <Host initial={PRINTED_CATEGORY_ID} />);
      await heading("Printed parts");
      for (const key of ["printed_parts", "volume", "surface_area", "bounding_box_x"]) expect(screen.queryByText(key)).not.toBeInTheDocument();
    });

    it("offers a measure the category already needs besides the 3D ones", async () => {
      const id = makeEmpty(["page_count"]);
      renderAs(STAFF, <Host initial={id} />);
      await heading("Resin figurines");
      expect(screen.getAllByRole("checkbox").map((box) => box.getAttribute("aria-checked"))).toEqual(["false", "false", "false", "false", "false", "true"]);
      expect(screen.getByRole("checkbox", { name: "Page count" })).toBeChecked();
    });

    it("says None for a category with no workflow", async () => {
      renderAs(STAFF, <Host initial={ASSEMBLY_CATEGORY_ID} />);
      await heading("Assemblies");
      expect(within(screen.getByRole("heading", { name: "Workflow" }).closest("section")!).getByText("None")).toBeInTheDocument();
    });

    it("says No products for a category nothing is in, as text and not a link", async () => {
      const id = makeEmpty();
      renderAs(STAFF, <Host initial={id} />);
      expect(await screen.findByText("No products")).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "No products" })).not.toBeInTheDocument();
    });

    it("leaves the category for /catalog on a plain click on its products", async () => {
      renderAs(STAFF, <Host initial={PRINTED_CATEGORY_ID} />);
      await heading("Printed parts");
      const link = screen.getByRole("link", { name: "3 products" });
      // jsdom can't navigate: the click only leaves the note.
      link.addEventListener("click", (event) => event.preventDefault());
      await userEvent.click(link);
      expect(takeArrivalNote("/catalog")).toEqual({ catalogCategory: PRINTED_CATEGORY_ID });
    });

    it("leaves no note for a click that opens another tab", async () => {
      renderAs(STAFF, <Host initial={PRINTED_CATEGORY_ID} />);
      await heading("Printed parts");
      const link = screen.getByRole("link", { name: "3 products" });
      link.addEventListener("click", (event) => event.preventDefault());
      fireEvent.click(link, { ctrlKey: true });
      fireEvent.click(link, { metaKey: true });
      expect(takeArrivalNote("/catalog")).toBeNull();
    });

    it("renames, sending only the name", async () => {
      renderAs(STAFF, <Host initial={ASSEMBLY_CATEGORY_ID} />);
      await heading("Assemblies");
      expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
      await userEvent.clear(screen.getByRole("textbox", { name: "Name" }));
      await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "Sets");
      await click("Save");
      await waitFor(() => expect(sentTo("/catalog/categories")).toHaveLength(1));
      expect(sent[0]).toMatchObject({ method: "PATCH", path: `/catalog/categories/${ASSEMBLY_CATEGORY_ID}`, body: { name: "Sets" } });
      expect(await heading("Sets")).toBeInTheDocument();
      expect(await screen.findByText("Saved.")).toBeInTheDocument();
    });

    it("changes the measures, sending only them", async () => {
      renderAs(STAFF, <Host initial={PRINTED_CATEGORY_ID} />);
      await heading("Printed parts");
      await userEvent.click(screen.getByRole("checkbox", { name: "Surface area" }));
      await userEvent.click(screen.getByRole("checkbox", { name: "Size across (x)" }));
      await click("Save");
      await waitFor(() => expect(sentTo("/catalog/categories")).toHaveLength(1));
      expect(sent[0]!.body).toEqual({ required_measures: ["volume", "bounding_box_x"] });
    });

    it("says a name another category has is taken, and Open goes there after asking about the changes", async () => {
      renderAs(STAFF, <Host initial={ASSEMBLY_CATEGORY_ID} />);
      await heading("Assemblies");
      await userEvent.clear(screen.getByRole("textbox", { name: "Name" }));
      await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "printed parts");
      await click("Save");
      expect(await screen.findByText("Printed parts already exists.")).toBeInTheDocument();
      await click("Open Printed parts");
      const prompt = await screen.findByRole("dialog", { name: "Discard changes to Assemblies?" });
      await userEvent.click(within(prompt).getByRole("button", { name: "Discard" }));
      expect(await heading("Printed parts")).toBeInTheDocument();
    });

    it("asks before closing with changes, and keeps them when told to keep editing", async () => {
      renderAs(STAFF, <Host initial={PRINTED_CATEGORY_ID} />);
      await heading("Printed parts");
      await userEvent.type(screen.getByRole("textbox", { name: "Name" }), " x");
      await click("Cancel");
      const prompt = await screen.findByRole("dialog", { name: "Discard changes to Printed parts?" });
      await userEvent.click(within(prompt).getByRole("button", { name: "Keep editing" }));
      expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Printed parts x");
      await click("Cancel");
      await userEvent.click(within(await screen.findByRole("dialog", { name: "Discard changes to Printed parts?" })).getByRole("button", { name: "Discard" }));
      await waitFor(() => expect(screen.queryByRole("heading", { level: 2, name: "Printed parts" })).not.toBeInTheDocument());
    });

    describe("a click on its products while the panel holds changes", () => {
      it("asks first, and Keep editing keeps the change, goes nowhere and leaves no note", async () => {
        renderAs(STAFF, <Host initial={PRINTED_CATEGORY_ID} />);
        await heading("Printed parts");
        await userEvent.type(screen.getByRole("textbox", { name: "Name" }), " x");
        await userEvent.click(screen.getByRole("link", { name: "3 products" }));
        await userEvent.click(within(await screen.findByRole("dialog", { name: "Leave without saving?" })).getByRole("button", { name: "Keep editing" }));
        expect(navigation.push).not.toHaveBeenCalled();
        expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Printed parts x");
        expect(takeArrivalNote("/catalog")).toBeNull();
      });

      it("goes to /catalog on Leave, with the category's note so the list opens filtered", async () => {
        renderAs(STAFF, <Host initial={PRINTED_CATEGORY_ID} />);
        await heading("Printed parts");
        await userEvent.type(screen.getByRole("textbox", { name: "Name" }), " x");
        await userEvent.click(screen.getByRole("link", { name: "3 products" }));
        await userEvent.click(within(await screen.findByRole("dialog", { name: "Leave without saving?" })).getByRole("button", { name: "Leave" }));
        expect(navigation.push).toHaveBeenCalledWith("/catalog");
        expect(takeArrivalNote("/catalog")).toEqual({ catalogCategory: PRINTED_CATEGORY_ID });
      });
    });

    it("closes with no question when nothing changed", async () => {
      renderAs(STAFF, <Host initial={PRINTED_CATEGORY_ID} />);
      await heading("Printed parts");
      await click("Cancel");
      await waitFor(() => expect(screen.queryByRole("heading", { level: 2, name: "Printed parts" })).not.toBeInTheDocument());
    });
  });

  describe("measures a product's model lacks", () => {
    it("says which product has no such measure, in words", async () => {
      server.use(http.patch(`${FAKE_API_URL}/catalog/categories/:id`, () => problem(409, { code: "measure_missing", products: [{ id: NAMEPLATE_ID, name: "Nameplate" }] })));
      renderAs(STAFF, <Host initial={ASSEMBLY_CATEGORY_ID} />);
      await heading("Assemblies");
      await userEvent.click(screen.getByRole("checkbox", { name: "Volume" }));
      await click("Save");
      expect(await screen.findByText("Nameplate's model has no volume, so it can't be required.")).toBeInTheDocument();
      // What was picked stays, and Save is still possible.
      expect(screen.getByRole("checkbox", { name: "Volume" })).toBeChecked();
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    });

    it("lists the products when there are several", async () => {
      server.use(
        http.patch(`${FAKE_API_URL}/catalog/categories/:id`, () =>
          problem(409, {
            code: "measure_missing",
            products: [
              { id: NAMEPLATE_ID, name: "Nameplate" },
              { id: "11111111-0000-4000-8000-0000000000aa", name: "Desk tidy" },
            ],
          }),
        ),
      );
      renderAs(STAFF, <Host initial={ASSEMBLY_CATEGORY_ID} />);
      await heading("Assemblies");
      await userEvent.click(screen.getByRole("checkbox", { name: "Surface area" }));
      await click("Save");
      expect(await screen.findByText("These products' models have no surface area, so it can't be required:")).toBeInTheDocument();
      const alert = within(screen.getByText("These products' models have no surface area, so it can't be required:").closest("[role=alert]") as HTMLElement);
      expect(alert.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Nameplate", "Desk tidy"]);
    });
  });

  describe("retiring", () => {
    it("with products in it, the dialog says how many and nothing changes", async () => {
      renderAs(STAFF, <Host initial={PRINTED_CATEGORY_ID} />);
      await heading("Printed parts");
      await click("Retire");
      await userEvent.click(within(await screen.findByRole("dialog", { name: "Retire Printed parts?" })).getByRole("button", { name: "Retire" }));
      const refusal = await screen.findByRole("dialog", { name: "Printed parts is still used, so it can't be retired:" });
      expect(within(refusal).getByText("Products: 3 products")).toBeInTheDocument();
      await userEvent.click(within(refusal).getByRole("button", { name: "Got it" }));
      expect(screen.getByRole("button", { name: "Retire" })).toBeInTheDocument();
      expect(screen.queryByText("Retired")).not.toBeInTheDocument();
    });

    it("an empty category retires and comes back", async () => {
      const id = makeEmpty();
      renderAs(STAFF, <Host initial={id} />);
      await heading("Resin figurines");
      await click("Retire");
      await userEvent.click(within(await screen.findByRole("dialog", { name: "Retire Resin figurines?" })).getByRole("button", { name: "Retire" }));
      expect(await screen.findByText("Retired")).toBeInTheDocument();
      expect(sentTo("/catalog/categories").at(-1)).toMatchObject({ method: "PATCH", body: { active: false } });

      await click("Bring back");
      await waitFor(() => expect(screen.queryByText("Retired")).not.toBeInTheDocument());
      expect(sentTo("/catalog/categories").at(-1)).toMatchObject({ method: "PATCH", body: { active: true } });
      expect(screen.getByRole("button", { name: "Retire" })).toBeInTheDocument();
    });
  });

  describe("changing the workflow", () => {
    it("lists the products with their own workflow as not affected", async () => {
      renderAs(STAFF, <Host initial={PRINTED_CATEGORY_ID} />);
      await heading("Printed parts");
      await click("Change workflow");
      const dialog = await screen.findByRole("dialog", { name: "Change workflow" });
      expect(within(dialog).getByText("Luna logo stand has its own workflow: not affected")).toBeInTheDocument();
      // The workflow it has now isn't offered again.
      expect(within(dialog).queryByRole("option", { name: "Standard production" })).not.toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
    });

    it("sets the picked workflow and shows it", async () => {
      renderAs(STAFF, <Host initial={PRINTED_CATEGORY_ID} />);
      await heading("Printed parts");
      await click("Change workflow");
      const dialog = within(await screen.findByRole("dialog", { name: "Change workflow" }));
      await dialog.findByRole("option", { name: "Cast metal parts" });
      await userEvent.selectOptions(dialog.getByLabelText("New workflow"), "Cast metal parts");
      await userEvent.click(dialog.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(sentTo("/workflow/categories")).toHaveLength(1));
      expect(sent.at(-1)).toMatchObject({ method: "PUT", path: `/workflow/categories/${PRINTED_CATEGORY_ID}/workflow` });
      expect(Object.keys(sent.at(-1)!.body)).toEqual(["workflow_id"]);
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Change workflow" })).not.toBeInTheDocument());
      expect(within(screen.getByRole("heading", { name: "Workflow" }).closest("section")!).getByText("Cast metal parts")).toBeInTheDocument();
    });

    it("without pricing.write, says which steps' prices would change, by their names", async () => {
      renderAs(WORKFLOW_EDITOR, <Host initial={PRINTED_CATEGORY_ID} canWrite={false} />);
      await heading("Printed parts");
      await click("Change workflow");
      const dialog = within(await screen.findByRole("dialog", { name: "Change workflow" }));
      await dialog.findByRole("option", { name: "Cast metal parts" });
      await userEvent.selectOptions(dialog.getByLabelText("New workflow"), "Cast metal parts");
      await userEvent.click(dialog.getByRole("button", { name: "Save" }));
      expect(await dialog.findByText("Saving this changes what customers are charged for Finish and Print, which needs permission to edit pricing.")).toBeInTheDocument();
      // Nothing changed: the workflow is still the old one. The open dialog hides the panel from the accessibility tree.
      expect(within(screen.getByRole("heading", { name: "Workflow", hidden: true }).closest("section")!).getByText("Standard production")).toBeInTheDocument();
    });

    it("says a priced step, never its key, when neither workflow has the step", async () => {
      server.use(http.put(`${FAKE_API_URL}/workflow/categories/:id/workflow`, () => problem(403, { code: "pricing_permission_required", steps: ["ghost_step"] })));
      renderAs(WORKFLOW_EDITOR, <Host initial={PRINTED_CATEGORY_ID} canWrite={false} />);
      await heading("Printed parts");
      await click("Change workflow");
      const dialog = within(await screen.findByRole("dialog", { name: "Change workflow" }));
      await dialog.findByRole("option", { name: "Cast metal parts" });
      await userEvent.selectOptions(dialog.getByLabelText("New workflow"), "Cast metal parts");
      await userEvent.click(dialog.getByRole("button", { name: "Save" }));
      expect(await dialog.findByText("Saving this changes what customers are charged for a priced step, which needs permission to edit pricing.")).toBeInTheDocument();
      expect(screen.queryByText(/ghost_step/)).not.toBeInTheDocument();
    });
  });

  describe("without permissions", () => {
    it("only shows the category when the person can't write", async () => {
      renderAs(PRICING_READER, <Host initial={PRINTED_CATEGORY_ID} canWrite={false} canWorkflow={{ read: false, write: false }} />);
      await heading("Printed parts");
      expect(screen.getByRole("textbox", { name: "Name" })).toHaveAttribute("readonly");
      for (const box of screen.getAllByRole("checkbox")) expect(box).toBeDisabled();
      for (const name of ["Save", "Retire", "Bring back", "Create category", "Cancel"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    });

    it("has no Workflow section without workflow.read", async () => {
      renderAs(STAFF, <Host initial={PRINTED_CATEGORY_ID} canWorkflow={{ read: false, write: false }} />);
      await heading("Printed parts");
      expect(screen.queryByRole("heading", { name: "Workflow" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Change workflow" })).not.toBeInTheDocument();
    });

    it("shows the workflow but no Change without workflow.write", async () => {
      renderAs(STAFF, <Host initial={CAST_CATEGORY_ID} canWorkflow={{ read: true, write: false }} />);
      await heading("Cast metal parts");
      expect(within(screen.getByRole("heading", { name: "Workflow" }).closest("section")!).getByText("Cast metal parts")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Change workflow" })).not.toBeInTheDocument();
    });
  });

  describe("a category that was removed", () => {
    it("says so instead of staying empty", async () => {
      renderAs(STAFF, <Host initial="3c111111-0000-4000-8000-0000000000ff" />);
      expect(await screen.findByText("This category was removed; reload the list")).toBeInTheDocument();
    });
  });
});
