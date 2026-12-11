import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { problemResponse, recordProductChanges, type SentChange } from "../../../../test/catalog-requests";
import { CAST_RING_ID, designFile, DRAFT_PRODUCT_ID, NAMEPLATE_ID } from "../../../../test/fake-erp-api/catalog-items";
import { CATALOG_EDITOR, FAKE_API_URL, PRICING_READER, STAFF } from "../../../../test/fake-erp-api/seed";
import { createFakeState, fakeState } from "../../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../../test/media";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";
import { REAL_UPLOAD, REAL_UPLOAD_TEST_MS } from "../../../../test/wait";

import { ProductPage } from "./product-page";

const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: vi.fn() }),
  usePathname: () => "/catalog/product",
  notFound: vi.fn(),
}));

/** The changes sent to products. */
const sent: SentChange[] = [];
/** The bodies of the files started with erp-api. */
const started: Record<string, unknown>[] = [];
/** The tab `window.open` hands back: opened blank inside the click, then sent to the signed link. */
const tab = { opener: "window" as unknown, location: { href: "" }, close: vi.fn() };
const opened = vi.fn<(url?: string | URL, target?: string) => Window>(() => tab as unknown as Window);

beforeEach(() => {
  setScreenWidth(1280);
  recordProductChanges(sent);
  navigation.push.mockClear();
  started.length = 0;
  server.events.on("request:start", ({ request }) => {
    if (request.method === "POST" && new URL(request.url).pathname === "/files") void request.clone().json().then((body: Record<string, unknown>) => started.push(body));
  });
  tab.opener = "window";
  tab.location.href = "";
  tab.close.mockClear();
  opened.mockClear();
  vi.spyOn(window, "open").mockImplementation(opened);
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const model = () => within(screen.getByRole("region", { name: "Model" }));
const ring = () => new File(["solid ring"], "ring.stl", { type: "model/stl" });

async function open(id: string, user = STAFF) {
  renderAs(user, <ProductPage id={id} />);
  await screen.findByRole("heading", { level: 1 });
}

/** Uploads ring.stl and waits until the server has measured it. */
async function uploadRing() {
  await userEvent.upload(await model().findByLabelText("Upload a new model"), ring());
  expect(await model().findByText("Ready", {}, REAL_UPLOAD)).toBeInTheDocument();
}

/** The block of the file being uploaded: its name's parent holds the status, the measures and the buttons. */
const newFile = () => within(screen.getByText("ring.stl").parentElement as HTMLElement);

describe("Model at rest", () => {
  it("names the pinned file and what was measured on it, in words", async () => {
    await open(NAMEPLATE_ID);
    expect(await model().findByText("nameplate.stl")).toBeInTheDocument();
    // Worded as the new order page words a file's measures.
    expect(model().getByText("Volume 1,240 mm³")).toBeInTheDocument();
    expect(model().getByText("Surface area 1,860 mm²")).toBeInTheDocument();
    expect(model().getByText("Size 22 × 18 × 4 mm")).toBeInTheDocument();
    expect(model().getByRole("button", { name: "Download" })).toBeInTheDocument();
  });

  it("asks for the link on click and opens it in a new tab", async () => {
    await open(NAMEPLATE_ID);
    await userEvent.click(await model().findByRole("button", { name: "Download" }));
    expect(opened).toHaveBeenCalledWith("", "_blank");
    await waitFor(() => expect(tab.location.href).toContain(designFile(1).version_id));
    expect(tab.opener).toBeNull();
    expect(tab.close).not.toHaveBeenCalled();
  });

  it("closes the tab and says so when there is no link", async () => {
    server.use(http.get(`${FAKE_API_URL}/files/:id/versions/:versionId/url`, () => problemResponse(404, { title: "Not found" })));
    await open(NAMEPLATE_ID);
    await userEvent.click(await model().findByRole("button", { name: "Download" }));
    expect(await model().findByText("The download link couldn't be made. Try again.")).toBeInTheDocument();
    expect(tab.close).toHaveBeenCalled();
  });

  it("says No model yet. when nothing is pinned", async () => {
    const answer = fakeState().catalogItems.product(NAMEPLATE_ID);
    if (!answer.ok) throw new Error("no Nameplate");
    server.use(http.get(`${FAKE_API_URL}/catalog/products/${NAMEPLATE_ID}`, () => HttpResponse.json({ ...answer.body, design_file: null })));
    await open(NAMEPLATE_ID);
    expect(await model().findByText("No model yet. Upload one so customers can order this product.")).toBeInTheDocument();
    expect(model().queryByRole("button", { name: "Download" })).not.toBeInTheDocument();
  });

  it("says A model is pinned. without file.read, with no name, measures or Download", async () => {
    await open(NAMEPLATE_ID, CATALOG_EDITOR);
    expect(await model().findByText("A model is pinned.")).toBeInTheDocument();
    expect(model().queryByText("nameplate.stl")).not.toBeInTheDocument();
    expect(model().queryByText(/mm/)).not.toBeInTheDocument();
    expect(model().queryByRole("button", { name: "Download" })).not.toBeInTheDocument();
    expect(model().queryByLabelText("Upload a new model")).not.toBeInTheDocument();
  });

  it("is read only without catalog.write: no upload", async () => {
    await open(NAMEPLATE_ID, PRICING_READER);
    expect(await model().findByText("A model is pinned.")).toBeInTheDocument();
    expect(model().queryByLabelText("Upload a new model")).not.toBeInTheDocument();
    expect(model().queryByRole("button", { name: /^Edit/ })).not.toBeInTheDocument();
  });

  it("shows a placeholder while the file loads, never an id", async () => {
    server.use(http.get(`${FAKE_API_URL}/files/:id`, () => new Promise<Response>(() => {})));
    await open(NAMEPLATE_ID);
    expect(model().getByRole("status", { name: "Loading the model" })).toBeInTheDocument();
    expect(model().queryByText(new RegExp(designFile(1).file_id))).not.toBeInTheDocument();
  });

  it("keeps a failed load inside the section, with Try again", async () => {
    let fail = true;
    server.use(http.get(`${FAKE_API_URL}/files/:id`, () => (fail ? problemResponse(500, { title: "Server Error" }) : undefined)));
    await open(NAMEPLATE_ID);
    expect(await model().findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Options" })).toBeInTheDocument();
    fail = false;
    await userEvent.click(model().getByRole("button", { name: "Try again" }));
    expect(await model().findByText("nameplate.stl")).toBeInTheDocument();
  });

  it("is only there for a ready-made product", async () => {
    await open(CAST_RING_ID);
    expect(screen.queryByRole("region", { name: "Model" })).not.toBeInTheDocument();
  });
});

describe("Upload a new model", () => {
  it(
    "uploads, shows what was measured, and Use this file pins it",
    async () => {
      await open(DRAFT_PRODUCT_ID);
      expect(await model().findByText("desk-tidy.stl")).toBeInTheDocument();
      await uploadRing();

      // It was declared in millimetres, the unit picker's first choice.
      expect(started).toEqual([expect.objectContaining({ kind: "design", declared_unit: "mm", name: "ring.stl" })]);
      expect(newFile().getByText("Volume 1,240 mm³")).toBeInTheDocument();
      expect(newFile().getByText("Size 22 × 18 × 4 mm")).toBeInTheDocument();
      // Nothing is pinned until Use this file.
      expect(sent).toHaveLength(0);
      expect(model().getByText("desk-tidy.stl")).toBeInTheDocument();

      await userEvent.click(model().getByRole("button", { name: "Use this file" }));
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]).toMatchObject({ method: "PUT", path: `/catalog/products/${DRAFT_PRODUCT_ID}/design-file` });
      expect(sent[0]!.body).toEqual({ file_version_id: expect.any(String) });

      // The new file is the pinned one now, and the upload is gone.
      await waitFor(() => expect(model().queryByText("desk-tidy.stl")).not.toBeInTheDocument());
      expect(await model().findByText("ring.stl")).toBeInTheDocument();
      expect(model().queryByRole("button", { name: "Use this file" })).not.toBeInTheDocument();
      expect(await model().findByLabelText("Upload a new model")).toBeInTheDocument();
    },
    REAL_UPLOAD_TEST_MS,
  );

  it(
    "declares the unit that was picked",
    async () => {
      await open(DRAFT_PRODUCT_ID);
      await userEvent.selectOptions(await model().findByLabelText("Drawn in"), "cm");
      await uploadRing();
      expect(started).toEqual([expect.objectContaining({ declared_unit: "cm" })]);
    },
    REAL_UPLOAD_TEST_MS,
  );

  it("shows Uploading as a real state, and Cancel drops it from the screen", async () => {
    // The start never answers, so the upload stays where it began.
    server.use(http.post(`${FAKE_API_URL}/files`, () => new Promise<Response>(() => {})));
    await open(DRAFT_PRODUCT_ID);
    await userEvent.upload(await model().findByLabelText("Upload a new model"), ring());
    expect(await model().findByText("Uploading… 0%")).toBeInTheDocument();
    expect(model().getByText("ring.stl")).toBeInTheDocument();
    expect(model().queryByRole("button", { name: "Use this file" })).not.toBeInTheDocument();

    await userEvent.click(model().getByRole("button", { name: "Cancel" }));
    expect(model().queryByText("ring.stl")).not.toBeInTheDocument();
    expect(model().getByLabelText("Upload a new model")).toBeInTheDocument();
    expect(sent).toHaveLength(0);
  });

  it("says Upload failed. with Try again, and Cancel", async () => {
    server.use(http.post(`${FAKE_API_URL}/files`, () => problemResponse(500, { title: "Server Error" }), { once: true }));
    await open(DRAFT_PRODUCT_ID);
    await userEvent.upload(await model().findByLabelText("Upload a new model"), ring());
    expect(await model().findByText("Upload failed.")).toBeInTheDocument();
    expect(model().getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(model().queryByRole("button", { name: "Use this file" })).not.toBeInTheDocument();
    await userEvent.click(model().getByRole("button", { name: "Cancel" }));
    expect(model().getByLabelText("Upload a new model")).toBeInTheDocument();
  });

  it(
    "says the model can't be used, and names the measures the refusal lists and the category, never erp-api's message",
    async () => {
      // erp-api's 409 file_measure_missing carries the missing measures and the category; AMI words them.
      server.use(
        http.put(`${FAKE_API_URL}/catalog/products/:id/design-file`, () =>
          problemResponse(409, {
            code: "file_measure_missing",
            detail: "The file version lacks the measures the category requires: surface_area, page_count",
            measures: ["surface_area", "page_count"],
            category: { id: "3c111111-0000-4000-8000-000000000002", name: "Printed parts" },
          }),
        ),
      );
      await open(DRAFT_PRODUCT_ID);
      await uploadRing();
      await userEvent.click(model().getByRole("button", { name: "Use this file" }));
      expect(await model().findByText("This model can't be used for Desk tidy. It has no surface area or page count, which Printed parts needs.")).toBeInTheDocument();
      expect(screen.queryByText(/surface_area|page_count|requires/)).not.toBeInTheDocument();
      // The upload stays, so it can be cancelled or tried again.
      expect(model().getByRole("button", { name: "Use this file" })).toBeEnabled();
      expect(model().getByText("desk-tidy.stl")).toBeInTheDocument();
    },
    REAL_UPLOAD_TEST_MS,
  );

  it.each<[string, Record<string, unknown>, string]>([
    ["file_not_measured", { file_status: "measuring" }, "This model isn't measured yet. Wait until it is, then use it."],
    ["file_not_measured", { file_status: "failed" }, "This model couldn't be measured, so it can't be used. Upload it again."],
    ["file_not_design", {}, "That file isn't a design file, so it can't be used as a model."],
    ["file_other_customer", {}, "This model belongs to a customer, so it can only be used on that customer's own products, not on Desk tidy."],
    ["product_not_ready_made", {}, "Desk tidy isn't made from a model of its own, so it takes no model."],
  ])(
    "words a %s refusal in its own sentence, never erp-api's message",
    async (code, extra, sentence) => {
      server.use(http.put(`${FAKE_API_URL}/catalog/products/:id/design-file`, () => problemResponse(409, { code, detail: "erp-api's own English", ...extra })));
      await open(DRAFT_PRODUCT_ID);
      await uploadRing();
      await userEvent.click(model().getByRole("button", { name: "Use this file" }));
      expect(await model().findByText(sentence)).toBeInTheDocument();
      expect(screen.queryByText("erp-api's own English")).not.toBeInTheDocument();
    },
    REAL_UPLOAD_TEST_MS,
  );

  it(
    "says only that the model can't be used for a 409 with a code AMI doesn't know",
    async () => {
      server.use(http.put(`${FAKE_API_URL}/catalog/products/:id/design-file`, () => problemResponse(409, { code: "something_new", detail: "The file is odd" })));
      await open(DRAFT_PRODUCT_ID);
      await uploadRing();
      await userEvent.click(model().getByRole("button", { name: "Use this file" }));
      expect(await model().findByText("This model can't be used for Desk tidy.")).toBeInTheDocument();
      expect(screen.queryByText("The file is odd")).not.toBeInTheDocument();
    },
    REAL_UPLOAD_TEST_MS,
  );

  it("asks before leaving the page while a file is uploading, and Keep editing stays", async () => {
    // The start never answers, so the upload stays in progress.
    server.use(http.post(`${FAKE_API_URL}/files`, () => new Promise<Response>(() => {})));
    await open(DRAFT_PRODUCT_ID);
    await userEvent.upload(await model().findByLabelText("Upload a new model"), ring());
    expect(await model().findByText("Uploading… 0%")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "Products" }));
    const ask = await screen.findByRole("dialog", { name: "Leave without saving?" });
    await userEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
    expect(navigation.push).not.toHaveBeenCalled();
    expect(model().getByText("ring.stl")).toBeInTheDocument();
  });

  it(
    "asks before leaving the page once the file is measured and not yet used, and Leave goes",
    async () => {
      await open(DRAFT_PRODUCT_ID);
      await uploadRing();
      await userEvent.click(screen.getByRole("link", { name: "Products" }));
      await userEvent.click(within(await screen.findByRole("dialog", { name: "Leave without saving?" })).getByRole("button", { name: "Leave" }));
      expect(navigation.push).toHaveBeenCalledWith("/catalog");
    },
    REAL_UPLOAD_TEST_MS,
  );

});

describe("Model for someone who can read files but not change the catalog", () => {
  it("shows the name, the measures and Download, and no upload", async () => {
    // `/me` for STAFF with only these two permissions; the fake's routes still let the token through.
    server.use(http.get(`${FAKE_API_URL}/me`, () => HttpResponse.json({ ...createFakeState().me(STAFF), permissions: ["catalog.read", "file.read"] })));
    await open(NAMEPLATE_ID);
    expect(await model().findByText("nameplate.stl")).toBeInTheDocument();
    expect(model().getByText("Volume 1,240 mm³")).toBeInTheDocument();
    expect(model().getByRole("button", { name: "Download" })).toBeInTheDocument();
    expect(model().queryByLabelText("Upload a new model")).not.toBeInTheDocument();
  });
});
