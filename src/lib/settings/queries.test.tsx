import { act, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isApiProblem } from "@/lib/api/problem";

import { FAKE_API_URL, DREN_ID, ERA_ID, LEAD_ROLE_ID, MEMBER_ROLE_ID, OWNER_ROLE_ID, PEOPLE_ADMIN, SALES_ROLE_ID, STAFF } from "../../../test/fake-erp-api/seed";
import { server } from "../../../test/msw";
import { renderHookAs } from "../../../test/render";

import {
  useCancelInvitation,
  useDeactivate,
  useInvitations,
  useInvite,
  useIsOwner,
  usePermissions,
  useReactivate,
  useRoles,
  useSetRoles,
  useSkills,
  useUserSkills,
  useUsers,
  usersQuery,
  type UsersView,
} from "./queries";

let requests: Request[] = [];
beforeEach(() => {
  requests = [];
  server.events.on("request:start", ({ request }) => requests.push(request));
});
afterEach(() => server.events.removeAllListeners());

const urlOf = (request: Request) => new URL(request.url);
const reads = (path: string) => requests.filter((request) => request.method === "GET" && urlOf(request).pathname === path).map(urlOf);

const ACTIVE: UsersView = { q: "", status: "active" };

describe("usersQuery", () => {
  it("leaves out an empty search and the status of All", () => {
    expect(usersQuery({ q: "  ", status: "all" })).toEqual({});
    expect(usersQuery({ q: " dren ", status: "deactivated" })).toEqual({ q: "dren", status: "deactivated" });
  });
});

