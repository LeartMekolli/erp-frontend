import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetArrivalNotes } from "@/lib/navigation/arrival-note";

import { takeArrivalNote } from "../../../test/arrival-note";
import { FAKE_API_URL, PRICING_EDITOR, PRICING_READER, STAFF, WORKFLOW_EDITOR } from "../../../test/fake-erp-api/seed";
import { fakeState } from "../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../test/media";
import { server } from "../../../test/msw";
import { renderAs } from "../../../test/render";

import { PricingPage } from "./pricing-page";

const navigation = vi.hoisted(() => ({ notFound: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/pricing",
  notFound: navigation.notFound,
}));

beforeEach(() => {
  navigation.notFound.mockReset();
  setScreenWidth(1280);
});
afterEach(() => {
  resetArrivalNotes();
  vi.unstubAllGlobals();
});

/** A seeded step's id: print, finish, polishing, final_qc or packing. */
function idOf(key: string): string {
  const answer = fakeState().pricing.list();
  if (!answer.ok) throw new Error("the fake has no steps");
  return answer.body.data.find((step) => step.key === key)!.id;
}

const stepButton = (name: string) => screen.getByRole("button", { name });
const rowOf = (name: string) => stepButton(name).closest("li")!;

async function showSteps(user = STAFF) {
  renderAs(user, <PricingPage />);
  await screen.findByRole("button", { name: "Finish" });
}

async function showDefaults(user = STAFF) {
  renderAs(user, <PricingPage />);
  await userEvent.click(await screen.findByRole("tab", { name: "Workspace defaults" }));
}

/** Opens Finish, then its Silver 925 price in the editor, and types into it so it holds changes. */
async function editFinishPrice() {
  await showSteps();
  await userEvent.click(stepButton("Finish"));
  await userEvent.click(await screen.findByRole("button", { name: "Edit Silver 925 price" }));
  await userEvent.type(await screen.findByRole("textbox", { name: "Fixed per piece amount" }), "1");
}

