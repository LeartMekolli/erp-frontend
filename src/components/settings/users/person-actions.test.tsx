import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setScreenWidth } from "../../../../test/media";
import {
  CASTING_SKILL_ID,
  DREN_ID,
  ERA_ID,
  FAKE_API_URL,
  FINAL_QC_SKILL_ID,
  MEMBER_ROLE_ID,
  PEOPLE_ADMIN,
  PEOPLE_READER,
  PLATING_SKILL_ID,
  POLISHING_SKILL_ID,
  SALES_ROLE_ID,
  STAFF,
  type FakeUser,
} from "../../../../test/fake-erp-api/seed";
import { fakeState, resetFakeState } from "../../../../test/fake-erp-api/state";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";

import { SettingsPage } from "../settings-page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/settings",
  notFound: vi.fn(),
}));

// The workspace's today is 27 Nov 2026 (UTC), so Dren's Polishing, six days on, runs out 3 Dec.
const NOW = Date.parse("2026-11-27T10:00:00Z");
const ONLY_OWNER = "You're the only owner, so Owner can't be taken off you until someone else has it.";
const refusal = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  HttpResponse.json({ type: "about:blank", title: "Refused", status, detail: "Refused", code, ...extra }, { status });

let puts: { path: string; body: unknown }[] = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  resetFakeState();
  puts = [];
  server.events.on("request:start", ({ request }) => {
    if (request.method !== "PUT") return;
    const path = new URL(request.url).pathname;
    void request
      .clone()
      .json()
      .then((body: unknown) => puts.push({ path, body }));
  });
  setScreenWidth(1280);
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** `/me` for STAFF without one permission; the fake's routes still let the token through. */
function staffWithout(permission: string) {
  server.use(
    http.get(`${FAKE_API_URL}/me`, () => {
      const me = fakeState().me(STAFF);
      return HttpResponse.json({ ...me, permissions: me.permissions.filter((held) => held !== permission) });
    }),
  );
}

/** Renders Settings as `user` and opens `name`'s panel. */
async function openPerson(user: FakeUser, name: string) {
  renderAs(user, <SettingsPage />);
  await userEvent.click(await screen.findByRole("button", { name }));
  return screen.findByRole("dialog", { name });
}

async function openEditor(panel: HTMLElement, button: "Change roles" | "Change skills", label: string) {
  await userEvent.click(within(panel).getByRole("button", { name: button }));
  return screen.findByRole("dialog", { name: label });
}

