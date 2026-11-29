import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useMe } from "@/components/session/session-gate";

import { setScreenWidth } from "../../../../test/media";
import { FAKE_API_URL, GRANIT_ID, STAFF } from "../../../../test/fake-erp-api/seed";
import { fakeState, resetFakeState } from "../../../../test/fake-erp-api/state";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";

import { SettingsPage } from "../settings-page";

import { UsersTab } from "./users-tab";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/settings",
  notFound: vi.fn(),
}));

// The workspace's today is 27 Nov 2026 (UTC), so Dren's Polishing, six days on, runs out 3 Dec.
const NOW = Date.parse("2026-11-27T10:00:00Z");
const USERS_URL = `${FAKE_API_URL}/users`;
const FAILED = (status: number) => HttpResponse.json({ type: "about:blank", title: "Error", status }, { status });

let reads: URL[] = [];
beforeEach(() => {
  // Only Date is frozen: the search's wait and Radix's focus timers run as usual. The fake starts over on
  // the frozen clock, so its skills' last days count from the same today as AMI.
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  resetFakeState();
  reads = [];
  server.events.on("request:start", ({ request }) => {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/users") reads.push(url);
  });
  setScreenWidth(1280);
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const personButton = (name: string) => screen.getByRole("button", { name });
const row = (name: string) => personButton(name).closest("tr")!;
/** A row's cells: Person, Roles, Skills, Status. */
const cells = (name: string) => within(row(name)).getAllByRole("cell");

/** Users asked to open Granit, drawn once `/me` has come, as the page does. */
function OnceSignedIn() {
  return useMe().data ? <UsersTab openPersonId={GRANIT_ID} /> : null;
}

async function renderUsers() {
  const view = renderAs(STAFF, <SettingsPage />);
  await screen.findByRole("button", { name: "Dren Krasniqi" });
  return view;
}

describe("UsersTab", () => {
  it("lists people with their roles, skills and status, and says when that's everyone", async () => {
    await renderUsers();

    const [, droles, dskills, dstatus] = cells("Dren Krasniqi");
    expect(within(droles!).getByText("Production lead")).toBeInTheDocument();
    expect(dskills).toHaveTextContent("Casting, Final QC, Polishing runs out 3 Dec");
    expect(within(dskills!).getByText("runs out 3 Dec")).toBeInTheDocument();
    expect(dstatus).toHaveTextContent("Active");
    expect(dstatus!.querySelector('[data-dot="filled"]')).not.toBeNull();
    expect(within(row("Dren Krasniqi")).getByText("dren@demo.example.test")).toBeInTheDocument();

    const [, broles, bskills] = cells("Bekim Gashi-Rexhepi Shala");
    expect(within(broles!).getByText("Member")).toBeInTheDocument();
    expect(within(broles!).getByText("Sales desk")).toBeInTheDocument();
    expect(bskills).toHaveTextContent("Final QC Expired");
    expect(within(bskills!).getByText("Expired")).toBeInTheDocument();
    // Engraving was archived, so it no longer lets Bekim work a step.
    expect(bskills).not.toHaveTextContent("Engraving");

    // Your own row: Dana, the fake owner.
    const [dana, owner, ownerSkills] = cells("Dana");
    expect(within(dana!).getByText("· You")).toBeInTheDocument();
    expect(within(owner!).getByText("Owner")).toBeInTheDocument();
    expect(ownerSkills).toHaveTextContent("Every step (owner)");
    expect(within(row("Era Morina")).queryByText("· You")).not.toBeInTheDocument();

    // Active by default: Granit, deactivated, isn't here.
    expect(screen.queryByRole("button", { name: "Granit Thaqi" })).not.toBeInTheDocument();
    expect(reads.at(-1)!.searchParams.get("status")).toBe("active");
    expect(screen.getByText("That's everyone.")).toBeInTheDocument();
  });

  it("searches names and emails in erp-api, and says when nobody matches", async () => {
    await renderUsers();
    const search = screen.getByRole("searchbox", { name: "Search people" });
    expect(search).toHaveAttribute("maxLength", "100");
    expect(search).toHaveAttribute("placeholder", "Name or email");

    await userEvent.type(search, "dren");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Era Morina" })).not.toBeInTheDocument());
    expect(personButton("Dren Krasniqi")).toBeInTheDocument();
    expect(reads.at(-1)!.searchParams.get("q")).toBe("dren");

    await userEvent.clear(search);
    await userEvent.type(search, "zana");
    expect(await screen.findByText('Nobody matches "zana".')).toBeInTheDocument();
    expect(screen.getByText("Search looks at names and emails. Someone who hasn't joined yet is on Invitations.")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(await screen.findByRole("button", { name: "Era Morina" })).toBeInTheDocument();
    expect(search).toHaveValue("");
    await waitFor(() => expect(reads.at(-1)!.searchParams.has("q")).toBe(false));
  });

  it("shows deactivated people with a hollow dot under Deactivated", async () => {
    await renderUsers();
    await userEvent.click(screen.getByRole("radio", { name: "Deactivated" }));

    expect(await screen.findByRole("button", { name: "Granit Thaqi" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Dren Krasniqi" })).not.toBeInTheDocument());
    const status = cells("Granit Thaqi")[3]!;
    expect(status).toHaveTextContent("Deactivated");
    expect(status.querySelector('[data-dot="hollow"]')).not.toBeNull();
    expect(reads.at(-1)!.searchParams.get("status")).toBe("deactivated");
  });

  it("starts again from the first page when the filter changes after Show more", async () => {
    // Three people a page, from the fake's own answer for the same filters.
    server.use(
      http.get(USERS_URL, ({ request }) => {
        const params = new URL(request.url).searchParams;
        const cursor = params.get("cursor");
        params.delete("cursor");
        params.delete("limit");
        const all = fakeState().people.listUsers(Object.fromEntries(params));
        if (!all.ok) return FAILED(400);
        const people = all.body.data;
        return HttpResponse.json(cursor ? { data: people.slice(3), next_cursor: null } : { data: people.slice(0, 3), next_cursor: "3" });
      }),
    );
    await renderUsers();
    expect(screen.queryByText("That's everyone.")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(reads.at(-1)!.searchParams.get("cursor")).toBe("3"));
    expect(await screen.findByRole("button", { name: "Dana" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("radio", { name: "All" }));
    await waitFor(() => expect(reads.at(-1)!.searchParams.has("status")).toBe(false));
    expect(reads.at(-1)!.searchParams.has("cursor")).toBe(false);
    expect(await screen.findByRole("button", { name: "Show more" })).toBeInTheDocument();
  });

  it("opens a person's panel, switches it from the list, and gives focus back on Esc", async () => {
    await renderUsers();
    await userEvent.click(personButton("Dren Krasniqi"));

    const panel = await screen.findByRole("dialog", { name: "Dren Krasniqi" });
    expect(within(panel).getByRole("heading", { name: "Dren Krasniqi" })).toBeInTheDocument();
    expect(within(panel).getByText("dren@demo.example.test")).toBeInTheDocument();
    expect(within(panel).getByText("Status")).toBeInTheDocument();
    expect(within(panel).getByText("Active")).toBeInTheDocument();
    expect(within(panel).getByText("Joined")).toBeInTheDocument();
    expect(within(panel).getByText("12 Nov 2026")).toBeInTheDocument();
    expect(within(panel).getByRole("heading", { name: "Roles" })).toBeInTheDocument();
    expect(within(panel).getByText("Production lead")).toBeInTheDocument();
    expect(within(panel).getByRole("heading", { name: "Skills" })).toBeInTheDocument();
    for (const text of ["Casting", "Until 3 Mar 2027", "Final QC", "No end date", "Polishing", "Runs out 3 Dec"]) {
      expect(within(panel).getByText(text)).toBeInTheDocument();
    }
    expect(personButton("Dren Krasniqi")).toHaveAttribute("aria-expanded", "true");
    expect(row("Dren Krasniqi")).toHaveAttribute("data-selected", "true");

    // The list stays usable: Era's row switches the panel without closing it.
    await userEvent.click(personButton("Era Morina"));
    expect(await screen.findByRole("dialog", { name: "Era Morina" })).toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(personButton("Era Morina")).toHaveAttribute("aria-expanded", "true");
    expect(personButton("Dren Krasniqi")).toHaveAttribute("aria-expanded", "false");
    expect(row("Dren Krasniqi")).not.toHaveAttribute("data-selected");

    const close = within(screen.getByRole("dialog", { name: "Era Morina" })).getByRole("button", { name: "Close" });
    act(() => close.focus());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(personButton("Era Morina")).toHaveFocus());
    expect(personButton("Era Morina")).toHaveAttribute("aria-expanded", "false");
    expect(window.location.search).toBe("");
    expect(window.location.hash).toBe("");
  });

  it("opens a requested person's panel even when they aren't on the first page", async () => {
    // The list's first page leaves Granit out; the panel reads him on his own.
    server.use(
      http.get(USERS_URL, () => {
        const all = fakeState().people.listUsers({});
        if (!all.ok) return FAILED(400);
        return HttpResponse.json({ data: all.body.data.filter((user) => user.id !== GRANIT_ID).slice(0, 3), next_cursor: "3" });
      }),
    );
    renderAs(STAFF, <OnceSignedIn />);

    expect(await screen.findByRole("dialog", { name: "Granit Thaqi" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Granit Thaqi" })).not.toBeInTheDocument();
    // Started on All, since the person may be deactivated.
    expect(screen.getByRole("radio", { name: "All" })).toBeChecked();
  });

  it("says an owner's skills don't limit them, on their own panel", async () => {
    await renderUsers();
    await userEvent.click(personButton("Dana"));
    const panel = await screen.findByRole("dialog", { name: "Dana" });
    expect(within(panel).getByText("· You")).toBeInTheDocument();
    expect(within(panel).getByText("An owner can work every step, whatever their skills.")).toBeInTheDocument();
  });

  it("shows grey rows while people load", async () => {
    server.use(http.get(USERS_URL, () => delay("infinite")));
    renderAs(STAFF, <SettingsPage />);
    expect(await screen.findByRole("status", { name: "Loading people" })).toBeInTheDocument();
  });

  it("says when people can't be loaded, with Try again", async () => {
    server.use(http.get(USERS_URL, () => FAILED(500)));
    renderAs(STAFF, <SettingsPage />);
    expect(await screen.findByText("People couldn't be loaded.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("keeps searching, filtering and opening people while offline", async () => {
    await renderUsers();
    const offline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });

    expect(screen.getByRole("searchbox", { name: "Search people" })).toBeEnabled();
    for (const name of ["Active", "Deactivated", "All"]) expect(screen.getByRole("radio", { name })).toBeEnabled();
    expect(personButton("Dren Krasniqi")).toBeEnabled();
    await userEvent.click(personButton("Dren Krasniqi"));
    expect(await screen.findByRole("dialog", { name: "Dren Krasniqi" })).toBeInTheDocument();
    offline.mockRestore();
  });
});