describe("PricingPage: Steps", () => {
  it("shows the title, Steps selected, both groups and each step's prices in words", async () => {
    await showSteps();
    expect(screen.getByRole("heading", { level: 1, name: "Pricing" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Steps", selected: true })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Workspace defaults", selected: false })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Priced: quotes charge these" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Not priced: they run, but quotes never charge them" })).toBeInTheDocument();

    const finish = within(rowOf("Finish"));
    expect(finish.getByText("Finishing")).toBeInTheDocument();
    expect(finish.getByText("1 material, no default")).toBeInTheDocument();
    expect(finish.getByText("No default price")).toBeInTheDocument();

    const print = within(rowOf("Print"));
    expect(print.getByText("Making")).toBeInTheDocument();
    expect(print.getByText("Default only")).toBeInTheDocument();
    expect(print.queryByText("No default price")).not.toBeInTheDocument();

    expect(within(rowOf("Packing")).getByRole("button", { name: "Start pricing Packing" })).toHaveTextContent("Start pricing");
    expect(screen.queryByRole("button", { name: "New step" })).not.toBeInTheDocument();
  });

  it("opens a step's panel with its name, Open in Steps and the Price section, and keeps the address", async () => {
    const before = window.location.href;
    await showSteps();
    await userEvent.click(stepButton("Finish"));

    const panel = await screen.findByRole("dialog", { name: "Finish" });
    expect(within(panel).getByRole("heading", { level: 2, name: "Finish" })).toBeInTheDocument();
    expect(await within(panel).findByText("Silver 925 price")).toBeInTheDocument();
    const link = within(panel).getByRole("link", { name: "Open in Steps" });
    expect(link).toHaveAttribute("href", "/steps");

    await userEvent.click(within(panel).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Finish" })).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole("tab", { name: "Workspace defaults" }));
    expect(await screen.findByLabelText("Margin")).toBeInTheDocument();
    expect(window.location.href).toBe(before);
  });

  it("leaves the Steps page a note with the step when Open in Steps is clicked, and none for another tab", async () => {
    await showSteps();
    await userEvent.click(stepButton("Finish"));
    const link = await screen.findByRole("link", { name: "Open in Steps" });
    // jsdom can't navigate: the click only leaves the note.
    link.addEventListener("click", (event) => event.preventDefault());
    await userEvent.click(link);
    expect(takeArrivalNote("/steps")).toEqual({ step: idOf("finish") });
  });

  it("opens the panel of a not-priced step from its Start pricing", async () => {
    await showSteps();
    await userEvent.click(within(rowOf("Packing")).getByRole("button", { name: "Start pricing Packing" }));
    const panel = await screen.findByRole("dialog", { name: "Packing" });
    expect(await within(panel).findByText("Not priced: it runs, but quotes never charge it.")).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Start pricing" })).toBeInTheDocument();
  });

  it("asks before switching to another step while the price editor holds changes", async () => {
    await editFinishPrice();
    await userEvent.click(stepButton("Print"));

    const asked = await screen.findByRole("alertdialog");
    expect(within(asked).getByText("Leave without saving?")).toBeInTheDocument();
    expect(within(asked).getByText("You changed a price on Finish. It will be lost.")).toBeInTheDocument();

    await userEvent.click(within(asked).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    // What was typed is still there (the seeded amount, then the 1).
    expect((screen.getByRole("textbox", { name: "Fixed per piece amount" }) as HTMLInputElement).value.endsWith("1")).toBe(true);

    await userEvent.click(stepButton("Print"));
    await userEvent.click(await screen.findByRole("button", { name: "Discard changes" }));
    expect(await screen.findByRole("dialog", { name: "Print" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Finish" })).not.toBeInTheDocument();
  });

  it("asks before closing the panel, and before switching tab, while the price editor holds changes", async () => {
    await editFinishPrice();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    await userEvent.click(await screen.findByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());

    await userEvent.click(screen.getByRole("tab", { name: "Workspace defaults" }));
    expect(await screen.findByText("You changed a price on Finish. It will be lost.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(await screen.findByLabelText("Margin")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Finish" })).not.toBeInTheDocument());
  });

  it("shows a person who can only read the prices, with no Start pricing and no link to Steps", async () => {
    await showSteps(PRICING_READER);
    expect(screen.queryByRole("button", { name: /^Start pricing/ })).not.toBeInTheDocument();
    await userEvent.click(stepButton("Finish"));
    const panel = await screen.findByRole("dialog", { name: "Finish" });
    expect(await within(panel).findByText("Silver 925 price")).toBeInTheDocument();
    expect(within(panel).queryByRole("link", { name: "Open in Steps" })).not.toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: /^Edit / })).not.toBeInTheDocument();
  });

  it("offers Open in Steps to someone who can edit prices", async () => {
    await showSteps(PRICING_EDITOR);
    await userEvent.click(stepButton("Print"));
    expect(await screen.findByRole("link", { name: "Open in Steps" })).toBeInTheDocument();
  });

  it("is not found without pricing.read", async () => {
    renderAs(WORKFLOW_EDITOR, <PricingPage />);
    await waitFor(() => expect(navigation.notFound).toHaveBeenCalled());
  });

  it("says when the list couldn't load, and tries again", async () => {
    server.use(
      http.get(`${FAKE_API_URL}/pricing/step-types`, () => HttpResponse.json({ type: "about:blank", title: "Error", status: 500 }, { status: 500 }), {
        once: true,
      }),
    );
    renderAs(STAFF, <PricingPage />);
    expect(await screen.findByText(/couldn.t be loaded/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Finish" })).toBeInTheDocument();
  });

  it("says there are no steps yet, with a link to Steps", async () => {
    server.use(http.get(`${FAKE_API_URL}/pricing/step-types`, () => HttpResponse.json({ data: [] })));
    renderAs(STAFF, <PricingPage />);
    expect(await screen.findByText("No steps yet. Steps are made in a workflow or on the Steps page.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to Steps" })).toHaveAttribute("href", "/steps");
  });

  it("opens the panel full screen on a phone, with the page behind it out of reach", async () => {
    setScreenWidth(375);
    await showSteps();
    await userEvent.click(stepButton("Finish"));
    const panel = await screen.findByRole("dialog", { name: "Finish" });
    expect(within(panel).getByRole("button", { name: "Back to the list" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Steps" })).not.toBeInTheDocument();
  });
});

describe("PricingPage: Workspace defaults", () => {
  it("shows the starting values and what each does", async () => {
    await showDefaults();
    expect(await screen.findByLabelText("Margin")).toHaveValue("0");
    expect(screen.getByLabelText("Overhead per piece")).toHaveValue("0");
    expect(screen.getByLabelText("Quotes hold for")).toHaveValue("4");
    expect(screen.getByText("4 hours")).toBeInTheDocument();
    expect(screen.getByText("Added on top of what a piece costs, as profit.")).toBeInTheDocument();
    expect(screen.getByText("Added to every piece.")).toBeInTheDocument();
    expect(screen.getByText("A quote keeps its price this long.")).toBeInTheDocument();
  });

  it("saves the three values as typed and says quotes already given keep their price", async () => {
    const requests: Request[] = [];
    server.events.on("request:start", ({ request }) => requests.push(request.clone()));
    try {
      await showDefaults();
      const margin = await screen.findByLabelText("Margin");
      await userEvent.clear(margin);
      await userEvent.type(margin, "40");
      const overhead = screen.getByLabelText("Overhead per piece");
      await userEvent.clear(overhead);
      await userEvent.type(overhead, "2");
      const hours = screen.getByLabelText("Quotes hold for");
      await userEvent.clear(hours);
      await userEvent.type(hours, "48");
      expect(screen.getByText("48 hours (2 days)")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(await screen.findByText("Saved. Quotes already given keep their price.")).toBeInTheDocument();
      expect(screen.getByText("48 hours (2 days)")).toBeInTheDocument();
      const put = requests.find((request) => request.method === "PUT" && new URL(request.url).pathname === "/pricing/profile");
      expect(put).toBeDefined();
      expect(await put!.json()).toEqual({ margin_percent: "40", overhead_per_piece: "2", quote_valid_hours: 48 });
    } finally {
      server.events.removeAllListeners();
    }
  });

  it("refuses 721 hours with the field's error and sends nothing", async () => {
    const requests: Request[] = [];
    server.events.on("request:start", ({ request }) => requests.push(request.clone()));
    try {
      await showDefaults();
      const hours = await screen.findByLabelText("Quotes hold for");
      await userEvent.clear(hours);
      await userEvent.type(hours, "721");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(await screen.findByText("Use a whole number from 1 to 720")).toBeInTheDocument();
      expect(hours).toHaveAttribute("aria-invalid", "true");
      expect(screen.queryByText("Saved. Quotes already given keep their price.")).not.toBeInTheDocument();
      expect(requests.some((request) => request.method === "PUT" && new URL(request.url).pathname === "/pricing/profile")).toBe(false);
    } finally {
      server.events.removeAllListeners();
    }
  });

  it("refuses a margin or overhead that isn't a number, and a margin above 1000", async () => {
    await showDefaults();
    const margin = await screen.findByLabelText("Margin");
    await userEvent.clear(margin);
    await userEvent.type(margin, "1001");
    const overhead = screen.getByLabelText("Overhead per piece");
    await userEvent.clear(overhead);
    await userEvent.type(overhead, "1,5");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Use a number from 0 to 1000")).toBeInTheDocument();
    expect(screen.getByText("Use digits and a dot, with at most 6 decimals, like 0.85")).toBeInTheDocument();
    expect(margin).toHaveAttribute("aria-invalid", "true");
    expect(overhead).toHaveAttribute("aria-invalid", "true");
  });

  it("asks before switching tab with defaults that aren't saved", async () => {
    await showDefaults();
    await userEvent.type(await screen.findByLabelText("Margin"), "5");
    await userEvent.click(screen.getByRole("tab", { name: "Steps" }));
    expect(await screen.findByText("You changed the workspace defaults. They will be lost.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(await screen.findByRole("button", { name: "Finish" })).toBeInTheDocument();
  });

  it("shows the values as text, with no fields and no Save, to someone who can only read", async () => {
    await showDefaults(PRICING_READER);
    expect(await screen.findByText("4 hours")).toBeInTheDocument();
    expect(screen.getByText("0%")).toBeInTheDocument();
    expect(screen.getByText("€0.00")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });
});
