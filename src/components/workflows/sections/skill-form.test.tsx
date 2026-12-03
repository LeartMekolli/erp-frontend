import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { STEPS, WORKFLOW } from "../../../../test/fake-erp-api/production";
import { ENGRAVING_SKILL_ID, FINAL_QC_SKILL_ID, STAFF } from "../../../../test/fake-erp-api/seed";
import { fakeState } from "../../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../../test/media";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";

import { WorkflowPage } from "../workflow-page";

const navigation = vi.hoisted(() => ({ id: "" }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: navigation.id }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => `/workflows/${navigation.id}`,
  notFound: vi.fn(),
}));

interface Sent {
  steps: { key: string; required_skill_id?: string | null }[];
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

type Form = ReturnType<typeof within>;

const TITLE = "Who may do it";
const row = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}\\b`) });
const sectionOf = (name: string) => within(screen.getByRole("region", { name }));
const done = (form: Form) => userEvent.click(form.getByRole("button", { name: "Done" }));

async function openPage() {
  renderAs(STAFF, <WorkflowPage />);
  await screen.findByRole("heading", { level: 1, name: "Standard production" });
}

async function openSkill(): Promise<Form> {
  await userEvent.click(sectionOf(TITLE).getByRole("button", { name: "Edit" }));
  return within(screen.getByRole("form", { name: TITLE }));
}

/** Packing still requires Engraving, which has been archived since the version was saved. */
function packingWithArchivedSkill() {
  const steps = structuredClone(STEPS);
  steps.find((step) => step.key === "packing")!.required_skill_id = ENGRAVING_SKILL_ID;
  fakeState().workflows.writeVersionAsIs(WORKFLOW.id, steps);
}

describe("Who may do it form", () => {
  describe("a skill archived after the step took it", () => {
    beforeEach(packingWithArchivedSkill);

    it("reads that only the owner can pass pieces, and lists it as the current choice", async () => {
      await openPage();
      await userEvent.click(row("Packing"));
      expect(await sectionOf(TITLE).findByText("Requires Engraving, which is archived: only the owner can pass pieces here.")).toBeInTheDocument();

      const form = await openSkill();
      expect(form.getByRole("radio", { name: /^Engraving \(archived\)/ })).toBeChecked();
      expect(form.getByRole("radio", { name: "Anyone who may move pieces" })).not.toBeChecked();
      expect(form.getByRole("radio", { name: "Casting" })).toBeInTheDocument();
    });

    it("sends the skill picked instead, and the archived one is not offered again", async () => {
      await openPage();
      await userEvent.click(row("Packing"));
      await sectionOf(TITLE).findByText(/which is archived/);
      const form = await openSkill();
      await userEvent.click(await form.findByRole("radio", { name: "Final QC" }));
      await done(form);

      expect(sectionOf(TITLE).getByText("Requires Final QC")).toBeInTheDocument();
      expect(within(screen.getByRole("list", { name: "Changes" })).getByText("Packing: who may do it changed")).toBeInTheDocument();
      const again = await openSkill();
      expect(again.queryByRole("radio", { name: /Engraving/ })).not.toBeInTheDocument();
      await userEvent.click(again.getByRole("button", { name: "Cancel" }));

      await userEvent.click(screen.getByRole("button", { name: "Save as version 3" }));
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]!.steps.find((step) => step.key === "packing")!.required_skill_id).toBe(FINAL_QC_SKILL_ID);
    });

    it("clears it with Anyone", async () => {
      await openPage();
      await userEvent.click(row("Packing"));
      await sectionOf(TITLE).findByText(/which is archived/);
      const form = await openSkill();
      await userEvent.click(form.getByRole("radio", { name: "Anyone who may move pieces" }));
      await done(form);

      expect(sectionOf(TITLE).getByText("Anyone")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Save as version 3" }));
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]!.steps.find((step) => step.key === "packing")!.required_skill_id).toBeNull();
    });
  });

  it("says a partner step's people are the partner's, with no Edit", async () => {
    await openPage();
    await userEvent.click(row("Finish"));
    const region = sectionOf(TITLE);
    expect(region.getByText("A partner’s own team does this step.")).toBeInTheDocument();
    expect(region.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  });

  it("offers Anyone and the active skills on an in-house step", async () => {
    await openPage();
    await userEvent.click(row("Final QC"));
    const form = await openSkill();
    expect(form.getByRole("radio", { name: "Anyone who may move pieces" })).toBeChecked();
    expect(await form.findByRole("radio", { name: "Casting" })).toBeInTheDocument();
    expect(form.queryByRole("radio", { name: /Engraving/ })).not.toBeInTheDocument();
  });

  it("is fixed from the broken rule when a step that requires a skill is switched to a partner", async () => {
    await openPage();
    await userEvent.click(row("Final QC"));
    const first = await openSkill();
    await userEvent.click(await first.findByRole("radio", { name: "Casting" }));
    await done(first);

    await userEvent.click(within(screen.getByRole("group", { name: "Who does it" })).getByRole("button", { name: "A partner" }));
    expect(screen.getByText("Only in-house steps can require a skill, and this one does.")).toBeInTheDocument();
    expect(sectionOf(TITLE).getByText("A partner’s own team does this step.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save as version 2" })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "Fix in Who may do it" }));
    const form = within(screen.getByRole("form", { name: TITLE }));
    await userEvent.click(form.getByRole("radio", { name: "Anyone who may move pieces" }));
    await done(form);

    expect(screen.queryByText("Only in-house steps can require a skill, and this one does.")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Fix in Who may do it" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save as version 2" })).toBeEnabled();
  });
});
