/* eslint-disable @next/next/no-html-link-for-pages -- the plain link stands in for any same-site link, which is
   what the leave guard listens for; next/link would route through the mocked router instead. */
import type { QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { draftFrom, stepsBody } from "@/lib/workflows/draft";
import { workflowKeys } from "@/lib/workflows/queries";

import { POLISHED_ID } from "../../../test/fake-erp-api/catalog";
import { UNSAVED_WORKFLOW_ID, WORKFLOW } from "../../../test/fake-erp-api/production";
import { FAKE_API_URL, STAFF, WORKFLOW_EDITOR } from "../../../test/fake-erp-api/seed";
import { fakeState } from "../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../test/media";
import { server } from "../../../test/msw";
import { renderAs } from "../../../test/render";

import { RUNS_LOCKED_NOTE } from "./runs-field";
import { WorkflowPage } from "./workflow-page";

const navigation = vi.hoisted(() => ({ id: "" }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: navigation.id }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => `/workflows/${navigation.id}`,
  notFound: vi.fn(),
}));

interface Sent {
  steps: { key: string; name: string; runs?: unknown }[];
  based_on_version: number | null;
}

/** The bodies of the saves that were sent, in order. */
const sent: Sent[] = [];

beforeEach(() => {
  navigation.id = WORKFLOW.id;
  setScreenWidth(1280);
  sent.length = 0;
  server.events.on("request:start", ({ request }) => {
    if (request.method === "PUT" && new URL(request.url).pathname.endsWith("/steps")) {
      void request.clone().json().then((body: Sent) => sent.push(body));
    }
  });
});
afterEach(() => server.events.removeAllListeners());

