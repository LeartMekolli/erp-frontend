import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setScreenWidth } from "../../../../test/media";
import { FINANCE_ROLE_ID, LEAD_ROLE_ID, MEMBER_ROLE_ID, PEOPLE_ADMIN, ROLE_PERMISSIONS, STAFF, type FakeUser } from "../../../../test/fake-erp-api/seed";
import { resetFakeState } from "../../../../test/fake-erp-api/state";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";

import { SettingsPage } from "../settings-page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/settings",
  notFound: vi.fn(),
}));

const NOW = Date.parse("2026-11-27T10:00:00Z");
const LEAVE = "Leave without saving?";

/** Every write to `/roles…`: method, path, `Idempotency-Key` and body. */
let writes: { method: string; path: string; key: string | null; body: unknown }[] = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  resetFakeState();
  writes = [];
  server.events.on("request:start", ({ request }) => {
    const path = new URL(request.url).pathname;
    if (request.method === "GET" || !path.startsWith("/roles")) return;
    const write = { method: request.method, path, key: request.headers.get("idempotency-key"), body: null as unknown };
    writes.push(write);
    if (request.method === "DELETE") return;
    void request
      .clone()
      .json()
      .then((body: unknown) => {
        write.body = body;
      });
  });
  setScreenWidth(1280);
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const roleButton = (name: string) => screen.getByRole("button", { name });
const sorted = (keys: readonly string[]) => [...keys].sort();

/** Settings on its Roles tab, once the roles are there. */
async function renderRoles(user: FakeUser = STAFF) {
  renderAs(user, <SettingsPage />);
  await userEvent.click(await screen.findByRole("tab", { name: "Roles" }));
  await screen.findByRole("button", { name: "Accountant" });
}

/** Opens a role's panel and waits for its checklist. */
async function openRole(name: string) {
  await userEvent.click(roleButton(name));
  const panel = await screen.findByRole("dialog", { name });
  await within(panel).findByRole("checkbox", { name: "View orders" });
  return panel;
}

