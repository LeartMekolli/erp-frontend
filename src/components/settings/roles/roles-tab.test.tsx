import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setScreenWidth } from "../../../../test/media";
import { FAKE_API_URL, PEOPLE_READER, ROLE_READER, STAFF, type FakeUser } from "../../../../test/fake-erp-api/seed";
import { resetFakeState } from "../../../../test/fake-erp-api/state";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";

import { SettingsPage } from "../settings-page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/settings",
  notFound: vi.fn(),
}));

// The workspace's today is 27 Nov 2026 (UTC). The fake's waiting invitations: one with Production lead, one
// with Sales desk and one with Member, ending today; another with Sales desk expired, so it counts for nothing.
const NOW = Date.parse("2026-11-27T10:00:00Z");
const FAILED = (status: number) => HttpResponse.json({ type: "about:blank", title: "Error", status }, { status });

/** erp-api's thirteen areas, in `GET /permissions`' order. */
const AREAS = [
  "Settings",
  "People and roles",
  "Files and templates",
  "Catalog",
  "Pricing",
  "Customers",
  "Production",
  "Partners",
  "Orders",
  "Chat",
  "Payments",
  "Reports",
  "AI and knowledge",
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  resetFakeState();
  setScreenWidth(1280);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const roleButton = (name: string) => screen.getByRole("button", { name });
/** A row's cells: Role, People, Invitations waiting, Permissions. */
const cells = (name: string) => within(roleButton(name).closest("tr")!).getAllByRole("cell");

/** Settings on its Roles tab, once the roles are there. */
async function renderRoles(user: FakeUser = STAFF) {
  const view = renderAs(user, <SettingsPage />);
  await userEvent.click(await screen.findByRole("tab", { name: "Roles" }));
  await screen.findByRole("button", { name: "Accountant" });
  return view;
}

/** Opens a role's panel and waits for its checklist. */
async function openRole(name: string) {
  await userEvent.click(roleButton(name));
  const panel = await screen.findByRole("dialog", { name });
  await within(panel).findByRole("checkbox", { name: "View orders" });
  return panel;
}

describe("RolesTab", () => {
  it("lists the roles by name with erp-api's counts, built-in ones with a lock", async () => {
    await renderRoles();

    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(rows.map((row) => within(row).getByRole("button").textContent)).toEqual(["Accountant", "Finance", "Member", "Owner", "Production lead", "Sales desk"]);

    const [accountant, people, invitations, permissions] = cells("Accountant");
    expect(within(accountant!).getByText("Built in")).toBeInTheDocument();
    expect(within(accountant!).getByText("Built in").querySelector("svg")).not.toBeNull();
    expect(people).toHaveTextContent(/^1$/);
    expect(invitations).toHaveTextContent(/^None$/);
    // How many of erp-api's permissions it has, once GET /permissions has come.
    await waitFor(() => expect(permissions).toHaveTextContent(/^3 of 42$/));

    expect(cells("Owner")[3]).toHaveTextContent(/^All 42$/);
    const [member, memberPeople, memberInvitations, memberPermissions] = cells("Member");
    expect(memberPeople).toHaveTextContent(/^2$/);
    expect(memberInvitations).toHaveTextContent(/^1$/);
    expect(memberPermissions).toHaveTextContent(/^15 of 42$/);
    expect(within(member!).getByText("Built in")).toBeInTheDocument();

    // A custom role isn't marked; nobody holds Finance and nobody is invited with it.
    const [finance, financePeople, financeInvitations] = cells("Finance");
    expect(within(finance!).queryByText("Built in")).not.toBeInTheDocument();
    expect(financePeople).toHaveTextContent(/^None$/);
    expect(financeInvitations).toHaveTextContent(/^None$/);

    expect(screen.getByText("Built-in roles can't be changed. Make a copy to start a custom one.")).toBeInTheDocument();
  });

  it("opens a built-in role in a wide panel, read only, with Make a copy", async () => {
    await renderRoles();
    const panel = await openRole("Member");

    expect(panel.className).toContain("md:w-[600px]");
    const heading = within(panel).getByRole("heading", { level: 2 });
    expect(heading).toHaveTextContent(/^Member/);
    expect(within(heading).getByText("Built in").querySelector("svg")).not.toBeNull();
    expect(panel).toHaveTextContent("2 people and 1 invitation · 15 of 42 permissions");
    expect(within(panel).getByText("Built-in roles can't be changed, so every workspace starts the same. Copy it to make your own.")).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Make a copy" })).toBeEnabled();

    // Every permission, ticked or not, and none can change.
    const ticks = within(panel).getAllByRole("checkbox");
    expect(ticks).toHaveLength(42);
    for (const tick of ticks) expect(tick).toBeDisabled();
    expect(within(panel).getByRole("checkbox", { name: "View orders" })).toBeChecked();
    expect(within(panel).getByRole("checkbox", { name: "Edit pricing" })).not.toBeChecked();
    // Read only, a permission isn't said to be out of reach: nothing can be ticked anyway.
    expect(panel).not.toHaveTextContent("You don't hold this");

    // Each area says how much of it the role has.
    const orders = within(panel).getByRole("heading", { level: 3, name: "Orders" }).closest("section")!;
    expect(within(orders).getByText("2 of 3")).toBeInTheDocument();

    // A sensitive permission says so in a word with an icon, and its tick is described with it.
    const manageRoles = within(panel).getByRole("checkbox", { name: "Manage roles" });
    const sensitive = within(manageRoles.closest("li")!).getByText("Sensitive");
    expect(sensitive.querySelector("svg")).not.toBeNull();
    expect(manageRoles).toHaveAccessibleDescription(/^Sensitive Lets someone create, rename, change and delete custom roles\.$/);
    expect(within(within(panel).getByRole("checkbox", { name: "View orders" }).closest("li")!).queryByText("Sensitive")).not.toBeInTheDocument();
  });

  it("lists erp-api's areas in order, and jumps to one", async () => {
    await renderRoles();
    const panel = await openRole("Member");
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView");

    const jump = within(panel).getByRole("navigation", { name: "Jump to an area" });
    expect(within(jump).getAllByRole("button").map((button) => button.textContent)).toEqual(AREAS);
    expect(within(jump).getByRole("button", { name: "Settings" })).toHaveAttribute("aria-current", "true");

    await userEvent.click(within(jump).getByRole("button", { name: "Payments" }));
    expect(within(jump).getByRole("button", { name: "Payments" })).toHaveAttribute("aria-current", "true");
    expect(within(jump).getByRole("button", { name: "Settings" })).not.toHaveAttribute("aria-current");
    const target = scroll.mock.contexts.at(-1) as HTMLElement;
    expect(target).toHaveAttribute("data-area", "payments");
    expect(within(target).getAllByRole("heading")[0]).toHaveTextContent("Payments");
  });

  it("marks the area in view as the checklist scrolls", async () => {
    let report: (entries: { target: Element; isIntersecting: boolean }[]) => void = () => {};
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: (entries: { target: Element; isIntersecting: boolean }[]) => void) {
          report = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    await renderRoles();
    const panel = await openRole("Production lead");
    const jump = within(panel).getByRole("navigation", { name: "Jump to an area" });
    const section = (name: string) => within(panel).getByRole("heading", { level: 3, name }).closest("section")!;

    expect(within(jump).getByRole("button", { name: "Settings" })).toHaveAttribute("aria-current", "true");
    act(() => report([{ target: section("Payments"), isIntersecting: true }, { target: section("Reports"), isIntersecting: true }]));
    expect(within(jump).getByRole("button", { name: "Payments" })).toHaveAttribute("aria-current", "true");

    act(() => report([{ target: section("Payments"), isIntersecting: false }]));
    expect(within(jump).getByRole("button", { name: "Reports" })).toHaveAttribute("aria-current", "true");
    expect(within(jump).getByRole("button", { name: "Payments" })).not.toHaveAttribute("aria-current");
  });

  it("isn't there for someone who can't read the roles", async () => {
    renderAs(PEOPLE_READER, <SettingsPage />);
    await screen.findByRole("tab", { name: "Users" });
    expect(screen.queryByRole("tab", { name: "Roles" })).not.toBeInTheDocument();
  });

  it("only shows the roles to someone who may read but not change them", async () => {
    renderAs(ROLE_READER, <SettingsPage />);
    await screen.findByRole("button", { name: "Accountant" });
    expect(screen.queryByRole("button", { name: "New role" })).not.toBeInTheDocument();
    expect(screen.queryByText("Built-in roles can't be changed. Make a copy to start a custom one.")).not.toBeInTheDocument();

    const panel = await openRole("Sales desk");
    expect(within(panel).getByText("You can see roles but not change them.")).toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: /^More/ })).not.toBeInTheDocument();
    for (const tick of within(panel).getAllByRole("checkbox")) expect(tick).toBeDisabled();
    expect(within(panel).getByRole("checkbox", { name: "Edit customers" })).toBeChecked();

    // A built-in role offers them no copy.
    await userEvent.click(roleButton("Member"));
    const member = await screen.findByRole("dialog", { name: "Member" });
    expect(within(member).getByText("You can see roles but not change them.")).toBeInTheDocument();
    expect(within(member).queryByRole("button", { name: "Make a copy" })).not.toBeInTheDocument();
  });

  it("shows the panel's own failure when the permissions can't be loaded, and the list stays", async () => {
    server.use(http.get(`${FAKE_API_URL}/permissions`, () => FAILED(500)));
    await renderRoles();

    await userEvent.click(roleButton("Member"));
    const panel = await screen.findByRole("dialog", { name: "Member" });
    expect(await within(panel).findByText("Permissions couldn't be loaded.")).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(within(panel).queryByRole("checkbox")).not.toBeInTheDocument();

    // The list behind is fine, counting the permissions without the total.
    expect(roleButton("Sales desk")).toBeInTheDocument();
    expect(cells("Member")[3]).toHaveTextContent(/^15 permissions$/);
  });

  it("says when the roles can't be loaded", async () => {
    server.use(http.get(`${FAKE_API_URL}/roles`, () => FAILED(500)));
    renderAs(STAFF, <SettingsPage />);
    await userEvent.click(await screen.findByRole("tab", { name: "Roles" }));
    expect(await screen.findByText("Roles couldn't be loaded.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
