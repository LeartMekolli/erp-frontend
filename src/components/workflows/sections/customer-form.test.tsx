import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SOP, WORKFLOW } from "../../../../test/fake-erp-api/production";
import { FAKE_API_URL, STAFF } from "../../../../test/fake-erp-api/seed";
import { setScreenWidth } from "../../../../test/media";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";

import { WorkflowPage } from "../workflow-page";

import { CustomerForm } from "./customer-form";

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
    customer: { visible: boolean; name?: string; email?: boolean };
    expected_minutes: string | null;
    sop_file_version_id: string | null;
  }[];
}

/** The bodies of the saves that were sent, in order. */
const sent: Sent[] = [];
/** The tab `window.open` hands back: opened blank inside the click, then sent to the signed link. */
const tab = { opener: "window" as unknown, location: { href: "" }, close: vi.fn() };
const opened = vi.fn<(url?: string | URL, target?: string) => Window>(() => tab as unknown as Window);

beforeEach(() => {
  navigation.id = WORKFLOW.id;
  setScreenWidth(1280);
  sent.length = 0;
  opened.mockClear();
  tab.opener = "window";
  tab.location.href = "";
  tab.close.mockClear();
  vi.spyOn(window, "open").mockImplementation(opened);
  server.events.on("request:start", ({ request }) => {
    if (request.method === "PUT" && new URL(request.url).pathname.endsWith("/steps")) {
      void request.clone().json().then((body: Sent) => sent.push(body));
    }
  });
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.restoreAllMocks();
});

type Form = ReturnType<typeof within>;