async function answerLeave(answer: "Keep editing" | "Discard changes", body?: string) {
  const asking = await screen.findByRole("alertdialog", { name: LEAVE });
  if (body) expect(asking).toHaveAccessibleDescription(body);
  await userEvent.click(within(asking).getByRole("button", { name: answer }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
}

/** Opens New role from the title button, once its checklist is there. */
async function openNewRole() {
  await userEvent.click(screen.getByRole("button", { name: "New role" }));
  const panel = await screen.findByRole("dialog", { name: "New role" });
  await within(panel).findByRole("checkbox", { name: "View orders" });
  return panel;
}

describe("Editing a custom role", () => {
  it("ticks Edit pricing, says what it needs, counts it, and saves the whole list", async () => {
    await renderRoles();
    const panel = await openRole("Production lead");
    expect(panel).toHaveTextContent("1 person and 1 invitation · 16 of 40 permissions");
    expect(within(panel).getByText("Changes apply on their next click.")).toBeInTheDocument();
    const save = within(panel).getByRole("button", { name: "Save role" });
    expect(save).toBeDisabled();

    const editPricing = within(panel).getByRole("checkbox", { name: "Edit pricing" });
    expect(editPricing).toBeEnabled();
    await userEvent.click(editPricing);
    expect(editPricing).toBeChecked();
    // The catalogue's name for what it requires, under it and in its description; nothing is ticked for them.
    expect(within(editPricing.closest("li")!).getByText("Needs View pricing")).toBeInTheDocument();
    expect(editPricing).toHaveAccessibleDescription(/Needs View pricing$/);
    expect(within(panel).getByRole("checkbox", { name: "View pricing" })).not.toBeChecked();
    expect(panel).toHaveTextContent("17 of 40 permissions");

    await userEvent.click(save);
    expect(await screen.findByText("Production lead saved. Changes apply on their next click.")).toBeInTheDocument();
    expect(writes).toEqual([{ method: "PUT", path: `/roles/${LEAD_ROLE_ID}/permissions`, key: null, body: { permissions: sorted([...ROLE_PERMISSIONS[LEAD_ROLE_ID]!, "pricing.write"]) } }]);
    await waitFor(() => expect(within(panel).getByRole("button", { name: "Save role" })).toBeDisabled());
    expect(editPricing).toBeChecked();

    // Saved, so another role opens without asking.
    await userEvent.click(roleButton("Member"));
    expect(await screen.findByRole("dialog", { name: "Member" })).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("greys every permission an admin doesn't hold, ticked or not, and says why", async () => {
    await renderRoles(PEOPLE_ADMIN);
    const panel = await openRole("Sales desk");
    const payments = within(panel).getByRole("heading", { level: 3, name: "Payments" }).closest("section")!;
    const ticks = within(payments).getAllByRole("checkbox");
    expect(ticks).toHaveLength(7);
    for (const tick of ticks) {
      expect(tick).toBeDisabled();
      expect(tick).not.toBeChecked();
      expect(tick).toHaveAccessibleDescription(/ You don't hold this, so you can't give it\.$/);
    }
    await userEvent.click(ticks[0]!);
    expect(ticks[0]).not.toBeChecked();
    expect(within(panel).getByRole("button", { name: "Save role" })).toBeDisabled();
    // What Petra holds can be ticked as usual.
    expect(within(panel).getByRole("checkbox", { name: "View orders" })).toBeEnabled();

    // Finance holds payments Petra lacks: they stay ticked and can't be taken off either.
    await userEvent.click(roleButton("Finance"));
    const finance = await screen.findByRole("dialog", { name: "Finance" });
    const viewPayments = await within(finance).findByRole("checkbox", { name: "View payments" });
    expect(viewPayments).toBeChecked();
    expect(viewPayments).toBeDisabled();
    await userEvent.click(viewPayments);
    expect(viewPayments).toBeChecked();
    expect(writes).toHaveLength(0);
  });
});

describe("Leaving with unsaved ticks", () => {
  it("asks before another role, Esc, Close or another tab; Keep editing keeps the ticks, Discard leaves", async () => {
    await renderRoles();
    let panel = await openRole("Production lead");
    await userEvent.click(within(panel).getByRole("checkbox", { name: "Edit pricing" }));
    const asked = "You changed 1 permission on Production lead. They'll be lost.";

    // Another role.
    await userEvent.click(roleButton("Member"));
    await answerLeave("Keep editing", asked);
    panel = screen.getByRole("dialog", { name: "Production lead" });
    expect(within(panel).getByRole("checkbox", { name: "Edit pricing" })).toBeChecked();
    await userEvent.click(roleButton("Member"));
    await answerLeave("Discard changes");
    expect(await screen.findByRole("dialog", { name: "Member" })).toBeInTheDocument();

    // Back on Production lead, the ticks are erp-api's again.
    panel = await openRole("Production lead");
    const editPricing = within(panel).getByRole("checkbox", { name: "Edit pricing" });
    expect(editPricing).not.toBeChecked();
    await userEvent.click(editPricing);

    // Esc.
    await userEvent.keyboard("{Escape}");
    await answerLeave("Keep editing", asked);
    expect(screen.getByRole("dialog", { name: "Production lead" })).toBeInTheDocument();

    // Another tab.
    await userEvent.click(screen.getByRole("tab", { name: "Users" }));
    await answerLeave("Keep editing", asked);
    expect(screen.getByRole("tab", { name: "Roles" })).toHaveAttribute("aria-selected", "true");

    // Close.
    await userEvent.click(within(screen.getByRole("dialog", { name: "Production lead" })).getByRole("button", { name: "Close" }));
    await answerLeave("Discard changes", asked);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(writes).toHaveLength(0);
  });

  it("doesn't ask once the ticks are back as they were", async () => {
    await renderRoles();
    const panel = await openRole("Production lead");
    const editPricing = within(panel).getByRole("checkbox", { name: "Edit pricing" });
    await userEvent.click(editPricing);
    await userEvent.click(editPricing);
    await userEvent.click(roleButton("Member"));
    expect(await screen.findByRole("dialog", { name: "Member" })).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});

describe("New role", () => {
  it("starts from Member's ticks, creates it with an Idempotency-Key, and opens it", async () => {
    await renderRoles();
    const panel = await openNewRole();
    expect(panel).toHaveTextContent("0 of 40 permissions");
    expect(within(panel).getByText("Nobody holds it until you give it to someone.")).toBeInTheDocument();
    const startFrom = within(panel).getByRole("combobox", { name: "Start from (optional)" });
    expect(startFrom).toHaveDisplayValue("Nothing ticked");

    await userEvent.type(within(panel).getByRole("textbox", { name: "Name" }), "QC inspector");
    await userEvent.selectOptions(startFrom, "Member");
    expect(within(panel).getByRole("checkbox", { name: "View orders" })).toBeChecked();
    expect(within(panel).getByRole("checkbox", { name: "Edit pricing" })).not.toBeChecked();
    expect(panel).toHaveTextContent("15 of 40 permissions");

    await userEvent.click(within(panel).getByRole("button", { name: "Create role" }));
    const made = await screen.findByRole("dialog", { name: "QC inspector" });
    expect(within(made).getByRole("heading", { level: 2 })).toHaveTextContent("QC inspector");
    expect(within(made).getByRole("checkbox", { name: "View orders" })).toBeChecked();
    expect(await screen.findByRole("button", { name: "QC inspector" })).toBeInTheDocument();

    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ method: "POST", path: "/roles", body: { name: "QC inspector", permissions: sorted(ROLE_PERMISSIONS[MEMBER_ROLE_ID]!) } });
    expect(writes[0]!.key).toEqual(expect.any(String));
    expect(writes[0]!.key).not.toBe("");
  });

  it("says under Name when another role has that name", async () => {
    await renderRoles();
    const panel = await openNewRole();
    const name = within(panel).getByRole("textbox", { name: "Name" });
    await userEvent.type(name, "Sales desk");
    await userEvent.click(within(panel).getByRole("button", { name: "Create role" }));

    expect(await within(panel).findByText("There's already a role called Sales desk.")).toBeInTheDocument();
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(name).toHaveAccessibleDescription("There's already a role called Sales desk.");
    expect(screen.getByRole("dialog", { name: "New role" })).toBeInTheDocument();
  });

  it("treats a name in another case as taken, and names the clashing role as written", async () => {
    await renderRoles();
    const panel = await openNewRole();
    const name = within(panel).getByRole("textbox", { name: "Name" });
    await userEvent.type(name, "sales desk");
    await userEvent.click(within(panel).getByRole("button", { name: "Create role" }));

    expect(await within(panel).findByText("There's already a role called Sales desk.")).toBeInTheDocument();
    expect(name).toHaveAttribute("aria-invalid", "true");
  });

  it("opens from Make a copy with the role's ticks and an empty name", async () => {
    await renderRoles();
    const member = await openRole("Member");
    await userEvent.click(within(member).getByRole("button", { name: "Make a copy" }));

    const panel = await screen.findByRole("dialog", { name: "New role" });
    expect(within(panel).getByRole("textbox", { name: "Name" })).toHaveValue("");
    expect(within(panel).getByRole("combobox", { name: "Start from (optional)" })).toHaveDisplayValue("Member");
    expect(await within(panel).findByRole("checkbox", { name: "View orders" })).toBeChecked();
    expect(within(panel).getByRole("checkbox", { name: "Edit pricing" })).not.toBeChecked();
    expect(panel).toHaveTextContent("15 of 40 permissions");
  });
});

describe("Rename and Delete", () => {
  it("renames from the ⋯ menu, refusing a name another role has", async () => {
    await renderRoles();
    const panel = await openRole("Finance");
    await userEvent.click(within(panel).getByRole("button", { name: "More for Finance" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));

    const dialog = await screen.findByRole("dialog", { name: "Rename Finance" });
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("Finance");
    await userEvent.clear(name);
    await userEvent.type(name, "Sales desk");
    await userEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    expect(await within(dialog).findByText("There's already a role called Sales desk.")).toBeInTheDocument();

    // Another case of the same name clashes too, and the message names the role as written.
    await userEvent.clear(name);
    await userEvent.type(name, "sales desk");
    await userEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    expect(await within(dialog).findByText("There's already a role called Sales desk.")).toBeInTheDocument();

    await userEvent.clear(name);
    await userEvent.type(name, "Money");
    await userEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Rename Finance" })).not.toBeInTheDocument());
    expect(await screen.findByRole("button", { name: "Money" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Finance" })).not.toBeInTheDocument();
    expect(await screen.findByRole("dialog", { name: "Money" })).toBeInTheDocument();
    expect(writes.map((write) => [write.method, write.path, write.body])).toEqual([
      ["PATCH", `/roles/${FINANCE_ROLE_ID}`, { name: "Sales desk" }],
      ["PATCH", `/roles/${FINANCE_ROLE_ID}`, { name: "sales desk" }],
      ["PATCH", `/roles/${FINANCE_ROLE_ID}`, { name: "Money" }],
    ]);
  });

  it("asks before deleting Finance, then removes it", async () => {
    await renderRoles();
    const panel = await openRole("Finance");
    await userEvent.click(within(panel).getByRole("button", { name: "More for Finance" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete role" }));

    let asking = await screen.findByRole("alertdialog", { name: "Delete Finance?" });
    expect(asking).toHaveAccessibleDescription("Nobody has this role and no invitation uses it. This can't be undone.");
    await userEvent.click(within(asking).getByRole("button", { name: "Keep it" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(roleButton("Finance")).toBeInTheDocument();

    // Where Finance's row is, so focus can be checked on the row that takes its place.
    const names = () => [...document.querySelectorAll<HTMLButtonElement>("tbody button[aria-haspopup]")];
    const place = names().indexOf(roleButton("Finance") as HTMLButtonElement);
    await userEvent.click(within(screen.getByRole("dialog", { name: "Finance" })).getByRole("button", { name: "More for Finance" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete role" }));
    asking = await screen.findByRole("alertdialog", { name: "Delete Finance?" });
    await userEvent.click(within(asking).getByRole("button", { name: "Delete role" }));

    expect(await screen.findByText("Finance deleted.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Finance" })).not.toBeInTheDocument());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // Its row went with it, so focus lands on the row now in its place, not on the page's start.
    await waitFor(() => expect(names()[place]).toHaveFocus());
    expect(writes).toEqual([{ method: "DELETE", path: `/roles/${FINANCE_ROLE_ID}`, key: null, body: null }]);
  });

  it("shows erp-api's only_role, naming who has no other role, and keeps Delete off", async () => {
    await renderRoles();
    const panel = await openRole("Production lead");
    await userEvent.click(within(panel).getByRole("button", { name: "More for Production lead" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete role" }));

    const asking = await screen.findByRole("alertdialog", { name: "Delete Production lead?" });
    expect(asking).toHaveAccessibleDescription(
      "1 person and 1 invitation have this role. They lose its permissions on their next click; the invitation is cancelled.",
    );
    await userEvent.click(within(asking).getByRole("button", { name: "Delete role" }));

    expect(await within(asking).findByRole("alert")).toHaveTextContent("Dren Krasniqi has no other role. Give them another role first, then delete this one.");
    expect(within(asking).getByRole("button", { name: "Delete role" })).toBeDisabled();
    // While the dialog is open the list behind is hidden from the accessibility tree, so close it first.
    await userEvent.click(within(asking).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(roleButton("Production lead")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Production lead" })).toBeInTheDocument();
    expect(writes).toEqual([{ method: "DELETE", path: `/roles/${LEAD_ROLE_ID}`, key: null, body: null }]);
  });
});