describe("people reads", () => {
  it("asks for active people, 50 a page, by default", async () => {
    const { result } = renderHookAs(STAFF, () => useUsers(ACTIVE));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(Object.fromEntries(reads("/users")[0]!.searchParams)).toEqual({ status: "active", limit: "50" });
    expect(result.current.items.map((user) => user.name)).not.toContain("Granit Thaqi");
  });

  it("sends no status for All and lists the deactivated too", async () => {
    const { result } = renderHookAs(STAFF, () => useUsers({ q: "", status: "all" }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(reads("/users")[0]!.searchParams.has("status")).toBe(false);
    expect(result.current.items.map((user) => user.name)).toContain("Granit Thaqi");
  });

  it("starts again from the first page, with no cursor, when the view changes after Show more", async () => {
    // Two pages whatever is asked, so Show more has something to load.
    server.use(
      http.get(`${FAKE_API_URL}/users`, ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("cursor");
        return HttpResponse.json(cursor ? { data: [], next_cursor: null } : { data: [], next_cursor: "5" });
      }),
    );
    let view = ACTIVE;
    const { result, rerender } = renderHookAs(STAFF, () => useUsers(view));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    await act(() => result.current.fetchNextPage());
    expect(reads("/users").at(-1)!.searchParams.get("cursor")).toBe("5");

    view = { q: "mira", status: "active" };
    rerender();
    await waitFor(() => expect(result.current.isPlaceholderData).toBe(false));
    const last = reads("/users").at(-1)!;
    expect(last.searchParams.get("q")).toBe("mira");
    expect(last.searchParams.has("cursor")).toBe(false);
  });

  it("lists invitations, waiting and expired, newest first", async () => {
    const { result } = renderHookAs(STAFF, () => useInvitations());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(Object.fromEntries(reads("/users/invitations")[0]!.searchParams)).toEqual({ limit: "50" });
    expect(result.current.items.map((invitation) => invitation.status)).toContain("expired");
    expect(result.current.items[0]!.email).toBe("mira.dobra@demo.example.test");
  });

  it("reads roles, permissions and a person's skills", async () => {
    const { result } = renderHookAs(STAFF, () => ({ roles: useRoles(true), permissions: usePermissions(true), skills: useUserSkills(DREN_ID) }));
    await waitFor(() => expect(result.current.roles.isSuccess && result.current.permissions.isSuccess && result.current.skills.isSuccess).toBe(true));
    expect(result.current.roles.data!.map((role) => role.id)).toContain(OWNER_ROLE_ID);
    expect(result.current.permissions.data).toHaveLength(40);
    expect(result.current.skills.data!.map((held) => held.skill.name)).toEqual(expect.arrayContaining(["Casting", "Final QC", "Polishing"]));
  });

  it("does not ask for roles or permissions until enabled", async () => {
    const { result } = renderHookAs(STAFF, () => ({ roles: useRoles(false), permissions: usePermissions(false) }));
    await waitFor(() => expect(result.current.roles.fetchStatus).toBe("idle"));
    expect(reads("/roles")).toHaveLength(0);
    expect(reads("/permissions")).toHaveLength(0);
  });

  it("asks for archived skills only when told to", async () => {
    let archived = false;
    const { result, rerender } = renderHookAs(STAFF, () => useSkills(archived));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(reads("/skills")[0]!.searchParams.has("include_archived")).toBe(false);
    expect(result.current.data!.map((skill) => skill.name)).not.toContain("Engraving");

    archived = true;
    rerender();
    await waitFor(() => expect(result.current.data?.map((skill) => skill.name)).toContain("Engraving"));
    expect(reads("/skills").at(-1)!.searchParams.get("include_archived")).toBe("true");
  });
});

describe("useIsOwner", () => {
  it("is true for the owner and false for someone who isn't", async () => {
    const owner = renderHookAs(STAFF, () => useIsOwner());
    await waitFor(() => expect(owner.result.current).toBe(true));

    const other = renderHookAs(PEOPLE_ADMIN, () => ({ owner: useIsOwner(), roles: useRoles(true) }));
    await waitFor(() => expect(other.result.current.roles.isSuccess).toBe(true));
    expect(other.result.current.owner).toBe(false);
  });
});

describe("people writes", () => {
  it("reads Dren as deactivated after deactivating, and active again after reactivating", async () => {
    const { result } = renderHookAs(STAFF, () => ({ users: useUsers({ q: "dren", status: "all" }), off: useDeactivate(), on: useReactivate() }));
    await waitFor(() => expect(result.current.users.items[0]?.status).toBe("active"));

    await act(() => result.current.off.mutateAsync({ id: DREN_ID }));
    await waitFor(() => expect(result.current.users.items[0]?.status).toBe("deactivated"));

    await act(() => result.current.on.mutateAsync({ id: DREN_ID }));
    await waitFor(() => expect(result.current.users.items[0]?.status).toBe("active"));
  });

  it("hands the refusal's code and extension members to the caller", async () => {
    const { result } = renderHookAs(PEOPLE_ADMIN, () => useSetRoles());
    await act(async () => {
      await result.current.mutateAsync({ id: ERA_ID, role_ids: [MEMBER_ROLE_ID, OWNER_ROLE_ID] }).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    const error = result.current.error;
    expect(isApiProblem(error)).toBe(true);
    if (!isApiProblem(error)) return;
    expect(error.status).toBe(403);
    expect(error.code).toBe("owner_only");
  });

  it("changes a person's roles and the list shows them", async () => {
    const { result } = renderHookAs(STAFF, () => ({ users: useUsers({ q: "era", status: "active" }), set: useSetRoles() }));
    await waitFor(() => expect(result.current.users.items[0]?.roles.map((role) => role.id)).toEqual([MEMBER_ROLE_ID]));
    await act(() => result.current.set.mutateAsync({ id: ERA_ID, role_ids: [MEMBER_ROLE_ID, SALES_ROLE_ID] }));
    await waitFor(() => expect(result.current.users.items[0]?.roles.map((role) => role.id).sort()).toEqual([MEMBER_ROLE_ID, SALES_ROLE_ID].sort()));
  });

  it("sends an Idempotency-Key when inviting, and the invitation is listed first", async () => {
    const { result } = renderHookAs(STAFF, () => ({ list: useInvitations(), invite: useInvite() }));
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));
    await act(() => result.current.invite.mutateAsync({ email: "new.person@demo.example.test", role_id: LEAD_ROLE_ID }));

    const post = requests.find((request) => request.method === "POST" && urlOf(request).pathname === "/users/invitations")!;
    expect(post.headers.get("idempotency-key")).toBeTruthy();
    await waitFor(() => expect(result.current.list.items[0]?.email).toBe("new.person@demo.example.test"));
  });

  it("removes a cancelled invitation from the list", async () => {
    const { result } = renderHookAs(STAFF, () => ({ list: useInvitations(), cancel: useCancelInvitation() }));
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));
    const first = result.current.list.items[0]!;
    await act(() => result.current.cancel.mutateAsync({ id: first.id }));
    await waitFor(() => expect(result.current.list.items.map((invitation) => invitation.id)).not.toContain(first.id));
  });
});