const TITLE = "Customer and timing";
const row = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}\\b`) });
const sectionOf = (name: string) => within(screen.getByRole("region", { name }));
const done = (form: Form) => userEvent.click(form.getByRole("button", { name: "Done" }));

async function editCustomer(step: string): Promise<Form> {
  renderAs(STAFF, <WorkflowPage />);
  await screen.findByRole("heading", { level: 1, name: "Standard production" });
  await userEvent.click(row(step));
  await userEvent.click(sectionOf(TITLE).getByRole("button", { name: "Edit" }));
  return within(screen.getByRole("form", { name: TITLE }));
}

async function saveAs(version: number) {
  await userEvent.click(screen.getByRole("button", { name: `Save as version ${version}` }));
  await waitFor(() => expect(sent).toHaveLength(1));
  return sent[0]!;
}

const PDF = () => new File(["how to"], "casting-sop.pdf", { type: "application/pdf" });
// A real upload through the fake API's storage takes longer than a plain click.
const UPLOAD_MS = 4_000;

describe("Customer and timing form", () => {
  describe("what customers see", () => {
    it("starts hidden; showing it fills in the step's name with the email off, and sends what was set", async () => {
      const form = await editCustomer("Print");
      expect(form.getByRole("radio", { name: "nothing" })).toBeChecked();
      expect(form.queryByRole("checkbox", { name: "email them when it’s done" })).not.toBeInTheDocument();

      await userEvent.click(form.getByRole("radio", { name: "this step as" }));
      const name = form.getByRole("textbox", { name: "Shown to customers as" });
      expect(name).toHaveValue("Print");
      expect(form.getByRole("checkbox", { name: "email them when it’s done" })).not.toBeChecked();

      await userEvent.clear(name);
      await userEvent.type(name, "Casting your piece");
      await userEvent.type(form.getByRole("textbox", { name: "Takes about" }), "12");
      await done(form);

      const read = sectionOf(TITLE);
      expect(read.getByText("“Casting your piece”")).toBeInTheDocument();
      expect(read.getByText("12 minutes a piece")).toBeInTheDocument();
      expect(within(screen.getByRole("list", { name: "Changes" })).getByText("Print: customer and timing changed")).toBeInTheDocument();

      const body = (await saveAs(2)).steps.find((step) => step.key === "print")!;
      expect(body.customer).toEqual({ visible: true, name: "Casting your piece", email: false });
      expect(body.expected_minutes).toBe("12");
    });

    it("reads the email choice, and switching back to nothing leaves nothing to save", async () => {
      const form = await editCustomer("Print");
      await userEvent.click(form.getByRole("radio", { name: "this step as" }));
      await userEvent.click(form.getByRole("checkbox", { name: "email them when it’s done" }));
      await done(form);
      expect(sectionOf(TITLE).getByText("“Print”, with an email when it’s done")).toBeInTheDocument();

      await userEvent.click(sectionOf(TITLE).getByRole("button", { name: "Edit" }));
      const again = within(screen.getByRole("form", { name: TITLE }));
      expect(again.getByRole("checkbox", { name: "email them when it’s done" })).toBeChecked();
      await userEvent.click(again.getByRole("radio", { name: "nothing" }));
      expect(again.queryByRole("checkbox", { name: "email them when it’s done" })).not.toBeInTheDocument();
      await done(again);
      // Shown and then hidden again adds up to nothing, so there is nothing to save.
      expect(screen.queryByRole("region", { name: "Unsaved changes" })).not.toBeInTheDocument();
      expect(sectionOf(TITLE).getByText("Nothing")).toBeInTheDocument();
    });

    it("refuses an empty name while the step is shown", async () => {
      const form = await editCustomer("Print");
      await userEvent.click(form.getByRole("radio", { name: "this step as" }));
      const name = form.getByRole("textbox", { name: "Shown to customers as" });
      await userEvent.clear(name);
      expect(form.getByText("Enter what customers see")).toBeInTheDocument();
      expect(name).toBeInvalid();
      expect(form.getByRole("button", { name: "Done" })).toBeDisabled();

      await userEvent.click(form.getByRole("radio", { name: "nothing" }));
      expect(form.queryByText("Enter what customers see")).not.toBeInTheDocument();
      expect(form.getByRole("button", { name: "Done" })).toBeEnabled();
    });
  });

  describe("minutes", () => {
    it("refuses words, a comma and zero, and accepts a number or nothing", async () => {
      const form = await editCustomer("Print");
      const minutes = form.getByRole("textbox", { name: "Takes about" });
      expect(form.getByRole("button", { name: "Done" })).toBeEnabled();

      await userEvent.type(minutes, "abc");
      expect(form.getByText("Enter a number, such as 2.5")).toBeInTheDocument();
      expect(minutes).toBeInvalid();
      expect(form.getByRole("button", { name: "Done" })).toBeDisabled();

      await userEvent.clear(minutes);
      await userEvent.type(minutes, "2,5");
      expect(form.getByText("Enter a number, such as 2.5")).toBeInTheDocument();

      await userEvent.clear(minutes);
      await userEvent.type(minutes, "0");
      expect(form.getByText("Enter a number above 0")).toBeInTheDocument();

      await userEvent.clear(minutes);
      await userEvent.type(minutes, "2.50");
      expect(form.getByRole("button", { name: "Done" })).toBeEnabled();
      await done(form);
      expect(sectionOf(TITLE).getByText("2.5 minutes a piece")).toBeInTheDocument();
      const body = (await saveAs(2)).steps.find((step) => step.key === "print")!;
      expect(body.expected_minutes).toBe("2.50");
    });
  });

  describe("the how-to (SOP)", () => {
    it("uploads when chosen, shows its name without a link, and opens as a link once saved", async () => {
      const form = await editCustomer("Print");
      expect(form.getByRole("button", { name: "Upload a how-to" })).toBeInTheDocument();
      await userEvent.upload(form.getByLabelText("How-to file"), PDF());

      expect(await form.findByText("Saved with the next version", {}, { timeout: UPLOAD_MS })).toBeInTheDocument();
      expect(form.getByText("casting-sop.pdf")).toBeInTheDocument();
      expect(form.queryByRole("button", { name: "casting-sop.pdf" })).not.toBeInTheDocument();
      expect(form.getByRole("button", { name: "Replace" })).toBeInTheDocument();
      await done(form);
      expect(sectionOf(TITLE).getByText("Saved with the next version")).toBeInTheDocument();
      expect(sectionOf(TITLE).queryByRole("button", { name: "casting-sop.pdf" })).not.toBeInTheDocument();

      const body = (await saveAs(2)).steps.find((step) => step.key === "print")!;
      expect(body.sop_file_version_id).toEqual(expect.any(String));
      expect(body.sop_file_version_id).not.toBeNull();

      await screen.findByText(/Saved as version 2/);
      await userEvent.click(await sectionOf(TITLE).findByRole("button", { name: "casting-sop.pdf" }));
      expect(opened).toHaveBeenCalledWith("", "_blank");
      await waitFor(() => expect(tab.location.href).toContain(body.sop_file_version_id!));
      expect(tab.opener).toBeNull();
    });

    it("turns Done off while the upload runs, and Stop gives it back", async () => {
      // The start never answers, so the upload stays where it began.
      server.use(http.post(`${FAKE_API_URL}/workflow/workflows/:id/sop-uploads`, () => new Promise<Response>(() => {})));
      const form = await editCustomer("Print");
      await userEvent.upload(form.getByLabelText("How-to file"), PDF());
      expect(form.getByRole("button", { name: "Done" })).toBeDisabled();
      expect(form.getByText("Waiting for the upload")).toBeInTheDocument();
      expect(form.getByRole("progressbar", { name: "Uploading casting-sop.pdf" })).toBeInTheDocument();

      await userEvent.click(form.getByRole("button", { name: "Stop" }));
      expect(form.queryByRole("progressbar")).not.toBeInTheDocument();
      expect(form.getByRole("button", { name: "Upload a how-to" })).toBeInTheDocument();
      expect(form.getByRole("button", { name: "Done" })).toBeEnabled();
    });

    it("says when the upload failed and goes again with Try again", async () => {
      server.use(http.post(`${FAKE_API_URL}/workflow/workflows/:id/sop-uploads`, () => HttpResponse.json({ title: "Server error", status: 500 }, { status: 500 }), { once: true }));
      const form = await editCustomer("Print");
      await userEvent.upload(form.getByLabelText("How-to file"), PDF());

      expect(await form.findByText("casting-sop.pdf couldn’t be uploaded.")).toBeInTheDocument();
      expect(form.getByRole("button", { name: "Done" })).toBeDisabled();
      await userEvent.click(form.getByRole("button", { name: "Try again" }));
      expect(await form.findByText("Saved with the next version", {}, { timeout: UPLOAD_MS })).toBeInTheDocument();
      expect(form.getByRole("button", { name: "Done" })).toBeEnabled();
    });

    it("opens a saved how-to through erp-api's link", async () => {
      renderAs(STAFF, <WorkflowPage />);
      await screen.findByRole("heading", { level: 1, name: "Standard production" });
      await userEvent.click(row("Finish"));
      await userEvent.click(await sectionOf(TITLE).findByRole("button", { name: "Finish SOP.pdf" }));
      expect(opened).toHaveBeenCalledWith("", "_blank");
      await waitFor(() => expect(tab.location.href).toContain(SOP.file_version_id));
      expect(tab.opener).toBeNull();
      expect(tab.close).not.toHaveBeenCalled();
    });

    it("closes the tab and says so when erp-api has no link", async () => {
      server.use(http.get(`${FAKE_API_URL}/workflow/workflows/:id/steps/:key/sop`, () => HttpResponse.json({ title: "Not found", status: 404 }, { status: 404 })));
      renderAs(STAFF, <WorkflowPage />);
      await screen.findByRole("heading", { level: 1, name: "Standard production" });
      await userEvent.click(row("Finish"));
      await userEvent.click(await sectionOf(TITLE).findByRole("button", { name: "Finish SOP.pdf" }));
      expect(await sectionOf(TITLE).findByText("Couldn’t open the how-to. Try again.")).toBeInTheDocument();
      expect(tab.close).toHaveBeenCalled();
      expect(tab.location.href).toBe("");
    });

    it("removes a saved how-to, and sends none", async () => {
      const form = await editCustomer("Finish");
      await userEvent.click(form.getByRole("button", { name: "Remove Finish SOP.pdf" }));
      expect(form.getByRole("button", { name: "Upload a how-to" })).toBeInTheDocument();
      await done(form);

      expect(sectionOf(TITLE).getByText("None")).toBeInTheDocument();
      const body = (await saveAs(2)).steps.find((step) => step.key === "finish")!;
      expect(body.sop_file_version_id).toBeNull();
    });

    it("keeps the saved how-to when the form is cancelled", async () => {
      const form = await editCustomer("Finish");
      await userEvent.click(form.getByRole("button", { name: "Remove Finish SOP.pdf" }));
      await userEvent.click(form.getByRole("button", { name: "Cancel" }));
      expect(await sectionOf(TITLE).findByRole("button", { name: "Finish SOP.pdf" })).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "Unsaved changes" })).not.toBeInTheDocument();
    });
  });

  describe("with nowhere to keep a how-to yet", () => {
    const frame = { editing: true, canEdit: true, quiet: false, errors: [], onEdit: vi.fn(), read: null };
    const value = { customer: { visible: false as const }, expected_minutes: null, sop: null };

    it("turns Upload off and says to create the step first", () => {
      renderAs(STAFF, <CustomerForm frame={frame} value={value} stepName="Casting" sop={{ target: null, unsavedText: "Saved with Save", link: (name) => name }} onDone={vi.fn()} onCancel={vi.fn()} />);
      expect(screen.getByRole("button", { name: "Upload a how-to" })).toBeDisabled();
      expect(screen.getByText("Create the step first, then add its how-to")).toBeInTheDocument();
    });

    it("keeps Upload on once there is a target, with no such words", () => {
      renderAs(
        STAFF,
        <CustomerForm frame={frame} value={value} stepName="Casting" sop={{ target: { area: "step-type-sop", stepTypeId: "step-type-1" }, unsavedText: "Saved with Save", link: (name) => name }} onDone={vi.fn()} onCancel={vi.fn()} />,
      );
      expect(screen.getByRole("button", { name: "Upload a how-to" })).toBeEnabled();
      expect(screen.queryByText("Create the step first, then add its how-to")).not.toBeInTheDocument();
    });
  });
});
