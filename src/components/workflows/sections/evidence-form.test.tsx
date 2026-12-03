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
  steps: {
    key: string;
    pass: { min_photos: number; comment_required: boolean };
    fail: { min_photos: number; comment_required: boolean };
    sampling: { inspect: number; of_every: number } | null;
  }[];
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

const TITLE = "Photos, comments and sampling";
const row = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}\\b`) });
const sectionOf = (name: string) => within(screen.getByRole("region", { name }));
const group = (form: Form, name: string) => within(form.getByRole("group", { name }));
const done = (form: Form) => userEvent.click(form.getByRole("button", { name: "Done" }));

async function editEvidence(step: string): Promise<Form> {
  renderAs(STAFF, <WorkflowPage />);
  await screen.findByRole("heading", { level: 1, name: "Standard production" });
  await userEvent.click(row(step));
  await userEvent.click(sectionOf(TITLE).getByRole("button", { name: "Edit" }));
  return within(screen.getByRole("form", { name: TITLE }));
}

async function setNumber(box: HTMLElement, text: string) {
  await userEvent.clear(box);
  await userEvent.type(box, text);
}

async function saveAs(version: number) {
  await userEvent.click(screen.getByRole("button", { name: `Save as version ${version}` }));
  await waitFor(() => expect(sent).toHaveLength(1));
  return sent[0]!;
}

describe("Photos, comments and sampling form", () => {
  it("sets what a fail needs and a sample, and sends both", async () => {
    const form = await editEvidence("Print");
    const fail = group(form, "To fail");
    await setNumber(fail.getByRole("textbox", { name: "Photos" }), "1");
    await userEvent.click(fail.getByRole("checkbox", { name: "a comment" }));
    await userEvent.click(form.getByRole("radio", { name: /of every/ }));
    await setNumber(form.getByRole("textbox", { name: "Pieces in a batch" }), "10");
    await done(form);

    const read = sectionOf(TITLE);
    expect(read.getByText("1 photo and a comment")).toBeInTheDocument();
    expect(read.getByText("1 of every 10 pieces")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Changes" })).getByText("Print: photos, comments and sampling changed")).toBeInTheDocument();

    const body = (await saveAs(2)).steps.find((step) => step.key === "print")!;
    expect(body.fail).toEqual({ min_photos: 1, comment_required: true });
    expect(body.pass).toEqual({ min_photos: 0, comment_required: false });
    expect(body.sampling).toEqual({ inspect: 1, of_every: 10 });
  });

  it("checks every piece unless a sample is asked for, and then says nothing about sampling", async () => {
    const form = await editEvidence("Print");
    expect(form.getByRole("radio", { name: "every piece" })).toBeChecked();
    expect(form.getByRole("textbox", { name: "Pieces in a batch" })).toBeDisabled();
    await setNumber(group(form, "To pass").getByRole("textbox", { name: "Photos" }), "2");
    await done(form);

    expect(sectionOf(TITLE).getByText("2 photos")).toBeInTheDocument();
    expect(sectionOf(TITLE).queryByText("Checked")).not.toBeInTheDocument();
    const body = (await saveAs(2)).steps.find((step) => step.key === "print")!;
    expect(body.sampling).toBeNull();
  });

  it("explains sampling in one line", async () => {
    const form = await editEvidence("Print");
    expect(form.getByText("The first pieces of each batch to arrive are checked; once they pass, the rest pass without the checks.")).toBeInTheDocument();
  });

  it("refuses checking 0 pieces, and a first number above the second", async () => {
    const form = await editEvidence("Print");
    await userEvent.click(form.getByRole("radio", { name: /of every/ }));
    const first = form.getByRole("textbox", { name: "Pieces to check first" });
    await setNumber(first, "0");
    expect(form.getByText("Check at least 1 piece")).toBeInTheDocument();
    expect(first).toBeInvalid();
    expect(form.getByRole("button", { name: "Done" })).toBeDisabled();

    await setNumber(first, "20");
    expect(form.getByText("The first number can’t be above the second")).toBeInTheDocument();
    expect(form.getByRole("button", { name: "Done" })).toBeDisabled();

    await setNumber(first, "2");
    expect(form.queryByText("The first number can’t be above the second")).not.toBeInTheDocument();
    expect(form.getByRole("button", { name: "Done" })).toBeEnabled();
  });

  it("refuses more than 20 photos and a number that isn't whole", async () => {
    const form = await editEvidence("Print");
    const photos = group(form, "To pass").getByRole("textbox", { name: "Photos" });
    await setNumber(photos, "21");
    expect(form.getByText("Up to 20 photos")).toBeInTheDocument();
    expect(form.getByRole("button", { name: "Done" })).toBeDisabled();
    await setNumber(photos, "1.5");
    expect(form.getByText("Enter a whole number")).toBeInTheDocument();
    await setNumber(photos, "20");
    expect(form.getByRole("button", { name: "Done" })).toBeEnabled();
  });

  it("starts from what the step has, and Cancel drops what was typed", async () => {
    const form = await editEvidence("Final QC");
    // The seed's Final QC asks for a comment to fail.
    expect(group(form, "To fail").getByRole("checkbox", { name: "a comment" })).toBeChecked();
    await setNumber(group(form, "To pass").getByRole("textbox", { name: "Photos" }), "3");
    await userEvent.click(form.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form", { name: TITLE })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Unsaved changes" })).not.toBeInTheDocument();
  });
});
