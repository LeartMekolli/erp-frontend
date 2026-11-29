import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setScreenWidth } from "../../../../test/media";
import { INVITED_EMAILS } from "../../../../test/fake-erp-api/people";
import { FAKE_API_URL, LEAD_ROLE_ID, MEMBER_ROLE_ID, PEOPLE_ADMIN, PEOPLE_READER, SALES_ROLE_ID, STAFF, type FakeUser } from "../../../../test/fake-erp-api/seed";
import { fakeState, resetFakeState } from "../../../../test/fake-erp-api/state";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";

import { SettingsPage } from "../settings-page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/settings",
  notFound: vi.fn(),
}));

// The workspace's today is 27 Nov 2026 (UTC). The fake's invitations: mira made now (7 days left, email
// failed), ilir two days ago (5 days left), valon ending at 23:59:59 today, late.hire expired three days ago.
const NOW = Date.parse("2026-11-27T10:00:00Z");
const NEW_EMAIL = "petra.new@demo.example.test";

let posts: { key: string | null; body: unknown }[] = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  resetFakeState();
  posts = [];
  server.events.on("request:start", ({ request }) => {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/users/invitations") return;
    const key = request.headers.get("idempotency-key");
    void request
      .clone()
      .json()
      .then((body: unknown) => posts.push({ key, body }));
  });
  setScreenWidth(1280);
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Renders Settings as `user` and opens Invitations, once its rows have come. */
async function openInvitations(user: FakeUser) {
  renderAs(user, <SettingsPage />);
  await userEvent.click(await screen.findByRole("tab", { name: "Invitations" }));
  return screen.findByRole("tabpanel", { name: "Invitations" });
}

async function rowOf(email: string) {
  const cell = await screen.findByText(email);
  const row = cell.closest("tr");
  if (!row) throw new Error(`no row for ${email}`);
  return row;
}

/** Opens Invite someone from the title button. */
async function openInvite() {
  await userEvent.click(screen.getByRole("button", { name: "Invite someone" }));
  const dialog = await screen.findByRole("dialog", { name: "Invite someone" });
  await within(dialog).findByLabelText("Email");
  return dialog;
}

async function inviteEmail(dialog: HTMLElement, email: string) {
  const field = within(dialog).getByLabelText("Email");
  await userEvent.clear(field);
  await userEvent.type(field, email);
  await userEvent.click(within(dialog).getByRole("button", { name: "Send invitation" }));
}

describe("Invitations list", () => {
  it("shows each invitation with its role, who invited, time left and email", async () => {
    await openInvitations(STAFF);

    const mira = await rowOf(INVITED_EMAILS.failed);
    expect(within(mira).getByText("Production lead")).toBeInTheDocument();
    expect(within(mira).getByText("Dana")).toBeInTheDocument();
    expect(within(mira).getByText("Today")).toBeInTheDocument();
    expect(within(mira).getByText("7 days left")).toBeInTheDocument();
    // Not sent: a red dot plus the word.
    const notSent = within(mira).getByText("Not sent");
    expect(notSent.querySelector("[data-dot]")).toHaveAttribute("data-dot", "late");

    const ilir = await rowOf(INVITED_EMAILS.sent);
    expect(within(ilir).getByText("25 Nov")).toBeInTheDocument();
    expect(within(ilir).getByText("5 days left")).toBeInTheDocument();
    expect(within(ilir).getByText("Sent").querySelector("[data-dot]")).toHaveAttribute("data-dot", "ok");

    const valon = await rowOf(INVITED_EMAILS.endsToday);
    expect(within(valon).getByText("Ends today")).toBeInTheDocument();
    // The invitation says its role is built in, so it reads capitalised.
    expect(within(valon).getByText("Member")).toBeInTheDocument();

    const late = await rowOf(INVITED_EMAILS.expired);
    expect(within(late).getByText("Expired")).toBeInTheDocument();
    expect(within(late).getByRole("button", { name: `Send again to ${INVITED_EMAILS.expired}` })).toBeInTheDocument();

    // Newest first: mira, ilir, valon, then the expired one.
    const emails = screen.getAllByRole("row").slice(1).map((row) => row.getAttribute("data-email"));
    expect(emails).toEqual([INVITED_EMAILS.failed, INVITED_EMAILS.sent, INVITED_EMAILS.endsToday, INVITED_EMAILS.expired]);
    expect(screen.getByText("Once someone joins, they move to Users.")).toBeInTheDocument();
    expect(window.location.search).toBe("");
    expect(window.location.hash).toBe("");
  });

  it("says nobody is waiting, with Invite someone that opens the dialog", async () => {
    server.use(http.get(`${FAKE_API_URL}/users/invitations`, () => HttpResponse.json({ data: [], next_cursor: null })));
    const panel = await openInvitations(STAFF);

    expect(await within(panel).findByText("Nobody is waiting to join.")).toBeInTheDocument();
    expect(within(panel).getByText("Invite someone, and they show here until they accept.")).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole("button", { name: "Invite someone" }));
    expect(await screen.findByRole("dialog", { name: "Invite someone" })).toBeInTheDocument();
  });

  it("shows the list to someone with user.read only, without Send again, Cancel or Invite someone", async () => {
    const panel = await openInvitations(PEOPLE_READER);

    await rowOf(INVITED_EMAILS.failed);
    expect(within(panel).queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Invite someone" })).not.toBeInTheDocument();
  });
});

