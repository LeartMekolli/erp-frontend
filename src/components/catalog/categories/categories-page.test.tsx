import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CATALOG_EDITOR, CLERK, FAKE_API_URL, PRICING_READER, STAFF, WORKFLOW_EDITOR } from "../../../../test/fake-erp-api/seed";
import { fakeState } from "../../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../../test/media";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";

import { CategoriesPage } from "./categories-page";

const navigation = vi.hoisted(() => ({ notFound: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: navigation.replace }),
  usePathname: () => "/catalog/categories",
  notFound: navigation.notFound,
}));

interface Sent {
  method: string;
  path: string;
  body: Record<string, unknown>;
}

/** The changes to categories that were sent, in order. */
const sent: Sent[] = [];

beforeEach(() => {
  setScreenWidth(1280);
  navigation.notFound.mockReset();
  navigation.push.mockReset();
  navigation.replace.mockReset();
  sent.length = 0;
  server.events.on("request:start", ({ request }) => {
    const path = new URL(request.url).pathname;
    if (request.method !== "GET" && path.startsWith("/catalog/categories")) {
      void request
        .clone()
        .text()
        .then((text) => sent.push({ method: request.method, path, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} }));
    }
  });
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.unstubAllGlobals();
});

const rowOf = async (name: string) => within((await screen.findByRole("button", { name })).closest("tr")!);
const cellsOf = (row: ReturnType<typeof within>) => row.getAllByRole("cell").map((cell: HTMLElement) => cell.textContent);

/** Makes a retired category in the fake API. */
function makeRetired(): void {
  const made = fakeState().catalogItems.createCategory({ name: "Old resin" }, null);
  if (!made.ok) throw new Error("no Old resin");
  const retired = fakeState().catalogItems.updateCategory(made.body.id, { active: false });
  if (!retired.ok) throw new Error("Old resin wasn't retired");
}