/** Answers "Leave without saving?" with Discard changes, and waits for it to go. */
async function discardChanges() {
  const asking = await screen.findByRole("alertdialog", { name: "Leave without saving?" });
  await userEvent.click(within(asking).getByRole("button", { name: "Discard changes" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
}

describe("Change roles", () => {
  it("greys what a non-owner can't give, says why, and saves the ticked roles", async () => {
    const panel = await openPerson(PEOPLE_ADMIN, "Era Morina");
    const editor = await openEditor(panel, "Change roles", "Change Era Morina's roles");

    expect(within(editor).getByRole("heading", { name: "Era Morina's roles" })).toBeInTheDocument();
    expect(within(editor).getByText("Tick every role Era should have.")).toBeInTheDocument();
    const owner = await within(editor).findByRole("checkbox", { name: "Owner" });
    expect(owner).toBeDisabled();
    expect(owner).not.toBeChecked();
    // The reason sits in the line under the role, after what the role holds.
    expect(within(editor).getByText(/Only an owner can give Owner\./)).toBeVisible();
    expect(owner).toHaveAccessibleDescription("Every permission. Only an owner can give Owner.");
    expect(within(editor).getAllByText("Built in")).toHaveLength(3);

    // Accountant holds View payments, which Petra doesn't; the names come from erp-api's catalogue.
    const accountant = within(editor).getByRole("checkbox", { name: "Accountant" });
    expect(accountant).toBeDisabled();
    await waitFor(() => expect(accountant).toHaveAccessibleDescription("Has View payments, which you don't hold, so you can't give it."));
    // Era keeps Member, which Petra can neither give nor take away.
    const member = within(editor).getByRole("checkbox", { name: "Member" });
    expect(member).toBeChecked();
    expect(member).toBeDisabled();
    expect(within(editor).getByRole("checkbox", { name: "Finance" })).toBeDisabled();
    expect(within(editor).getByRole("checkbox", { name: "Production lead" })).toBeEnabled();
    expect(within(editor).getByText("Era will get a notification.")).toBeInTheDocument();

    const save = within(editor).getByRole("button", { name: "Save roles" });
    expect(save).toBeDisabled();
    await userEvent.click(within(editor).getByRole("checkbox", { name: "Sales desk" }));
    expect(save).toBeEnabled();
    await userEvent.click(save);

    const back = await screen.findByRole("dialog", { name: "Era Morina" });
    await waitFor(() => expect(within(back).getByText("Sales desk")).toBeInTheDocument());
    expect(within(back).getByText("Member")).toBeInTheDocument();
    expect(puts).toHaveLength(1);
    expect(puts[0]!.path).toBe(`/users/${ERA_ID}/roles`);
    expect([...(puts[0]!.body as { role_ids: string[] }).role_ids].sort()).toEqual([MEMBER_ROLE_ID, SALES_ROLE_ID].sort());
  });

  it("keeps at least one role ticked before Save", async () => {
    const panel = await openPerson(PEOPLE_ADMIN, "Dren Krasniqi");
    const editor = await openEditor(panel, "Change roles", "Change Dren Krasniqi's roles");
    const save = within(editor).getByRole("button", { name: "Save roles" });

    await userEvent.click(await within(editor).findByRole("checkbox", { name: "Sales desk" }));
    expect(save).toBeEnabled();
    await userEvent.click(within(editor).getByRole("checkbox", { name: "Sales desk" }));
    await userEvent.click(within(editor).getByRole("checkbox", { name: "Production lead" }));
    expect(within(editor).getByRole("checkbox", { name: "Production lead" })).not.toBeChecked();
    expect(save).toBeDisabled();
  });

  it("shows erp-api's exceeds_own_permissions in words above the Save bar", async () => {
    server.use(http.put(`${FAKE_API_URL}/users/:id/roles`, () => refusal(403, "exceeds_own_permissions", { permissions: ["payment.refund"] })));
    const panel = await openPerson(PEOPLE_ADMIN, "Dren Krasniqi");
    const editor = await openEditor(panel, "Change roles", "Change Dren Krasniqi's roles");
    await userEvent.click(await within(editor).findByRole("checkbox", { name: "Sales desk" }));
    // The catalogue is read with the roles; wait for it so the refusal names the permission.
    await waitFor(() =>
      expect(within(editor).getByRole("checkbox", { name: "Accountant" })).toHaveAccessibleDescription("Has View payments, which you don't hold, so you can't give it."),
    );
    await userEvent.click(within(editor).getByRole("button", { name: "Save roles" }));

    expect(await within(editor).findByRole("alert")).toHaveTextContent("This gives or takes away Refund payments, which you don't hold.");
    expect(screen.getByRole("dialog", { name: "Change Dren Krasniqi's roles" })).toBeInTheDocument();
  });
});

describe("Leaving Change roles or Change skills with changes", () => {
  it("asks before another row; Keep editing keeps the ticks, Discard switches", async () => {
    const panel = await openPerson(STAFF, "Dren Krasniqi");
    const editor = await openEditor(panel, "Change roles", "Change Dren Krasniqi's roles");
    await userEvent.click(await within(editor).findByRole("checkbox", { name: "Sales desk" }));

    await userEvent.click(screen.getByRole("button", { name: "Era Morina" }));
    let asking = await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    expect(asking).toHaveAccessibleDescription("You changed Dren's roles. They'll be lost.");
    await userEvent.click(within(asking).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    const kept = screen.getByRole("dialog", { name: "Change Dren Krasniqi's roles" });
    expect(within(kept).getByRole("checkbox", { name: "Sales desk" })).toBeChecked();

    await userEvent.click(screen.getByRole("button", { name: "Era Morina" }));
    asking = await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    await userEvent.click(within(asking).getByRole("button", { name: "Discard changes" }));
    expect(await screen.findByRole("dialog", { name: "Era Morina" })).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(puts).toHaveLength(0);

    // Back on Dren, his details show, not the editor that was left.
    await userEvent.click(screen.getByRole("button", { name: "Dren Krasniqi" }));
    const dren = await screen.findByRole("dialog", { name: "Dren Krasniqi" });
    expect(within(dren).getByRole("button", { name: "Change roles" })).toBeInTheDocument();
  });

  it("asks on Esc with changed skills, and on Back too", async () => {
    const panel = await openPerson(STAFF, "Dren Krasniqi");
    const editor = await openEditor(panel, "Change skills", "Change Dren Krasniqi's skills");
    await userEvent.click(await within(editor).findByRole("checkbox", { name: "Plating" }));

    await userEvent.keyboard("{Escape}");
    const asking = await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    expect(asking).toHaveAccessibleDescription("You changed Dren's skills. They'll be lost.");
    await userEvent.click(within(asking).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(within(screen.getByRole("dialog", { name: "Change Dren Krasniqi's skills" })).getByRole("checkbox", { name: "Plating" })).toBeChecked();

    await userEvent.click(within(editor).getByRole("button", { name: "Back to Dren Krasniqi" }));
    await discardChanges();
    expect(await screen.findByRole("dialog", { name: "Dren Krasniqi" })).toBeInTheDocument();
    expect(puts).toHaveLength(0);
  });

  it("asks before Invite someone opens another person's panel", async () => {
    const panel = await openPerson(STAFF, "Dren Krasniqi");
    const editor = await openEditor(panel, "Change roles", "Change Dren Krasniqi's roles");
    await userEvent.click(await within(editor).findByRole("checkbox", { name: "Sales desk" }));

    // From 768px the panel leaves the title button usable; Granit was deactivated, so the dialog offers his panel.
    await userEvent.click(screen.getByRole("button", { name: "Invite someone" }));
    const invite = await screen.findByRole("dialog", { name: "Invite someone" });
    await within(invite).findByRole("radio", { name: "Member" });
    const email = within(invite).getByLabelText("Email");
    await userEvent.type(email, "granit@demo.example.test");
    await userEvent.click(within(invite).getByRole("button", { name: "Send invitation" }));
    await userEvent.click(await within(invite).findByRole("button", { name: "Open Granit's panel" }));

    const asking = await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    expect(asking).toHaveAccessibleDescription("You changed Dren's roles. They'll be lost.");
    expect(screen.queryByRole("dialog", { name: "Invite someone" })).not.toBeInTheDocument();
    await userEvent.click(within(asking).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(within(screen.getByRole("dialog", { name: "Change Dren Krasniqi's roles" })).getByRole("checkbox", { name: "Sales desk" })).toBeChecked();
    expect(puts).toHaveLength(0);
  });

  it("doesn't ask once the ticks are back as they were", async () => {
    const panel = await openPerson(STAFF, "Dren Krasniqi");
    const editor = await openEditor(panel, "Change roles", "Change Dren Krasniqi's roles");
    const sales = await within(editor).findByRole("checkbox", { name: "Sales desk" });
    await userEvent.click(sales);
    await userEvent.click(sales);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});

describe("Your own panel", () => {
  it("has no Deactivate or Change skills, and the last owner can't take Owner off", async () => {
    const panel = await openPerson(STAFF, "Dana");
    expect(within(panel).queryByRole("button", { name: "Deactivate" })).not.toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "Change skills" })).not.toBeInTheDocument();
    expect(within(panel).getByText("Someone else records your skills.")).toBeInTheDocument();
    expect(await within(panel).findByText(ONLY_OWNER)).toBeInTheDocument();

    const editor = await openEditor(panel, "Change roles", "Change Dana's roles");
    await userEvent.click(await within(editor).findByRole("checkbox", { name: "Member" }));
    await userEvent.click(within(editor).getByRole("checkbox", { name: "Owner" }));
    await userEvent.click(within(editor).getByRole("button", { name: "Save roles" }));

    expect(await within(editor).findByRole("alert")).toHaveTextContent(ONLY_OWNER);
  });
});

describe("Change skills", () => {
  it("shows a Last day for a ticked skill and sends a held day back as it was", async () => {
    const panel = await openPerson(STAFF, "Dren Krasniqi");
    const editor = await openEditor(panel, "Change skills", "Change Dren Krasniqi's skills");
    expect(within(editor).getByRole("heading", { name: "Dren Krasniqi's skills" })).toBeInTheDocument();
    expect(within(editor).getByText("Only people with a step's skill can work that step.")).toBeInTheDocument();

    const plating = await within(editor).findByRole("checkbox", { name: "Plating" });
    expect(plating).not.toBeChecked();
    expect(within(editor).queryByLabelText("Plating Last day")).not.toBeInTheDocument();
    expect(within(editor).getByText("Runs out in 6 days.")).toBeInTheDocument();
    const polishing = within(editor).getByLabelText("Polishing Last day");
    expect(polishing).toHaveProperty("value", "2026-12-03");
    // A day Dren already holds has no minimum, so an expired one could be kept too.
    expect(polishing).not.toHaveAttribute("min");

    await userEvent.click(plating);
    const day = within(editor).getByLabelText("Plating Last day");
    expect(day).toHaveAttribute("min", "2026-11-27");
    expect(day).toHaveProperty("value", "");
    expect(within(editor).getByText("4 skills")).toBeInTheDocument();
    await userEvent.click(within(editor).getByRole("button", { name: "Save skills" }));

    const back = await screen.findByRole("dialog", { name: "Dren Krasniqi" });
    await waitFor(() => expect(within(back).getByText("Plating")).toBeInTheDocument());
    expect(puts).toHaveLength(1);
    expect(puts[0]!.path).toBe(`/users/${DREN_ID}/skills`);
    expect(puts[0]!.body).toEqual({
      skills: [
        { skill_id: CASTING_SKILL_ID, expires_on: "2027-03-03" },
        { skill_id: FINAL_QC_SKILL_ID, expires_on: null },
        { skill_id: PLATING_SKILL_ID, expires_on: null },
        { skill_id: POLISHING_SKILL_ID, expires_on: "2026-12-03" },
      ],
    });
  });

  it("refuses a new day in the past, and shows erp-api's expires_in_past under that skill", async () => {
    const panel = await openPerson(STAFF, "Dren Krasniqi");
    const editor = await openEditor(panel, "Change skills", "Change Dren Krasniqi's skills");
    await userEvent.click(await within(editor).findByRole("checkbox", { name: "Plating" }));
    const day = within(editor).getByLabelText("Plating Last day");

    // Before today: AMI says so without asking erp-api.
    fireEvent.change(day, { target: { value: "2026-11-20" } });
    await userEvent.click(within(editor).getByRole("button", { name: "Save skills" }));
    await waitFor(() => expect(day).toHaveAttribute("aria-invalid", "true"));
    expect(day).toHaveAccessibleDescription(expect.stringContaining("Pick today or a later day."));
    expect(puts).toHaveLength(0);

    // Today, but erp-api's today has moved on: it names Plating's place in the request, so the error lands
    // under Plating, not Polishing.
    server.use(
      http.put(`${FAKE_API_URL}/users/:id/skills`, async ({ request }) => {
        const { skills } = (await request.json()) as { skills: { skill_id: string }[] };
        const at = skills.findIndex((held) => held.skill_id === PLATING_SKILL_ID);
        const message = "A skill's last day can't be in the past";
        return refusal(400, "expires_in_past", { skill_id: PLATING_SKILL_ID, errors: [{ path: `skills.${at}.expires_on`, message }] });
      }),
    );
    fireEvent.change(day, { target: { value: "2026-11-27" } });
    await waitFor(() => expect(day).not.toHaveAttribute("aria-invalid"));
    await userEvent.click(within(editor).getByRole("button", { name: "Save skills" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    await waitFor(() => expect(day).toHaveAttribute("aria-invalid", "true"));
    expect(within(editor).getByText("Pick today or a later day.")).toBeInTheDocument();
    expect(within(editor).getByLabelText("Polishing Last day")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByRole("dialog", { name: "Change Dren Krasniqi's skills" })).toBeInTheDocument();
  });
});

describe("Deactivate and reactivate", () => {
  it("asks first, then signs Dren out and takes him off the Active list", async () => {
    const panel = await openPerson(STAFF, "Dren Krasniqi");
    expect(within(panel).getByText("Signs them out at once.")).toBeInTheDocument();

    await userEvent.click(within(panel).getByRole("button", { name: "Deactivate" }));
    let asking = await screen.findByRole("alertdialog", { name: "Deactivate Dren Krasniqi?" });
    expect(asking).toHaveAccessibleDescription(
      "Dren is signed out straight away and can't sign in again. Their roles, skills and everything they did stay as they are, and you can reactivate them later.",
    );
    await userEvent.click(within(asking).getByRole("button", { name: "Keep Dren" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());

    await userEvent.click(within(panel).getByRole("button", { name: "Deactivate" }));
    asking = await screen.findByRole("alertdialog", { name: "Deactivate Dren Krasniqi?" });
    await userEvent.click(within(asking).getByRole("button", { name: "Deactivate" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByRole("button", { name: "Dren Krasniqi" })).not.toBeInTheDocument());
    await waitFor(() => expect(within(panel).getByText("Deactivated")).toBeInTheDocument());
    await waitFor(() => expect(within(panel).getByRole("button", { name: "Reactivate" })).toHaveFocus());
  });

  it("says in the dialog when the person holds more than you", async () => {
    const panel = await openPerson(PEOPLE_ADMIN, "Era Morina");
    await userEvent.click(within(panel).getByRole("button", { name: "Deactivate" }));
    const asking = await screen.findByRole("alertdialog", { name: "Deactivate Era Morina?" });
    await userEvent.click(within(asking).getByRole("button", { name: "Deactivate" }));

    expect(await within(asking).findByText("Era has View templates and View payments, which you don't hold.")).toBeInTheDocument();
    expect(screen.getByRole("alertdialog", { name: "Deactivate Era Morina?" })).toBeInTheDocument();
  });

  it("reactivates Granit without asking", async () => {
    renderAs(STAFF, <SettingsPage />);
    await screen.findByRole("button", { name: "Dren Krasniqi" });
    await userEvent.click(screen.getByRole("radio", { name: "Deactivated" }));
    await userEvent.click(await screen.findByRole("button", { name: "Granit Thaqi" }));
    const panel = await screen.findByRole("dialog", { name: "Granit Thaqi" });
    expect(within(panel).getByText("They sign in with their old password.")).toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "Deactivate" })).not.toBeInTheDocument();

    await userEvent.click(within(panel).getByRole("button", { name: "Reactivate" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Granit Thaqi" })).not.toBeInTheDocument());
    await waitFor(() => expect(within(panel).getByText("Active")).toBeInTheDocument());
    expect(within(panel).getByRole("button", { name: "Deactivate" })).toBeInTheDocument();
  });
});

describe("Who sees which action", () => {
  it("gives someone with user.read only nothing to change", async () => {
    const panel = await openPerson(PEOPLE_READER, "Dren Krasniqi");
    for (const name of ["Change roles", "Change skills", "Deactivate"]) {
      expect(within(panel).queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });

  it("has no Change roles or Change skills without role.assign", async () => {
    staffWithout("role.assign");
    const panel = await openPerson(STAFF, "Dren Krasniqi");
    expect(within(panel).queryByRole("button", { name: "Change roles" })).not.toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "Change skills" })).not.toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Deactivate" })).toBeInTheDocument();
  });

  it("has no Deactivate on an owner for someone who isn't one", async () => {
    // Petra may deactivate people, but only an owner may deactivate an owner.
    const owner = await openPerson(PEOPLE_ADMIN, "Dana");
    expect(within(owner).queryByRole("button", { name: "Deactivate" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Era Morina" }));
    const other = await screen.findByRole("dialog", { name: "Era Morina" });
    expect(within(other).getByRole("button", { name: "Deactivate" })).toBeInTheDocument();
  });

  it("has no Deactivate without user.deactivate", async () => {
    staffWithout("user.deactivate");
    const panel = await openPerson(STAFF, "Dren Krasniqi");
    expect(within(panel).queryByRole("button", { name: "Deactivate" })).not.toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Change roles" })).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Change skills" })).toBeInTheDocument();
  });

  it("turns every Save off while offline", async () => {
    const panel = await openPerson(STAFF, "Dren Krasniqi");
    // Read the skills while online, so the editor has them once offline.
    let editor = await openEditor(panel, "Change skills", "Change Dren Krasniqi's skills");
    await within(editor).findByRole("checkbox", { name: "Plating" });
    await userEvent.click(within(editor).getByRole("button", { name: "Back to Dren Krasniqi" }));
    editor = await openEditor(panel, "Change roles", "Change Dren Krasniqi's roles");
    await userEvent.click(await within(editor).findByRole("checkbox", { name: "Sales desk" }));
    expect(within(editor).getByRole("button", { name: "Save roles" })).toBeEnabled();

    const offline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      act(() => {
        window.dispatchEvent(new Event("offline"));
      });
      expect(within(editor).getByRole("button", { name: "Save roles" })).toBeDisabled();
      expect(within(editor).getByText("You're offline.")).toBeInTheDocument();

      // Back with a tick changed asks first.
      await userEvent.click(within(editor).getByRole("button", { name: "Back to Dren Krasniqi" }));
      await discardChanges();
      editor = await openEditor(panel, "Change skills", "Change Dren Krasniqi's skills");
      await userEvent.click(await within(editor).findByRole("checkbox", { name: "Plating" }));
      expect(within(editor).getByRole("button", { name: "Save skills" })).toBeDisabled();

      await userEvent.click(within(editor).getByRole("button", { name: "Back to Dren Krasniqi" }));
      await discardChanges();
      await userEvent.click(within(await screen.findByRole("dialog", { name: "Dren Krasniqi" })).getByRole("button", { name: "Deactivate" }));
      const asking = await screen.findByRole("alertdialog", { name: "Deactivate Dren Krasniqi?" });
      expect(within(asking).getByRole("button", { name: "Deactivate" })).toBeDisabled();
      expect(puts).toHaveLength(0);
    } finally {
      offline.mockRestore();
      // TanStack Query listens for this too: later tests start online.
      act(() => {
        window.dispatchEvent(new Event("online"));
      });
    }
  });
});