describe("Invite someone", () => {
  it("sends the email and role with an Idempotency-Key, closes, and says it was sent", async () => {
    await openInvitations(STAFF);
    await rowOf(INVITED_EMAILS.failed);
    const dialog = await openInvite();

    // Each role says what it gives; Member is picked to start with.
    const member = await within(dialog).findByRole("radio", { name: "Member" });
    expect(member).toBeChecked();
    expect(member).toHaveAccessibleDescription("15 permissions");
    expect(within(dialog).getByRole("radio", { name: "Production lead" })).toHaveAccessibleDescription("16 permissions");
    expect(within(dialog).getByRole("radio", { name: "Owner" })).toHaveAccessibleDescription("Every permission");
    expect(within(dialog).getAllByText("Built in")).toHaveLength(3);

    await userEvent.type(within(dialog).getByLabelText("Email"), "  Petra.New@Demo.Example.test ");
    await userEvent.click(within(dialog).getByRole("radio", { name: "Production lead" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Send invitation" }));

    expect(await screen.findByText(`${NEW_EMAIL} is invited for 7 days.`)).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Invite someone" })).not.toBeInTheDocument();
    expect(posts).toHaveLength(1);
    expect(posts[0]!.key).toEqual(expect.any(String));
    expect(posts[0]!.body).toEqual({ email: NEW_EMAIL, role_id: LEAD_ROLE_ID });
    // The new invitation is on the list, first.
    await rowOf(NEW_EMAIL);
    expect(screen.getAllByRole("row")[1]).toHaveAttribute("data-email", NEW_EMAIL);

    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(`${NEW_EMAIL} is invited for 7 days.`)).not.toBeInTheDocument();
  });

  it("checks the email before sending", async () => {
    await openInvitations(STAFF);
    const dialog = await openInvite();

    await inviteEmail(dialog, "not an email");
    expect(await within(dialog).findByText("Enter an email such as name@example.com")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Email")).toHaveAttribute("aria-invalid", "true");
    expect(within(dialog).getByLabelText("Email")).toHaveAttribute("maxLength", "320");
    expect(posts).toHaveLength(0);
  });

  it("warns when the email wasn't sent, and Send again sends it once more with a new key", async () => {
    fakeState().people.setInvitationEmail("failed");
    await openInvitations(STAFF);
    const dialog = await openInvite();
    await within(dialog).findByRole("radio", { name: "Member" });
    await inviteEmail(dialog, NEW_EMAIL);

    expect(await screen.findByText(`${NEW_EMAIL} is invited, but the email wasn't sent.`)).toBeInTheDocument();
    fakeState().people.setInvitationEmail("sent");
    await userEvent.click(screen.getByRole("button", { name: "Send again" }));

    expect(await screen.findByText(`${NEW_EMAIL} is invited for 7 days.`)).toBeInTheDocument();
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1]!.body).toEqual({ email: NEW_EMAIL, role_id: MEMBER_ROLE_ID });
    expect(posts[1]!.key).not.toBe(posts[0]!.key);
  });

  it("says who already works here, and opens a deactivated person's panel on Users", async () => {
    await openInvitations(STAFF);
    const dialog = await openInvite();
    await within(dialog).findByRole("radio", { name: "Member" });

    await inviteEmail(dialog, "era@demo.example.test");
    expect(await within(dialog).findByText("Era Morina already works here. Change their roles from their panel on Users.")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Email")).toHaveAttribute("aria-invalid", "true");
    expect(within(dialog).queryByRole("button", { name: /panel/ })).not.toBeInTheDocument();

    await inviteEmail(dialog, "granit@demo.example.test");
    expect(await within(dialog).findByText("Granit Thaqi was deactivated. Reactivate them instead; they keep their roles.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Open Granit's panel" }));

    const panel = await screen.findByRole("dialog", { name: "Granit Thaqi" });
    expect(within(panel).getByRole("button", { name: "Reactivate" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Users" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("dialog", { name: "Invite someone" })).not.toBeInTheDocument();
  });

  it("greys the roles someone who isn't the owner can't give, with the reason", async () => {
    await openInvitations(PEOPLE_ADMIN);
    const dialog = await openInvite();

    const owner = await within(dialog).findByRole("radio", { name: "Owner" });
    expect(owner).toBeDisabled();
    expect(owner).toHaveAccessibleDescription("Every permission. Only an owner can give Owner.");
    // Accountant holds View payments, which Petra doesn't; the name comes from erp-api's catalogue.
    const accountant = within(dialog).getByRole("radio", { name: "Accountant" });
    expect(accountant).toBeDisabled();
    await waitFor(() => expect(accountant).toHaveAccessibleDescription("Has View payments, which you don't hold, so you can't give it."));
    expect(within(dialog).getByRole("radio", { name: "Member" })).toBeDisabled();
    expect(within(dialog).getByRole("radio", { name: "Finance" })).toBeDisabled();
    expect(within(dialog).getByRole("radio", { name: "Production lead" })).toBeEnabled();
    expect(within(dialog).getByRole("radio", { name: "Sales desk" })).toBeEnabled();

    // Member can't be given, so nothing is picked to start with.
    await inviteEmail(dialog, NEW_EMAIL);
    expect(await within(dialog).findByText("Pick a role.")).toBeInTheDocument();
    expect(posts).toHaveLength(0);
  });

  it("still says plainly when erp-api refuses a role", async () => {
    server.use(
      http.post(`${FAKE_API_URL}/users/invitations`, () =>
        HttpResponse.json(
          { type: "about:blank", title: "Forbidden", status: 403, detail: "Refused", code: "exceeds_own_permissions", permissions: ["payment.refund"] },
          { status: 403 },
        ),
      ),
    );
    await openInvitations(PEOPLE_ADMIN);
    const dialog = await openInvite();
    await userEvent.click(await within(dialog).findByRole("radio", { name: "Sales desk" }));
    await inviteEmail(dialog, NEW_EMAIL);

    const alert = await within(dialog).findByRole("alert");
    // The names come from the catalogue, drawn whenever it's read.
    await waitFor(() => expect(alert).toHaveTextContent("This role has Refund payments, which you don't hold, so you can't give it."));
    expect(screen.getByRole("dialog", { name: "Invite someone" })).toBeInTheDocument();
  });
});

describe("Row actions", () => {
  it("Send again invites the same email and role, with a fresh key each time", async () => {
    await openInvitations(STAFF);
    const ilir = await rowOf(INVITED_EMAILS.sent);

    await userEvent.click(within(ilir).getByRole("button", { name: `Send again to ${INVITED_EMAILS.sent}` }));
    expect(await screen.findByText(`${INVITED_EMAILS.sent} is invited for 7 days.`)).toBeInTheDocument();
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]!.body).toEqual({ email: INVITED_EMAILS.sent, role_id: SALES_ROLE_ID });

    // The row stays, now with a fresh 7 days, at the top.
    await waitFor(() => expect(screen.getAllByRole("row")[1]).toHaveAttribute("data-email", INVITED_EMAILS.sent));
    expect(within(await rowOf(INVITED_EMAILS.sent)).getByText("7 days left")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: `Send again to ${INVITED_EMAILS.sent}` }));
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1]!.body).toEqual(posts[0]!.body);
    expect(posts[1]!.key).not.toBe(posts[0]!.key);
  });

  it("Cancel asks first; Keep it keeps the row, Cancel invitation takes it off", async () => {
    await openInvitations(STAFF);
    await rowOf(INVITED_EMAILS.sent);
    const cancel = screen.getByRole("button", { name: `Cancel the invitation to ${INVITED_EMAILS.sent}` });

    await userEvent.click(cancel);
    let ask = await screen.findByRole("alertdialog", { name: "Cancel this invitation?" });
    expect(ask).toHaveAccessibleDescription(`The link sent to ${INVITED_EMAILS.sent} stops working now. You can invite them again later.`);
    await userEvent.click(within(ask).getByRole("button", { name: "Keep it" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await waitFor(() => expect(cancel).toHaveFocus());
    expect(screen.getByText(INVITED_EMAILS.sent)).toBeInTheDocument();

    await userEvent.click(cancel);
    ask = await screen.findByRole("alertdialog", { name: "Cancel this invitation?" });
    await userEvent.click(within(ask).getByRole("button", { name: "Cancel invitation" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByText(INVITED_EMAILS.sent)).not.toBeInTheDocument());
    expect(screen.getByText(INVITED_EMAILS.failed)).toBeInTheDocument();
  });
});

describe("On a phone", () => {
  beforeEach(() => setScreenWidth(375));

  it("stacks each row and puts Send again and Cancel in a menu", async () => {
    await openInvitations(STAFF);
    const mira = await rowOf(INVITED_EMAILS.failed);

    expect(mira).toHaveTextContent("Production lead · 7 days left");
    expect(within(mira).queryByRole("button", { name: `Send again to ${INVITED_EMAILS.failed}` })).not.toBeInTheDocument();
    await userEvent.click(within(mira).getByRole("button", { name: `Actions for ${INVITED_EMAILS.failed}` }));
    expect(await screen.findByRole("menuitem", { name: "Cancel" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("menuitem", { name: "Send again" }));

    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]!.body).toEqual({ email: INVITED_EMAILS.failed, role_id: LEAD_ROLE_ID });
  });

  it("picks the role from a native select with its summary under it", async () => {
    await openInvitations(STAFF);
    const dialog = await openInvite();

    const role = await within(dialog).findByRole("combobox", { name: "Role" });
    expect(role).toHaveValue(MEMBER_ROLE_ID);
    expect(role).toHaveAccessibleDescription("15 permissions");
    await userEvent.selectOptions(role, LEAD_ROLE_ID);
    expect(role).toHaveAccessibleDescription("16 permissions");
  });
});