describe("CategoriesPage", () => {
  it("has one h1 and the columns Category, Workflow, Files must have and Products", async () => {
    renderAs(STAFF, <CategoriesPage />);
    expect(await screen.findByRole("heading", { level: 1, name: "Categories" })).toBeInTheDocument();
    await rowOf("Printed parts");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getAllByRole("columnheader").map((head) => head.textContent)).toEqual(["Category", "Workflow", "Files must have", "Products"]);
  });

  it("reads each category's workflow, the measures its files must have, in words, and its products", async () => {
    renderAs(STAFF, <CategoriesPage />);
    // In the fake, Printed parts goes through "Standard production".
    expect(cellsOf(await rowOf("Printed parts"))).toEqual(["Printed parts", "Standard production", "Volume, Surface area", "3"]);
    // A category with no workflow and no measures says so, never blank.
    expect(cellsOf(await rowOf("Assemblies"))).toEqual(["Assemblies", "None", "None", "1"]);
  });

  it("never shows a key", async () => {
    renderAs(STAFF, <CategoriesPage />);
    await rowOf("Printed parts");
    for (const key of ["printed_parts", "cast_metal_parts", "assemblies", "volume", "surface_area"]) expect(screen.queryByText(key)).not.toBeInTheDocument();
  });

  it("opens a category's panel from its row and keeps the address", async () => {
    const before = window.location.href;
    renderAs(STAFF, <CategoriesPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Printed parts" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Printed parts" })).toBeInTheDocument();
    expect(window.location.href).toBe(before);
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("says what an empty list holds, and offers New category", async () => {
    server.use(http.get(`${FAKE_API_URL}/catalog/categories`, () => HttpResponse.json({ data: [] })));
    renderAs(STAFF, <CategoriesPage />);
    expect(await screen.findByText("No active categories")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "New category" })).toHaveLength(2);
  });

  it("shows a way to try again when the list can't be loaded", async () => {
    // The page also asks for every category (include_retired) at the same moment, so fail only the list on screen, once.
    let failed = false;
    server.use(
      http.get(`${FAKE_API_URL}/catalog/categories`, ({ request }) => {
        if (failed || new URL(request.url).searchParams.has("include_retired")) return;
        failed = true;
        return HttpResponse.json({ type: "about:blank", title: "Error", status: 500 }, { status: 500 });
      }),
    );
    renderAs(STAFF, <CategoriesPage />);
    expect(await screen.findByText("Categories couldn’t be loaded.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Printed parts" })).toBeInTheDocument();
  });

  it("shows a loading state before the list comes", async () => {
    server.use(
      http.get(`${FAKE_API_URL}/catalog/categories`, async () => {
        await delay("infinite");
        return HttpResponse.json({ data: [] });
      }),
    );
    renderAs(STAFF, <CategoriesPage />);
    expect(await screen.findByRole("status", { name: "Loading categories" })).toBeInTheDocument();
  });

  it("hides retired categories until Show retired is on, then lists them marked Retired", async () => {
    makeRetired();
    renderAs(STAFF, <CategoriesPage />);
    await rowOf("Printed parts");
    expect(screen.queryByRole("button", { name: "Old resin" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("switch", { name: "Show retired" }));
    const old = await rowOf("Old resin");
    expect(old.getByText("Retired")).toBeInTheDocument();
  });

  describe("New category", () => {
    it("sends the name and the measures it needs, and no key", async () => {
      renderAs(STAFF, <CategoriesPage />);
      await userEvent.click(await screen.findByRole("button", { name: "New category" }));
      expect(await screen.findByRole("heading", { level: 2, name: "New category" })).toBeInTheDocument();
      await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "Resin figurines");
      await userEvent.click(screen.getByRole("checkbox", { name: "Volume" }));
      await userEvent.click(screen.getByRole("button", { name: "Create category" }));

      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]).toMatchObject({ method: "POST", path: "/catalog/categories", body: { name: "Resin figurines", required_measures: ["volume"] } });
      expect(sent[0]!.body).not.toHaveProperty("key");
      // The panel goes to the category it made, and the list has it.
      expect(await screen.findByRole("heading", { level: 2, name: "Resin figurines" })).toBeInTheDocument();
      expect(await screen.findByRole("button", { name: "Resin figurines" })).toBeInTheDocument();
    });

    it("asks for a name before sending anything", async () => {
      renderAs(STAFF, <CategoriesPage />);
      await userEvent.click(await screen.findByRole("button", { name: "New category" }));
      await userEvent.click(await screen.findByRole("checkbox", { name: "Volume" }));
      await userEvent.click(screen.getByRole("button", { name: "Create category" }));
      expect(await screen.findByText("Enter a name.")).toBeInTheDocument();
      expect(sent).toHaveLength(0);
    });

    it("says a taken name is taken, and Open takes the person to that category", async () => {
      renderAs(STAFF, <CategoriesPage />);
      await userEvent.click(await screen.findByRole("button", { name: "New category" }));
      await userEvent.type(await screen.findByRole("textbox", { name: "Name" }), "printed parts");
      await userEvent.click(screen.getByRole("button", { name: "Create category" }));
      expect(await screen.findByText("Printed parts already exists.")).toBeInTheDocument();
      // The name was typed, so leaving asks first.
      await userEvent.click(screen.getByRole("button", { name: "Open Printed parts" }));
      await userEvent.click(within(await screen.findByRole("dialog", { name: "Discard this new category?" })).getByRole("button", { name: "Discard" }));
      expect(await screen.findByRole("heading", { level: 2, name: "Printed parts" })).toBeInTheDocument();
    });

    it("says a retired category has the name, and Open it shows retired ones and opens that one", async () => {
      makeRetired();
      renderAs(STAFF, <CategoriesPage />);
      await userEvent.click(await screen.findByRole("button", { name: "New category" }));
      await userEvent.type(await screen.findByRole("textbox", { name: "Name" }), "Old resin");
      await userEvent.click(screen.getByRole("button", { name: "Create category" }));
      expect(await screen.findByText("Old resin already exists, retired.")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Open it" }));
      await userEvent.click(within(await screen.findByRole("dialog", { name: "Discard this new category?" })).getByRole("button", { name: "Discard" }));
      expect(await screen.findByRole("heading", { level: 2, name: "Old resin" })).toBeInTheDocument();
      expect(await screen.findByRole("button", { name: "Old resin" })).toBeInTheDocument();
      expect(screen.getByRole("switch", { name: "Show retired" })).toBeChecked();
    });
  });

  describe("permissions", () => {
    it("isn't found without catalog.read", async () => {
      renderAs(CLERK, <CategoriesPage />);
      await waitFor(() => expect(navigation.notFound).toHaveBeenCalled());
    });

    it("has no New category without catalog.write", async () => {
      renderAs(PRICING_READER, <CategoriesPage />);
      await rowOf("Printed parts");
      expect(screen.queryByRole("button", { name: "New category" })).not.toBeInTheDocument();
    });

    it("has no Workflow column without workflow.read", async () => {
      renderAs(CATALOG_EDITOR, <CategoriesPage />);
      await rowOf("Printed parts");
      expect(screen.getAllByRole("columnheader").map((head) => head.textContent)).toEqual(["Category", "Files must have", "Products"]);
      expect(screen.queryByText("Standard production")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "New category" })).toBeInTheDocument();
    });

    it("lists a workflow editor's categories with the Workflow column", async () => {
      renderAs(WORKFLOW_EDITOR, <CategoriesPage />);
      expect(cellsOf(await rowOf("Printed parts"))[1]).toBe("Standard production");
      expect(screen.queryByRole("button", { name: "New category" })).not.toBeInTheDocument();
    });
  });

  describe("on a phone", () => {
    it("stacks each row: the name with its workflow, measures and products below", async () => {
      setScreenWidth(375);
      renderAs(STAFF, <CategoriesPage />);
      const row = await rowOf("Printed parts");
      // Only the name's heading is left, and it is for screen readers.
      expect(screen.getAllByRole("columnheader").map((head) => head.textContent)).toEqual(["Category"]);
      expect(row.getByText("Workflow: Standard production")).toBeInTheDocument();
      expect(row.getByText("Files must have: Volume, Surface area")).toBeInTheDocument();
      expect(row.getByText("3 products")).toBeInTheDocument();
    });
  });
});
