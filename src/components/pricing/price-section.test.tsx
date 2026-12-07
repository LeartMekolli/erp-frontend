import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { OFFLINE } from "@/components/auth/copy";

import { WORKFLOW } from "../../../test/fake-erp-api/production";
import { FAKE_API_URL, PRICING_EDITOR, PRICING_READER, STAFF, type FakeUser } from "../../../test/fake-erp-api/seed";
import { fakeState } from "../../../test/fake-erp-api/state";
import { server } from "../../../test/msw";
import { renderAs } from "../../../test/render";

import { PriceSection } from "./price-section";

/** A seeded step's id: print, finish, polishing, final_qc or packing. */
function idOf(key: string): string {
  const answer = fakeState().pricing.list();
  if (!answer.ok) throw new Error("the fake has no steps");
  return answer.body.data.find((step) => step.key === key)!.id;
}

/** Starts pricing a step in the fake, as another person would have before this screen opened. */
function startPricing(key: string, group: "material" | "making" | "finishing" = "making") {
  fakeState().pricing.setGroup(idOf(key), { summary_group: group });
}

function show(user: FakeUser, key: string, name: string, canWrite = true) {
  return renderAs(user, <PriceSection stepTypeId={idOf(key)} stepName={name} canWrite={canWrite} />);
}