const row = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}\\b`) });
const bar = () => screen.queryByRole("region", { name: "Unsaved changes" });
const stepRegion = () => within(screen.getByRole("region", { name: "Step" }));

async function open() {
  await screen.findByRole("heading", { level: 1, name: /^(Standard production|Cast metal parts)$/ });
}

async function rename(from: string, to: string) {
  await userEvent.click(row(from));
  await userEvent.click(screen.getByRole("button", { name: "Rename" }));
  const dialog = await screen.findByRole("dialog", { name: "Rename step" });
  const name = within(dialog).getByRole("textbox", { name: "Name" });
  await userEvent.clear(name);
  await userEvent.type(name, to);
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  await screen.findByRole("button", { name: new RegExp(`^${to}\\b`) });
}

async function addPolishing() {
  await userEvent.click(screen.getByRole("button", { name: "Add step" }));
  const form = await screen.findByRole("dialog", { name: "Add a step" });
  await userEvent.type(within(form).getByRole("combobox", { name: "Step" }), "pol");
  await userEvent.click(await within(form).findByRole("option", { name: /Polishing/ }));
  await userEvent.click(within(form).getByRole("button", { name: "In-house" }));
  await userEvent.click(within(form).getByRole("button", { name: "Add step" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a step" })).not.toBeInTheDocument());
}

/** Someone else saves the workflow as it stands, so the next save from version 1 is behind. */
function someoneElseSaves() {
  const got = fakeState().workflows.get(WORKFLOW.id);
  if (!got.ok) throw new Error("the fake has no such workflow");
  const put = fakeState().workflows.setSteps(WORKFLOW.id, stepsBody(draftFrom(got.body)));
  if (!put.ok) throw new Error("the fake refused the other save");
}

describe("saving a workflow", () => {
  it("shows no save bar until something changes, then counts it and says what stays", async () => {
    renderAs(STAFF, <WorkflowPage />);
    await open();
    expect(bar()).not.toBeInTheDocument();

    await rename("Packing", "Boxing");
    const region = within(screen.getByRole("region", { name: "Unsaved changes" }));
    expect(region.getByText("1 unsaved change")).toBeInTheDocument();
    expect(region.getByText("Pieces already in production stay on version 1.")).toBeInTheDocument();
    expect(region.getByRole("button", { name: "Save as version 2" })).toBeEnabled();
  });

  it("saves the draft as the next version, says so, and keeps the step open", async () => {
    renderAs(STAFF, <WorkflowPage />);
    await open();
    await rename("Packing", "Boxing");
    await userEvent.click(screen.getByRole("button", { name: "Save as version 2" }));

    expect(await screen.findByText("Saved as version 2. Pieces already in production stay on version 1.")).toBeInTheDocument();
    await waitFor(() => expect(bar()).not.toBeInTheDocument());
    expect(screen.getByText(/^Version 2 · saved \d{1,2} \w{3} · Used by Printed parts and 1 product$/)).toBeInTheDocument();
    expect(row("Boxing")).toHaveAttribute("aria-current", "true");
    expect(stepRegion().getByRole("heading", { name: "Boxing" })).toBeInTheDocument();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.steps.map((step) => step.name)).toEqual(["Print", "Finish", "Final QC", "Boxing"]);
    expect(sent[0]!.based_on_version).toBe(1);
  });

  it("gives a step added twice its own key each time", async () => {
    renderAs(STAFF, <WorkflowPage />);
    await open();
    await addPolishing();
    await addPolishing();
    await userEvent.click(screen.getByRole("button", { name: "Save as version 2" }));
    await screen.findByText("Saved as version 2. Pieces already in production stay on version 1.");
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.steps.map((step) => step.key)).toEqual(["print", "finish", "final_qc", "packing", "polishing", "polishing_2"]);
  });

  it("stops Save while a rule is broken and says which step to fix", async () => {
    renderAs(STAFF, <WorkflowPage />);
    await open();
    await userEvent.click(row("Finish"));
    await userEvent.click(screen.getByRole("button", { name: "Move down" }));

    expect(screen.getByText("Fix Final QC to save")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save as version 2" })).toBeDisabled();
    expect(screen.queryByText("Pieces already in production stay on version 1.")).not.toBeInTheDocument();
  });

  it("leaves nothing to save after Move down then Move up", async () => {
    renderAs(STAFF, <WorkflowPage />);
    await open();
    await userEvent.click(row("Packing"));
    await userEvent.click(screen.getByRole("button", { name: "Move up" }));
    expect(screen.getByText("1 unsaved change")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Move down" }));
    expect(bar()).not.toBeInTheDocument();
  });

  it("undoes the latest change with Undo and drops them all with Discard, without asking", async () => {
    renderAs(STAFF, <WorkflowPage />);
    await open();
    await rename("Packing", "Boxing");
    await rename("Print", "Printing");
    expect(screen.getByText("2 unsaved changes")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByText("1 unsaved change")).toBeInTheDocument();
    expect(row("Print")).toBeInTheDocument();
    expect(row("Boxing")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(bar()).not.toBeInTheDocument();
    expect(row("Packing")).toBeInTheDocument();
  });

  it("starts a workflow with no version at version 1, sending no version to be based on", async () => {
    navigation.id = UNSAVED_WORKFLOW_ID;
    renderAs(STAFF, <WorkflowPage />);
    await open();
    await addPolishing();

    const region = within(screen.getByRole("region", { name: "Unsaved changes" }));
    expect(region.queryByText(/Pieces already in production/)).not.toBeInTheDocument();
    await userEvent.click(region.getByRole("button", { name: "Save as version 1" }));

    expect(await screen.findByText("Saved as version 1.")).toBeInTheDocument();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.based_on_version).toBeNull();
    expect(screen.getByText(/^Version 1 · saved /)).toBeInTheDocument();
  });

  it("takes away every control that changes the steps while a save is on its way", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Holds the save until the test lets go, then falls through to the fake.
    server.use(http.put(`${FAKE_API_URL}/workflow/workflows/:id/steps`, async () => void (await gate)));
    renderAs(STAFF, <WorkflowPage />);
    await open();
    await rename("Packing", "Boxing");
    await userEvent.click(screen.getByRole("button", { name: "Save as version 2" }));

    await waitFor(() => expect(screen.queryByRole("button", { name: /^Drag / })).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Add step" })).not.toBeInTheDocument();
    expect(stepRegion().queryByRole("button", { name: "Move up" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save as version 2" })).toBeDisabled();

    release();
    expect(await screen.findByText(/^Saved as version 2/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole("button", { name: /^Drag / })).toHaveLength(4));
  });

  it("won't save a workflow with no steps", async () => {
    // A step added then removed adds up to nothing, so the empty draft comes from removing a saved step.
    navigation.id = UNSAVED_WORKFLOW_ID;
    renderAs(STAFF, <WorkflowPage />);
    await open();
    await addPolishing();
    await userEvent.click(screen.getByRole("button", { name: "Save as version 1" }));
    expect(await screen.findByText(/^Saved as version 1/)).toBeInTheDocument();
    await userEvent.click(await stepRegion().findByRole("button", { name: "Remove" }));

    expect(screen.getByText("Add a step first")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save as version 2" })).toBeDisabled();
  });

  it("leaves nothing to save after adding a step and removing it", async () => {
    navigation.id = UNSAVED_WORKFLOW_ID;
    renderAs(STAFF, <WorkflowPage />);
    await open();
    await addPolishing();
    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(bar()).not.toBeInTheDocument();
  });
});

describe("when a step runs", () => {
  async function pickPolishedFor(stepName: string) {
    await userEvent.click(row(stepName));
    await userEvent.click(stepRegion().getByRole("radio", { name: "Only when" }));
    await userEvent.click(await stepRegion().findByRole("checkbox", { name: "Polished" }));
  }

  it("changes the rule, counts one change, reads it in the outline, and saves it with the option value id", async () => {
    renderAs(STAFF, <WorkflowPage />);
    await open();
    await pickPolishedFor("Print");

    expect(row("Print")).toHaveTextContent("In-house · Only when Polished is picked");
    expect(screen.getByText("1 unsaved change")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Save as version 2" }));
    expect(await screen.findByText("Saved as version 2. Pieces already in production stay on version 1.")).toBeInTheDocument();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.steps[0]!.runs).toEqual({ when: "chosen", option_value_ids: [POLISHED_ID] });
    // An unchanged step still sends its rule, so erp-api compares it with the saved one.
    expect(sent[0]!.steps[1]!.runs).toEqual({ when: "always" });
    expect(row("Print")).toHaveTextContent("In-house · Only when Polished is picked");
  });

  it("leaves nothing to save once the rule is set back to Always", async () => {
    renderAs(STAFF, <WorkflowPage />);
    await open();
    await pickPolishedFor("Print");
    await userEvent.click(stepRegion().getByRole("radio", { name: "Always" }));
    expect(bar()).not.toBeInTheDocument();
  });

  it("shows a priced step's rule as words with the reason to someone without pricing.write, and a step nobody prices as editable", async () => {
    renderAs(WORKFLOW_EDITOR, <WorkflowPage />);
    await open();
    await userEvent.click(row("Print"));
    expect(stepRegion().queryByRole("radio")).not.toBeInTheDocument();
    expect(stepRegion().getByText(RUNS_LOCKED_NOTE)).toBeInTheDocument();

    await userEvent.click(row("Packing"));
    expect(stepRegion().getByRole("radio", { name: "Always" })).toBeEnabled();
    expect(stepRegion().queryByText(RUNS_LOCKED_NOTE)).not.toBeInTheDocument();
  });
});

describe("a save that needs permission to edit pricing", () => {
  it("says which steps, keeps the draft and its count, and lets the change be undone", async () => {
    renderAs(WORKFLOW_EDITOR, <WorkflowPage />);
    await open();
    await addPolishing();
    expect(screen.getByText("1 unsaved change")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save as version 2" }));

    expect(
      await screen.findByText("Saving this changes what customers are charged for Polishing, which needs permission to edit pricing."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^Saved as version/)).not.toBeInTheDocument();
    expect(screen.getByText("1 unsaved change")).toBeInTheDocument();
    expect(row("Polishing")).toBeInTheDocument();
    expect(screen.queryByText(/The workflow couldn't be saved/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(bar()).not.toBeInTheDocument();
    // Only the refusal goes: an open priced step's Runs note also ends "which needs permission to edit pricing".
    expect(screen.queryByText(/^Saving this changes what customers are charged/)).not.toBeInTheDocument();
  });

  it("saves what changes no price without it", async () => {
    renderAs(WORKFLOW_EDITOR, <WorkflowPage />);
    await open();
    await rename("Packing", "Boxing");
    await userEvent.click(screen.getByRole("button", { name: "Save as version 2" }));
    expect(await screen.findByText("Saved as version 2. Pieces already in production stay on version 1.")).toBeInTheDocument();
  });
});

describe("someone else saved first", () => {
  async function conflicted() {
    renderAs(STAFF, <WorkflowPage />);
    await open();
    await rename("Packing", "Boxing");
    await rename("Print", "Printing");
    someoneElseSaves();
    await userEvent.click(screen.getByRole("button", { name: "Save as version 2" }));
    expect(await screen.findByText("Someone saved version 2 while you were editing. Your 2 changes aren't saved.")).toBeInTheDocument();
  }

  it("says so, with the draft still on screen", async () => {
    await conflicted();
    expect(screen.getByText("2 unsaved changes")).toBeInTheDocument();
    expect(row("Boxing")).toBeInTheDocument();
    expect(row("Printing")).toBeInTheDocument();
    expect(screen.queryByText(/^Saved as version/)).not.toBeInTheDocument();
  });

  it("closes the notice on Keep editing, and saving again says the same, never overwriting", async () => {
    await conflicted();
    await userEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByText(/Someone saved version/)).not.toBeInTheDocument();
    expect(screen.getByText("2 unsaved changes")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Save as version 2" }));
    expect(await screen.findByText("Someone saved version 2 while you were editing. Your 2 changes aren't saved.")).toBeInTheDocument();
    await waitFor(() => expect(sent.map((body) => body.based_on_version)).toEqual([1, 1]));
  });

  describe("with a section open", () => {
    const TITLE = "Photos, comments and sampling";
    const section = () => within(screen.getByRole("region", { name: TITLE }));

    async function openPhotosOnPrint() {
      const { client } = renderAs(STAFF, <WorkflowPage />);
      await open();
      await userEvent.click(section().getByRole("button", { name: "Edit" }));
      return client;
    }

    /** A colleague saves version 2, and this page reads it, as its minute timer or a return to the tab would. */
    async function colleagueSavesAndPageReads(client: QueryClient) {
      someoneElseSaves();
      await client.refetchQueries({ queryKey: workflowKeys.one(WORKFLOW.id) });
      expect(await screen.findByText(/^Version 2 · saved /)).toBeInTheDocument();
    }

    it("stays on the version it was opened against, so saving after Done meets the conflict instead of overwriting", async () => {
      const client = await openPhotosOnPrint();
      await colleagueSavesAndPageReads(client);

      const form = within(screen.getByRole("form", { name: TITLE }));
      const photos = within(form.getByRole("group", { name: "To fail" })).getByRole("textbox", { name: "Photos" });
      await userEvent.clear(photos);
      await userEvent.type(photos, "1");
      await userEvent.click(form.getByRole("button", { name: "Done" }));

      // Still version 1 underneath: it would be saved as version 2, not 3.
      await userEvent.click(screen.getByRole("button", { name: "Save as version 2" }));
      expect(await screen.findByText("Someone saved version 2 while you were editing. Your 1 change isn't saved.")).toBeInTheDocument();
      await waitFor(() => expect(sent.map((body) => body.based_on_version)).toEqual([1]));
      expect(screen.getByText("1 unsaved change")).toBeInTheDocument();
    });

    it("follows the server again once the section is cancelled with nothing changed", async () => {
      const client = await openPhotosOnPrint();
      await colleagueSavesAndPageReads(client);
      await userEvent.click(section().getByRole("button", { name: "Cancel" }));

      expect(bar()).not.toBeInTheDocument();
      await rename("Packing", "Boxing");
      expect(screen.getByRole("button", { name: "Save as version 3" })).toBeEnabled();
    });
  });

  it("asks before See their version drops the draft, then shows their version", async () => {
    await conflicted();
    await userEvent.click(screen.getByRole("button", { name: "See their version" }));
    const dialog = await screen.findByRole("dialog", { name: "Leave without saving?" });
    expect(within(dialog).getByText("Your 2 changes to Standard production will be lost.")).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole("button", { name: "Stay" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByText("2 unsaved changes")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "See their version" }));
    const again = await screen.findByRole("dialog", { name: "Leave without saving?" });
    await userEvent.click(within(again).getByRole("button", { name: "Leave" }));

    await waitFor(() => expect(bar()).not.toBeInTheDocument());
    expect(screen.queryByText(/Someone saved version/)).not.toBeInTheDocument();
    expect(await screen.findByText(/^Version 2 · saved /)).toBeInTheDocument();
    expect(row("Packing")).toBeInTheDocument();
    expect(row("Print")).toBeInTheDocument();
  });
});

describe("erp-api refusing a save", () => {
  it("puts its message on the step it names, as the draft ordered it, and clears it on the next change", async () => {
    server.use(
      http.put(`${FAKE_API_URL}/workflow/workflows/:id/steps`, () =>
        HttpResponse.json(
          {
            type: "urn:problem:validation",
            title: "Validation failed",
            status: 400,
            errors: [{ path: "steps.2.rework_targets.0", message: "finish is not this step or an earlier one" }],
          },
          { status: 400 },
        ),
      ),
    );
    renderAs(STAFF, <WorkflowPage />);
    await open();
    // Packing now sits third in the draft; saved, the third step is Final QC.
    await userEvent.click(row("Packing"));
    await userEvent.click(screen.getByRole("button", { name: "Move up" }));
    await userEvent.click(screen.getByRole("button", { name: "Save as version 2" }));

    expect(await stepRegion().findByText("finish is not this step or an earlier one")).toBeInTheDocument();
    expect(row("Packing")).toHaveTextContent("Fix");
    expect(row("Final QC")).not.toHaveTextContent("Fix");
    expect(bar()).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Move down" }));
    expect(screen.queryByText("finish is not this step or an earlier one")).not.toBeInTheDocument();
    expect(row("Packing")).not.toHaveTextContent("Fix");
  });
});

describe("leaving with changes", () => {
  it("asks before a link inside AMI is followed, and Stay keeps the page", async () => {
    renderAs(
      STAFF,
      <>
        <a href="/orders">Orders</a>
        <WorkflowPage />
      </>,
    );
    await open();
    await rename("Packing", "Boxing");

    await userEvent.click(screen.getByRole("link", { name: "Orders" }));
    const dialog = await screen.findByRole("dialog", { name: "Leave without saving?" });
    expect(within(dialog).getByText("Your 1 change to Standard production will be lost.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Stay" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("heading", { level: 1, name: "Standard production" })).toBeInTheDocument();
    expect(row("Boxing")).toBeInTheDocument();
  });

  it("has the browser ask before the tab closes while there are changes, and not before", async () => {
    renderAs(STAFF, <WorkflowPage />);
    await open();
    const clean = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);

    await rename("Packing", "Boxing");
    const dirty = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
  });
});
