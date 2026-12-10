import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { problemResponse, recordProductChanges, type SentChange } from "../../../../test/catalog-requests";
import { DRAFT_PRODUCT_ID, LUNA_LOGO_ID, NAMEPLATE_ID } from "../../../../test/fake-erp-api/catalog-items";
import { UNSAVED_WORKFLOW_ID } from "../../../../test/fake-erp-api/production";
import { FAKE_API_URL, STAFF, TENANT_PERMISSIONS, WORKFLOW_EDITOR } from "../../../../test/fake-erp-api/seed";
import { fakeState } from "../../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../../test/media";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";

import { ProductPage } from "./product-page";
import { WorkflowSection } from "./workflow-section";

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
  recordProductChanges(sent);
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.unstubAllGlobals();
});

const region = (name: string) => within(screen.getByRole("region", { name }));

/** Gives Nameplate the Cast metal parts workflow of its own in the fake erp-api, before the page is shown. */
function giveNameplateItsOwn(): void {
  const set = fakeState().catalogItems.setProductWorkflow(NAMEPLATE_ID, UNSAVED_WORKFLOW_ID, TENANT_PERMISSIONS);
  if (!set.ok) throw new Error("Nameplate wasn't given its own workflow");
}

function nameplate() {
  const answer = fakeState().catalogItems.product(NAMEPLATE_ID);
  if (!answer.ok) throw new Error("no Nameplate");
  return answer.body;
}

/** Picks Cast metal parts in the Change workflow dialog and presses Save. */
async function changeToCast() {
  await userEvent.click(await screen.findByRole("button", { name: "Change workflow" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Change workflow" }));
  await dialog.findByRole("option", { name: "Cast metal parts" });
  await userEvent.selectOptions(dialog.getByLabelText("New workflow"), "Cast metal parts");
  await userEvent.click(dialog.getByRole("button", { name: "Save" }));
  return dialog;
}

describe("Workflow", () => {
  it("reads the category's workflow as the category's", async () => {
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Nameplate" });
    expect(await region("Workflow").findByText("Standard production (from the category)")).toBeInTheDocument();
    expect(region("Workflow").queryByRole("button", { name: "Use the category's" })).not.toBeInTheDocument();
  });

  it("changes to Cast metal parts as the owner: a PUT, and the workflow is then its own", async () => {
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Nameplate" });
    await changeToCast();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "PUT", path: `/workflow/products/${NAMEPLATE_ID}/workflow` });
    expect(Object.keys(sent[0]!.body)).toEqual(["workflow_id"]);
    expect(await region("Workflow").findByText("Cast metal parts (its own)")).toBeInTheDocument();
    expect(region("Workflow").getByRole("button", { name: "Use the category's" })).toBeInTheDocument();
  });

  it("goes back to the category's with Use the category's: a DELETE", async () => {
    giveNameplateItsOwn();
    renderAs(STAFF, <ProductPage id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Nameplate" });
    expect(await region("Workflow").findByText("Cast metal parts (its own)")).toBeInTheDocument();
    await userEvent.click(region("Workflow").getByRole("button", { name: "Use the category's" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "DELETE", path: `/workflow/products/${NAMEPLATE_ID}/workflow` });
    expect(await region("Workflow").findByText("Standard production (from the category)")).toBeInTheDocument();
    expect(region("Workflow").queryByRole("button", { name: "Use the category's" })).not.toBeInTheDocument();
  });

  it("says, without pricing.write, which steps' prices a change would alter", async () => {
    renderAs(WORKFLOW_EDITOR, <ProductPage id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Nameplate" });
    const dialog = await changeToCast();
    expect(await dialog.findByText("Saving this changes what customers are charged for Finish and Print, which needs permission to edit pricing.")).toBeInTheDocument();
    // The dialog stays open, and nothing changed.
    expect(dialog.getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(fakeState().catalogItems.productWorkflow(NAMEPLATE_ID)).toMatchObject({ ok: true, body: { own: false } });
  });

  it("says the same for Use the category's when it would change prices", async () => {
    giveNameplateItsOwn();
    renderAs(WORKFLOW_EDITOR, <ProductPage id={NAMEPLATE_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Nameplate" });
    await userEvent.click(await region("Workflow").findByRole("button", { name: "Use the category's" }));
    const alert = await region("Workflow").findByRole("alert");
    expect(alert).toHaveTextContent(/Saving this changes what customers are charged for .*, which needs permission to edit pricing\./);
    // Still its own.
    expect(region("Workflow").getByText("Cast metal parts (its own)")).toBeInTheDocument();
  });

  it("is only read without workflow.write: no Change, and no Use the category's", async () => {
    giveNameplateItsOwn();
    renderAs(STAFF, <WorkflowSection product={nameplate()} canWrite={false} />);
    expect(await screen.findByText("Cast metal parts (its own)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change workflow" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use the category's" })).not.toBeInTheDocument();
  });

  it("says No workflow when the product goes through none", async () => {
    server.use(http.get(`${FAKE_API_URL}/workflow/products/:id/workflow`, () => HttpResponse.json({ product_id: NAMEPLATE_ID, workflow: null, own: false })));
    renderAs(STAFF, <WorkflowSection product={nameplate()} canWrite />);
    expect(await screen.findByText("No workflow")).toBeInTheDocument();
  });

  it("shows a failed load with Try again", async () => {
    let fail = true;
    server.use(http.get(`${FAKE_API_URL}/workflow/products/:id/workflow`, () => (fail ? problemResponse(500, { detail: "Workflows are down" }) : undefined)));
    renderAs(STAFF, <WorkflowSection product={nameplate()} canWrite />);
    expect(await screen.findByText("Workflows are down")).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Standard production (from the category)")).toBeInTheDocument();
  });
});

describe("Details", () => {
  it("says a private product is only for its customer, and that it is published", async () => {
    renderAs(STAFF, <ProductPage id={LUNA_LOGO_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Luna logo stand" });
    expect(region("Details").getByText("Only for Luna Jewels")).toBeInTheDocument();
    expect(region("Details").getByText("Published")).toBeInTheDocument();
  });

  it("says Not published for a product that isn't", async () => {
    renderAs(STAFF, <ProductPage id={DRAFT_PRODUCT_ID} />);
    await screen.findByRole("heading", { level: 1, name: "Desk tidy" });
    expect(region("Details").getByText("Not published")).toBeInTheDocument();
    expect(region("Details").getByText("Our model")).toBeInTheDocument();
  });
});
