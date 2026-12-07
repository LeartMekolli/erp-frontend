import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "@/lib/api/client";
import { idempotencyHeader, newIdempotencyKey } from "@/lib/api/idempotency";
import { useDefects } from "@/lib/workflows/queries";

import { uuid } from "../../../test/fake-erp-api/orders-seed";
import { FAKE_API_URL, STAFF, WORKFLOW_READER } from "../../../test/fake-erp-api/seed";
import { setScreenWidth } from "../../../test/media";
import { server } from "../../../test/msw";
import { renderAs, signInAs } from "../../../test/render";

import { DefectPanel } from "./defect-panel";

const POLISHING = uuid("b1b1b1b1", 5);
const SCRATCH = uuid("b3b3b3b3", 1);
const DEFECT_URL = `${FAKE_API_URL}/workflow/defects/:id`;

interface Sent {
  method: string;
  path: string;
  key: string | null;
  body: Record<string, unknown>;
}

/** The creates and saves of defects that were sent, in order. */
const sent: Sent[] = [];
const posts = () => sent.filter((one) => one.method === "POST");
const puts = () => sent.filter((one) => one.method === "PUT");

beforeEach(() => {
  setScreenWidth(1280);
  sent.length = 0;
  server.events.on("request:start", ({ request }) => {
    const path = new URL(request.url).pathname;
    if ((request.method === "POST" || request.method === "PUT") && /^\/workflow\/defects(\/[^/]+)?$/.test(path)) {
      void request
        .clone()
        .json()
        .then((body: Record<string, unknown>) => sent.push({ method: request.method, path, key: request.headers.get("idempotency-key"), body }));
    }
  });
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const FAILED = (status: number) => HttpResponse.json({ type: "about:blank", title: "Error", status }, { status });

/** The list's names, so a test can see that a created defect is on it. */
function Names() {
  const defects = useDefects();
  return (
    <ul aria-label="Defects on the list">
      {defects.data?.map((defect) => (
        <li key={defect.id}>{defect.name}</li>
      ))}
    </ul>
  );
}

/** What the Defects page does with the panel: it holds which defect is open, and the panel asks to close or switch. */
function Host({ initial, canWrite = true }: { initial: string | null; canWrite?: boolean }) {
  const [id, setId] = useState<string | null>(initial);
  return (
    <>
      <DefectPanel defectId={id} canWrite={canWrite} onClose={() => setId(null)} onOpen={setId} />
      <Names />
    </>
  );
}

const nameField = () => screen.findByRole("textbox", { name: "Name" });
const heading = (name: string) => screen.findByRole("heading", { level: 2, name });
const outcomeGroup = () => within(screen.getByRole("group", { name: "What usually happens" }));
const goesBackTo = () => screen.getByRole("combobox", { name: "Goes back to" });

async function type(field: HTMLElement, text: string) {
  await userEvent.clear(field);
  await userEvent.type(field, text);
}

/** Scratch's panel, once it has loaded; returns its Name field. */
async function openScratch() {
  renderAs(STAFF, <Host initial={SCRATCH} />);
  const name = await nameField();
  await waitFor(() => expect(name).toHaveValue("Scratch"));
  return name;
}

/** Sets up state in the fake API through its own routes. Sign in first. */
async function put(path: "/workflow/defects/{id}", id: string, body: { name: string; description: string | null; outcome: "rework" | "scrap" | "continue"; rework_to_step_type_id: string | null }) {
  const { response } = await api.PUT(path, { params: { path: { id }, header: idempotencyHeader(newIdempotencyKey()) }, body });
  expect(response.status).toBe(200);
}

/** Turns Polishing off, once Scratch goes back to it: erp-api lets a defect's saved defaults keep a step that is turned off. */
async function turnPolishingOff() {
  const off = await api.PATCH("/workflow/step-types/{id}", { params: { path: { id: POLISHING }, header: idempotencyHeader(newIdempotencyKey()) }, body: { active: false } });
  expect(off.response.status).toBe(200);
}

describe("DefectPanel", () => {
  describe("a new defect", () => {
    it("creates it with one POST carrying the name, description, outcome and where it goes back to, then shows it with Save", async () => {
      renderAs(STAFF, <Host initial="new" />);
      await heading("New defect");
      await userEvent.type(await nameField(), "Dent");
      await userEvent.type(screen.getByRole("textbox", { name: "Description" }), "A small hollow in the surface");
      // Rework is where it starts.
      expect(within(screen.getByRole("group", { name: "What usually happens" })).getByRole("button", { name: "Rework" })).toHaveAttribute("aria-pressed", "true");
      await screen.findByRole("option", { name: "Polishing" });
      await userEvent.selectOptions(goesBackTo(), "Polishing");

      await userEvent.click(screen.getByRole("button", { name: "Create defect" }));
      await waitFor(() => expect(posts()).toHaveLength(1));
      expect(posts()[0]!.body).toEqual({ name: "Dent", description: "A small hollow in the surface", outcome: "rework", rework_to_step_type_id: POLISHING });

      // The panel shows the defect that was made, with Save, and the list has it.
      expect(await heading("Dent")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Create defect" })).not.toBeInTheDocument();
      expect(within(screen.getByRole("list", { name: "Defects on the list" })).getByText("Dent")).toBeInTheDocument();
      expect(screen.getByText("Workflows that use this defect keep their own settings.")).toBeInTheDocument();
    });

    it("hides Goes back to on Continue and sends null for it", async () => {
      renderAs(STAFF, <Host initial="new" />);
      await userEvent.type(await nameField(), "Dent");
      await screen.findByRole("option", { name: "Polishing" });
      await userEvent.selectOptions(goesBackTo(), "Polishing");

      await userEvent.click(outcomeGroup().getByRole("button", { name: "Continue" }));
      expect(screen.queryByRole("combobox", { name: "Goes back to" })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Create defect" }));

      await waitFor(() => expect(posts()).toHaveLength(1));
      expect(posts()[0]!.body).toMatchObject({ name: "Dent", description: null, outcome: "continue", rework_to_step_type_id: null });
    });

    it("sends one POST with one Idempotency-Key when Create is pressed twice", async () => {
      renderAs(STAFF, <Host initial="new" />);
      await userEvent.type(await nameField(), "Dent");
      await userEvent.dblClick(screen.getByRole("button", { name: "Create defect" }));

      await heading("Dent");
      expect(posts()).toHaveLength(1);
      expect(posts()[0]!.key).toEqual(expect.any(String));
    });

    it("turns Create off while offline, says so, and keeps what was typed", async () => {
      renderAs(STAFF, <Host initial="new" />);
      await userEvent.type(await nameField(), "Dent");
      await userEvent.type(screen.getByRole("textbox", { name: "Description" }), "A small hollow");

      const offline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      act(() => {
        window.dispatchEvent(new Event("offline"));
      });
      expect(screen.getByRole("button", { name: "Create defect" })).toBeDisabled();
      expect(screen.getByText("You're offline. Check your connection and try again.")).toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Dent");
      expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue("A small hollow");

      offline.mockReturnValue(true);
      act(() => {
        window.dispatchEvent(new Event("online"));
      });
      expect(screen.getByRole("button", { name: "Create defect" })).toBeEnabled();
      expect(posts()).toHaveLength(0);
    });

    it("asks to enter a name instead of sending a blank one", async () => {
      renderAs(STAFF, <Host initial="new" />);
      await nameField();
      await userEvent.click(screen.getByRole("button", { name: "Create defect" }));
      expect(await screen.findByText("Enter a name.")).toBeInTheDocument();
      expect(posts()).toHaveLength(0);
    });
  });

  describe("Goes back to", () => {
    it("offers This step first, then only active steps", async () => {
      signInAs(STAFF);
      await turnPolishingOff();

      renderAs(STAFF, <Host initial="new" />);
      await nameField();
      await waitFor(() => expect(within(goesBackTo()).getAllByRole("option").length).toBeGreaterThan(1));
      const options = within(goesBackTo()).getAllByRole("option");
      expect(options[0]).toHaveTextContent("This step");
      expect(options.map((option) => option.textContent)).not.toContain("Polishing");
      expect(options.some((option) => /\(off\)/.test(option.textContent ?? ""))).toBe(false);
    });

    it("shows a turned-off step already saved there as (off), and Save keeps it", async () => {
      signInAs(STAFF);
      // Scratch goes back to Polishing while it is on, then Polishing is turned off.
      await put("/workflow/defects/{id}", SCRATCH, { name: "Scratch", description: "A visible line or mark on a finished surface.", outcome: "rework", rework_to_step_type_id: POLISHING });
      await turnPolishingOff();
      sent.length = 0;

      await openScratch();
      expect(await screen.findByRole("option", { name: "Polishing (off)" })).toBeInTheDocument();
      expect(goesBackTo()).toHaveValue(POLISHING);

      await userEvent.type(screen.getByRole("textbox", { name: "Description" }), " Light.");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(puts()).toHaveLength(1));
      expect(puts()[0]!.path).toBe(`/workflow/defects/${SCRATCH}`);
      expect(puts()[0]!.body).toMatchObject({ name: "Scratch", outcome: "rework", rework_to_step_type_id: POLISHING });
      expect(await screen.findByText("Saved.")).toBeInTheDocument();
    });
  });

  describe("saving an existing defect", () => {
    it("sends the whole set when only the name changed", async () => {
      const name = await openScratch();
      await type(name, "Deep scratch");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => expect(puts()).toHaveLength(1));
      expect(puts()[0]!.body).toEqual({
        name: "Deep scratch",
        description: "A visible line or mark on a finished surface.",
        outcome: "rework",
        rework_to_step_type_id: null,
      });
      expect(await screen.findByText("Saved.")).toBeInTheDocument();
      expect(await heading("Deep scratch")).toBeInTheDocument();
    });
  });

  describe("when erp-api refuses", () => {
    it("shows a 400 on the name or description under that field", async () => {
      server.use(
        http.put(DEFECT_URL, () =>
          HttpResponse.json(
            { type: "urn:problem:validation", title: "Validation failed", status: 400, errors: [{ path: "name", message: "Name is too long" }, { path: "description", message: "Description is too long" }] },
            { status: 400 },
          ),
        ),
      );
      const name = await openScratch();
      await type(name, "Deep scratch");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(await screen.findByText("Name is too long")).toBeInTheDocument();
      expect(screen.getByText("Description is too long")).toBeInTheDocument();
    });

    it("shows a taken name under Name with Open, and asks before switching with changes", async () => {
      const name = await openScratch();
      await type(name, "Porosity");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      const open = await screen.findByRole("button", { name: "Open Porosity" });
      expect(screen.getByText("There’s already a defect called Porosity.")).toBeInTheDocument();
      await userEvent.click(open);

      expect(await screen.findByRole("dialog", { name: "Discard changes to Scratch?" })).toBeInTheDocument();
      // Still Scratch's panel (behind the prompt) until Discard is pressed.
      expect(screen.getByRole("textbox", { name: "Name", hidden: true })).toHaveValue("Porosity");
      await userEvent.click(screen.getByRole("button", { name: "Discard" }));

      expect(await heading("Porosity")).toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Porosity"));
      expect(screen.queryByRole("dialog", { name: /^Discard/ })).not.toBeInTheDocument();
    });

    it("keeps editing when Keep editing is pressed on that prompt", async () => {
      const name = await openScratch();
      await type(name, "Porosity");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await userEvent.click(await screen.findByRole("button", { name: "Open Porosity" }));
      await userEvent.click(await screen.findByRole("button", { name: "Keep editing" }));

      expect(await screen.findByRole("textbox", { name: "Name" })).toHaveValue("Porosity");
      expect(screen.queryByRole("dialog", { name: /^Discard/ })).not.toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 2, name: "Scratch" })).toBeInTheDocument();
    });

    it("answers a name that a new defect shares with another with Open, and asks to discard a new defect", async () => {
      renderAs(STAFF, <Host initial="new" />);
      await userEvent.type(await nameField(), "Porosity");
      await userEvent.click(screen.getByRole("button", { name: "Create defect" }));

      await userEvent.click(await screen.findByRole("button", { name: "Open Porosity" }));
      expect(await screen.findByRole("dialog", { name: "Discard this new defect?" })).toBeInTheDocument();
    });

    it("says something was removed on a 404, and keeps what was typed", async () => {
      server.use(http.put(DEFECT_URL, () => FAILED(404)));
      const name = await openScratch();
      await type(name, "Deep scratch");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(await screen.findByText("Something here was removed; reload the list")).toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Deep scratch");
    });

    it("says something was removed when the defect itself is gone", async () => {
      server.use(http.get(DEFECT_URL, () => FAILED(404)));
      renderAs(STAFF, <Host initial={SCRATCH} />);
      expect(await screen.findByText("Something here was removed; reload the list")).toBeInTheDocument();
    });
  });

  describe("discarding", () => {
    it("asks on Esc with changes: Keep editing keeps the text, Discard closes", async () => {
      await openScratch();
      await userEvent.type(screen.getByRole("textbox", { name: "Description" }), " Light.");
      await userEvent.keyboard("{Escape}");

      expect(await screen.findByRole("dialog", { name: "Discard changes to Scratch?" })).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Keep editing" }));
      expect(await screen.findByRole("textbox", { name: "Description" })).toHaveValue("A visible line or mark on a finished surface. Light.");
      expect(screen.queryByRole("dialog", { name: /^Discard/ })).not.toBeInTheDocument();

      await userEvent.keyboard("{Escape}");
      await userEvent.click(await screen.findByRole("button", { name: "Discard" }));
      await waitFor(() => expect(screen.queryByRole("textbox", { name: "Name" })).not.toBeInTheDocument());
    });

    it("closes without asking when nothing changed", async () => {
      await openScratch();
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("textbox", { name: "Name" })).not.toBeInTheDocument());
    });

    it("asks 'Discard this new defect?' for a new defect with something typed", async () => {
      renderAs(STAFF, <Host initial="new" />);
      await userEvent.type(await nameField(), "Den");
      await userEvent.keyboard("{Escape}");
      expect(await screen.findByRole("dialog", { name: "Discard this new defect?" })).toBeInTheDocument();
    });
  });

  describe("without Edit workflows", () => {
    it("shows the same panel with no Create or Save, and every field read only", async () => {
      renderAs(WORKFLOW_READER, <Host initial={SCRATCH} canWrite={false} />);
      const name = await nameField();
      await waitFor(() => expect(name).toHaveValue("Scratch"));
      expect(name).toHaveAttribute("readonly");
      expect(screen.getByRole("textbox", { name: "Description" })).toHaveAttribute("readonly");
      expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Create defect" })).not.toBeInTheDocument();
      expect(screen.queryByRole("group", { name: "What usually happens" })).not.toBeInTheDocument();
      expect(screen.queryByRole("combobox", { name: "Goes back to" })).not.toBeInTheDocument();
      expect(screen.getByText("Rework")).toBeInTheDocument();
      expect(screen.getByText("Goes back to")).toBeInTheDocument();
      expect(screen.getByText("This step")).toBeInTheDocument();
    });
  });
});