describe("PriceSection", () => {
  it("starts pricing a step: pick a group, then the priced state and a note naming the workflow that uses it", async () => {
    show(PRICING_EDITOR, "packing", "Packing");
    expect(await screen.findByText("Not priced: it runs, but quotes never charge it.")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Start pricing" }));
    const dialog = await screen.findByRole("dialog", { name: "Start pricing Packing" });
    expect(within(dialog).getByText("Material")).toBeInTheDocument();
    expect(within(dialog).getByText("Making")).toBeInTheDocument();
    expect(within(dialog).getByText("Finishing")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Start pricing" })).toBeDisabled();
    await userEvent.click(within(dialog).getByRole("radio", { name: "Making" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Start pricing" }));

    expect(await screen.findByRole("button", { name: "Add a default price" })).toBeInTheDocument();
    expect(screen.getByText("No prices yet")).toBeInTheDocument();
    expect(await screen.findByText(/Quotes start charging Packing once/)).toBeInTheDocument();
    const link = await screen.findByRole("link", { name: "Standard production" });
    expect(link).toHaveAttribute("href", `/workflows/${WORKFLOW.id}`);
  });

  it("warns about a priced step with no default, shows its price in words, and asks before removing it", async () => {
    show(STAFF, "finish", "Finish");
    expect(
      await screen.findByText("No default price: quotes through this step are refused unless the order's material has its own price."),
    ).toBeInTheDocument();
    expect(screen.getByText("Silver 925 price")).toBeInTheDocument();
    expect(screen.getByText("Material: the order's material, by weight, plus 3% loss")).toBeInTheDocument();
    expect(screen.getByText("Fixed: €2.50 per piece")).toBeInTheDocument();
    expect(screen.getByText("Failure allowance: 1.5%")).toBeInTheDocument();
    // It has a price, so it can't be stopped.
    expect(screen.queryByRole("button", { name: "Stop pricing" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Remove Silver 925 price" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove Silver 925's price?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove price" }));

    expect(await screen.findByText("No prices yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop pricing" })).toBeInTheDocument();
    expect(screen.getByText("Saved. New quotes use this price; quotes already given keep theirs.")).toBeInTheDocument();
  });

  it("warns before removing a default price", async () => {
    show(STAFF, "print", "Print");
    await userEvent.click(await screen.findByRole("button", { name: "Remove default price" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove Print's default price?" });
    expect(within(dialog).getByText("Quotes through Print will be refused unless the order's material has its own price.")).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole("button", { name: "Keep it" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Remove default price" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Remove default price" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Remove default" }));
    expect(await screen.findByText("No prices yet")).toBeInTheDocument();
  });

  it("stops pricing a step with no prices and says when quotes stop charging it", async () => {
    startPricing("packing");
    show(PRICING_EDITOR, "packing", "Packing");
    await userEvent.click(await screen.findByRole("button", { name: "Stop pricing" }));

    expect(await screen.findByText("Not priced: it runs, but quotes never charge it.")).toBeInTheDocument();
    expect(await screen.findByText(/Quotes stop charging Packing once/)).toBeInTheDocument();
  });

  it("still says when quotes stop charging a step when its workflows can't be read", async () => {
    startPricing("packing");
    server.use(
      http.get(`${FAKE_API_URL}/workflow/step-types/:id`, () =>
        HttpResponse.json({ type: "about:blank", title: "Internal Server Error", status: 500 }, { status: 500 }),
      ),
    );
    show(PRICING_EDITOR, "packing", "Packing");
    await userEvent.click(await screen.findByRole("button", { name: "Stop pricing" }));

    expect(
      await screen.findByText("Quotes stop charging Packing once each workflow that uses it is saved as a new version."),
    ).toBeInTheDocument();
  });

  it("says a step stays priced when erp-api answers 409, and reads its prices again", async () => {
    startPricing("packing");
    const packing = idOf("packing");
    const reads: string[] = [];
    server.events.on("request:start", ({ request }) => {
      if (request.method === "GET") reads.push(new URL(request.url).pathname);
    });
    try {
      show(PRICING_EDITOR, "packing", "Packing");
      const stop = await screen.findByRole("button", { name: "Stop pricing" });
      const pricesPath = `/pricing/step-types/${packing}/prices`;
      const before = reads.filter((path) => path === pricesPath).length;

      // Someone added a price meanwhile: erp-api's 409 carries no code.
      server.use(
        http.patch(`${FAKE_API_URL}/pricing/step-types/:id`, () =>
          HttpResponse.json({ type: "about:blank", title: "Conflict", status: 409, detail: "Packing has a step price, so it stays priced" }, { status: 409 }),
        ),
      );
      await userEvent.click(stop);

      expect(await screen.findByText("Packing has a price, so it stays priced")).toBeInTheDocument();
      await waitFor(() => expect(reads.filter((path) => path === pricesPath).length).toBeGreaterThan(before));
    } finally {
      server.events.removeAllListeners();
    }
  });

  it("changes a priced step's group, says so, and adds no version note", async () => {
    show(PRICING_EDITOR, "print", "Print");
    await userEvent.click(await screen.findByRole("button", { name: "Change" }));
    const dialog = await screen.findByRole("dialog", { name: "Change where Print shows" });
    // Nothing to save until another group is picked.
    expect(within(dialog).getByRole("button", { name: "Change group" })).toBeDisabled();
    await userEvent.click(within(dialog).getByRole("radio", { name: "Finishing" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Change group" }));

    expect(await screen.findByText("Saved. New quotes show Print under Finishing.")).toBeInTheDocument();
    expect(screen.queryByText(/charging Print once/)).not.toBeInTheDocument();
    expect(screen.getByText("Finishing")).toBeInTheDocument();
  });

  it("shows prices as text and no buttons to someone who can only read them", async () => {
    show(PRICING_READER, "print", "Print", false);
    expect(await screen.findByText("Setup: €15.00 per run, shared by the quantity")).toBeInTheDocument();
    expect(screen.getByText("Machine time: 10 min, plus 0.5 min per cm³ of volume, at €12.00 an hour")).toBeInTheDocument();
    expect(screen.getByText("Default price")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows a not-priced step to a reader without Start pricing", async () => {
    show(PRICING_READER, "packing", "Packing", false);
    expect(await screen.findByText("Not priced: it runs, but quotes never charge it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start pricing" })).not.toBeInTheDocument();
  });

  it("turns every action off while offline and says so", async () => {
    show(PRICING_EDITOR, "print", "Print");
    await screen.findByRole("button", { name: "Change" });

    const offline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(screen.getByText(OFFLINE)).toBeInTheDocument();
    for (const name of ["Change", "Edit default price", "Remove default price", "Add a material price"]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }

    offline.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(screen.getByRole("button", { name: "Change" })).toBeEnabled();
  });
});
