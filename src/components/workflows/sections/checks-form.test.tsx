import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WORKFLOW } from "../../../../test/fake-erp-api/production";
import { STAFF } from "../../../../test/fake-erp-api/seed";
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
  steps: { key: string; checklist: Record<string, unknown>[] }[];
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

const row = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}\\b`) });
const sectionOf = (name: string) => within(screen.getByRole("region", { name }));

/** Opens the step and its Checks form. */
async function editChecks(step: string): Promise<Form> {
  renderAs(STAFF, <WorkflowPage />);
  await screen.findByRole("heading", { level: 1, name: "Standard production" });
  await userEvent.click(row(step));
  await userEvent.click(sectionOf("Checks").getByRole("button", { name: "Edit" }));
  return within(screen.getByRole("form", { name: "Checks" }));
}

/** Add check, the kind, then the label: the check is open for editing. */
async function startCheck(form: Form, kind: RegExp, label = "") {
  await userEvent.click(form.getByRole("button", { name: "Add check" }));
  await userEvent.click(form.getByRole("button", { name: kind }));
  if (label !== "") await userEvent.type(form.getByRole("textbox", { name: "Label" }), label);
}

const keep = (form: Form) => userEvent.click(form.getByRole("button", { name: "Keep check" }));
const done = (form: Form) => userEvent.click(form.getByRole("button", { name: "Done" }));

async function saveAs(version: number) {
  await userEvent.click(screen.getByRole("button", { name: `Save as version ${version}` }));
  await waitFor(() => expect(sent).toHaveLength(1));
  return sent[0]!;
}

describe("Checks form", () => {
  it("adds a Pick one check, and the step reads and saves it", async () => {
    const form = await editChecks("Final QC");
    await startCheck(form, /^Pick one/, "Surface");
    await userEvent.type(form.getByRole("textbox", { name: "Answer 1" }), "Smooth");
    await userEvent.type(form.getByRole("textbox", { name: "Answer 2" }), "Pitted");
    await userEvent.click(within(form.getByRole("group", { name: "Answer 1: passes or fails" })).getByRole("button", { name: "Passes" }));
    await keep(form);
    await done(form);

    expect(within(screen.getByRole("list", { name: "Changes" })).getByText("Final QC: checks changed")).toBeInTheDocument();
    expect(sectionOf("Checks").getByText("Pick one: Smooth ✓ · Pitted · Required")).toBeInTheDocument();

    const body = await saveAs(2);
    expect(body.steps.find((step) => step.key === "final_qc")!.checklist).toEqual([
      {
        key: "surface",
        label: "Surface",
        kind: "choice",
        required: true,
        options: [
          { key: "smooth", label: "Smooth", passing: true },
          { key: "pitted", label: "Pitted", passing: false },
        ],
      },
    ]);
  });

  it("adds a Yes/No check where No passes", async () => {
    const form = await editChecks("Final QC");
    await startCheck(form, /^Yes\/No/, "Clasp works");
    await userEvent.click(within(form.getByRole("group", { name: "Passes when the answer is" })).getByRole("button", { name: "No" }));
    await keep(form);
    await done(form);

    expect(sectionOf("Checks").getByText("Yes/No: No passes · Required")).toBeInTheDocument();
    const body = await saveAs(2);
    expect(body.steps.find((step) => step.key === "final_qc")!.checklist).toEqual([{ key: "clasp_works", label: "Clasp works", kind: "yes_no", required: true, passing_answer: false }]);
  });

  it("adds a number with a unit and a range, sent as the digits typed", async () => {
    const form = await editChecks("Final QC");
    await startCheck(form, /^A number/, "Ring size");
    await userEvent.type(form.getByRole("textbox", { name: /^Unit/ }), "mm");
    await userEvent.type(form.getByRole("textbox", { name: /^Lowest/ }), "52");
    await userEvent.type(form.getByRole("textbox", { name: /^Highest/ }), "54");
    await userEvent.click(form.getByRole("checkbox", { name: /^Required/ }));
    await keep(form);
    await done(form);

    expect(sectionOf("Checks").getByText("A number: 52 to 54 mm · Optional")).toBeInTheDocument();
    const body = await saveAs(2);
    expect(body.steps.find((step) => step.key === "final_qc")!.checklist).toEqual([{ key: "ring_size", label: "Ring size", kind: "number", required: false, unit: "mm", min: "52", max: "54" }]);
  });

  it("sends 2.50 as typed", async () => {
    const form = await editChecks("Final QC");
    await startCheck(form, /^A number/, "Depth");
    await userEvent.type(form.getByRole("textbox", { name: /^Lowest/ }), "2.50");
    await userEvent.type(form.getByRole("textbox", { name: /^Highest/ }), "3");
    await keep(form);
    await done(form);
    expect(sectionOf("Checks").getByText("A number: 2.50 to 3 · Required")).toBeInTheDocument();
    const body = await saveAs(2);
    expect(body.steps.find((step) => step.key === "final_qc")!.checklist).toEqual([{ key: "depth", label: "Depth", kind: "number", required: true, unit: null, min: "2.50", max: "3" }]);
  });

  it("adds a Text check", async () => {
    const form = await editChecks("Final QC");
    await startCheck(form, /^Text/, "Notes");
    await keep(form);
    await done(form);
    expect(sectionOf("Checks").getByText("Text · Required")).toBeInTheDocument();
    const body = await saveAs(2);
    expect(body.steps.find((step) => step.key === "final_qc")!.checklist).toEqual([{ key: "notes", label: "Notes", kind: "text", required: true }]);
  });

  it("moves checks up and down and removes one", async () => {
    const form = await editChecks("Final QC");
    await startCheck(form, /^Yes\/No/, "Clasp works");
    await keep(form);
    await startCheck(form, /^Text/, "Notes");
    await keep(form);
    expect(form.getAllByRole("listitem").map((item: HTMLElement) => item.textContent)).toEqual([expect.stringContaining("Clasp works"), expect.stringContaining("Notes")]);

    await userEvent.click(form.getByRole("button", { name: "More for Notes" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Move up" }));
    expect(form.getAllByRole("listitem").map((item: HTMLElement) => item.textContent)).toEqual([expect.stringContaining("Notes"), expect.stringContaining("Clasp works")]);

    await userEvent.click(form.getByRole("button", { name: "More for Notes" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Move down" }));
    expect(form.getAllByRole("listitem").map((item: HTMLElement) => item.textContent)).toEqual([expect.stringContaining("Clasp works"), expect.stringContaining("Notes")]);

    await userEvent.click(form.getByRole("button", { name: "More for Clasp works" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Remove" }));
    expect(form.getAllByRole("listitem")).toHaveLength(1);
    expect(form.queryByText("Clasp works")).not.toBeInTheDocument();
  });

  it("moves the keyboard to the next row's menu, else the previous one's, else Add check, after a Remove", async () => {
    const form = await editChecks("Final QC");
    await startCheck(form, /^Text/, "Notes");
    await keep(form);
    await startCheck(form, /^Text/, "Clasp");
    await keep(form);

    await userEvent.click(form.getByRole("button", { name: "More for Notes" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Remove" }));
    await waitFor(() => expect(form.getByRole("button", { name: "More for Clasp" })).toHaveFocus());

    await userEvent.click(form.getByRole("button", { name: "More for Clasp" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Remove" }));
    await waitFor(() => expect(form.getByRole("button", { name: "Add check" })).toHaveFocus());
  });

  it("keeps Done off while a check is open, and says which one", async () => {
    const form = await editChecks("Final QC");
    await startCheck(form, /^A number/, "Ring size");
    expect(form.getByRole("button", { name: "Done" })).toBeDisabled();
    expect(form.getByText("Finish or cancel Ring size first")).toBeInTheDocument();
    await userEvent.click(form.getByRole("button", { name: "Cancel this check" }));
    expect(form.queryByText("Ring size")).not.toBeInTheDocument();
    expect(form.getByRole("button", { name: "Done" })).toBeEnabled();
  });

  it("puts a saved check back as it was on Cancel", async () => {
    const form = await editChecks("Finish");
    await userEvent.click(form.getByRole("button", { name: /^Surface smooth/ }));
    const label = form.getByRole("textbox", { name: "Label" });
    await userEvent.clear(label);
    await userEvent.type(label, "Other");
    await userEvent.click(form.getByRole("button", { name: "Cancel this check" }));
    expect(form.getByRole("button", { name: /^Surface smooth/ })).toBeInTheDocument();
    expect(form.queryByText("Other")).not.toBeInTheDocument();
  });

  describe("refusing what erp-api would refuse", () => {
    it("an empty label", async () => {
      const form = await editChecks("Final QC");
      await startCheck(form, /^Text/);
      await keep(form);
      expect(form.getByRole("textbox", { name: "Label" })).toHaveAccessibleDescription("Enter a label");
      expect(form.getByRole("textbox", { name: "Label" })).toBeInvalid();
      expect(form.getByRole("button", { name: "Done" })).toBeDisabled();
    });

    it("a Pick one with one answer", async () => {
      const form = await editChecks("Final QC");
      await startCheck(form, /^Pick one/, "Surface");
      await userEvent.type(form.getByRole("textbox", { name: "Answer 1" }), "Smooth");
      await userEvent.click(within(form.getByRole("group", { name: "Answer 1: passes or fails" })).getByRole("button", { name: "Passes" }));
      await userEvent.click(form.getByRole("button", { name: "Remove answer 2" }));
      await keep(form);
      expect(form.getByText("Add at least 2 answers")).toBeInTheDocument();
      expect(form.getByRole("group", { name: "Answers" })).toHaveAccessibleDescription(/Add at least 2 answers/);
    });

    it("a Pick one where no answer passes", async () => {
      const form = await editChecks("Final QC");
      await startCheck(form, /^Pick one/, "Surface");
      await userEvent.type(form.getByRole("textbox", { name: "Answer 1" }), "Smooth");
      await userEvent.type(form.getByRole("textbox", { name: "Answer 2" }), "Pitted");
      await keep(form);
      expect(form.getByText("Mark at least one answer as passing")).toBeInTheDocument();
    });

    it("an answer with no words", async () => {
      const form = await editChecks("Final QC");
      await startCheck(form, /^Pick one/, "Surface");
      await userEvent.type(form.getByRole("textbox", { name: "Answer 1" }), "Smooth");
      await userEvent.click(within(form.getByRole("group", { name: "Answer 1: passes or fails" })).getByRole("button", { name: "Passes" }));
      await keep(form);
      expect(form.getByRole("textbox", { name: "Answer 2" })).toHaveAccessibleDescription("Enter a label");
    });

    it("a lowest above the highest, under the lowest", async () => {
      const form = await editChecks("Final QC");
      await startCheck(form, /^A number/, "Ring size");
      await userEvent.type(form.getByRole("textbox", { name: /^Lowest/ }), "54");
      await userEvent.type(form.getByRole("textbox", { name: /^Highest/ }), "52");
      await keep(form);
      expect(form.getByRole("textbox", { name: /^Lowest/ })).toHaveAccessibleDescription("The lowest can’t be above the highest");
      expect(form.getByRole("button", { name: "Done" })).toBeDisabled();
    });

    it("a number typed with a comma", async () => {
      const form = await editChecks("Final QC");
      await startCheck(form, /^A number/, "Ring size");
      await userEvent.type(form.getByRole("textbox", { name: /^Lowest/ }), "2,5");
      await keep(form);
      expect(form.getByRole("textbox", { name: /^Lowest/ })).toHaveAccessibleDescription("Enter a number, such as 2.5");
    });

    it("a number typed as words", async () => {
      const form = await editChecks("Final QC");
      await startCheck(form, /^A number/, "Ring size");
      await userEvent.type(form.getByRole("textbox", { name: /^Highest/ }), "abc");
      await keep(form);
      expect(form.getByRole("textbox", { name: /^Highest/ })).toHaveAccessibleDescription("Enter a number, such as 2.5");
    });

    it("keeps Enter in a field from doing anything but keeping the check", async () => {
      const form = await editChecks("Final QC");
      await startCheck(form, /^Text/, "Notes");
      await userEvent.type(form.getByRole("textbox", { name: "Label" }), "{Enter}");
      expect(form.queryByRole("button", { name: "Keep check" })).not.toBeInTheDocument();
      expect(screen.getByRole("form", { name: "Checks" })).toBeInTheDocument();
      expect(form.getByRole("button", { name: /^Notes/ })).toBeInTheDocument();
    });
  });

  describe("keys", () => {
    it("gives two new checks with the same label their own keys", async () => {
      const form = await editChecks("Final QC");
      await startCheck(form, /^Text/, "Surface");
      await keep(form);
      await startCheck(form, /^Text/, "Surface");
      await keep(form);
      await done(form);
      const body = await saveAs(2);
      expect(body.steps.find((step) => step.key === "final_qc")!.checklist.map((item) => item.key)).toEqual(["surface", "surface_2"]);
    });

    it("keeps a saved check's key when it is renamed", async () => {
      const form = await editChecks("Finish");
      await userEvent.click(form.getByRole("button", { name: /^Surface smooth/ }));
      const label = form.getByRole("textbox", { name: "Label" });
      await userEvent.clear(label);
      await userEvent.type(label, "Surface");
      await keep(form);
      await done(form);
      const body = await saveAs(2);
      expect(body.steps.find((step) => step.key === "finish")!.checklist).toEqual([{ key: "surface_smooth", label: "Surface", kind: "yes_no", required: true, passing_answer: true }]);
    });

    it("never gives a new check the key of a saved one that was removed", async () => {
      const form = await editChecks("Finish");
      await userEvent.click(form.getByRole("button", { name: "More for Surface smooth" }));
      await userEvent.click(await screen.findByRole("menuitem", { name: "Remove" }));
      await startCheck(form, /^Text/, "Surface smooth");
      await keep(form);
      await done(form);
      const body = await saveAs(2);
      expect(body.steps.find((step) => step.key === "finish")!.checklist.map((item) => item.key)).toEqual(["surface_smooth_2"]);
    });

    it("gives answers with the same label their own keys within the check", async () => {
      const form = await editChecks("Final QC");
      await startCheck(form, /^Pick one/, "Surface");
      await userEvent.type(form.getByRole("textbox", { name: "Answer 1" }), "Fine");
      await userEvent.type(form.getByRole("textbox", { name: "Answer 2" }), "Fine");
      await userEvent.click(within(form.getByRole("group", { name: "Answer 1: passes or fails" })).getByRole("button", { name: "Passes" }));
      await keep(form);
      await done(form);
      const body = await saveAs(2);
      const options = body.steps.find((step) => step.key === "final_qc")!.checklist[0]!.options as { key: string }[];
      expect(options.map((option) => option.key)).toEqual(["fine", "fine_2"]);
    });
  });

  it("leaves the draft alone when Done changes nothing", async () => {
    const form = await editChecks("Finish");
    await done(form);
    expect(screen.queryByRole("region", { name: "Unsaved changes" })).not.toBeInTheDocument();
    expect(sectionOf("Checks").getByText("Yes/No: Yes passes · Required")).toBeInTheDocument();
  });
});
