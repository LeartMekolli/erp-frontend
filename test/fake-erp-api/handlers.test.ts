import { describe, expect, it } from "vitest";

import {
  ACCOUNTANT_ROLE_ID,
  ARTA_ID,
  CASTING_SKILL_ID,
  CLERK,
  DREN_ID,
  ERA_ID,
  FAKE_API_URL,
  FAKE_PASSWORD,
  FINANCE_ROLE_ID,
  FLOOR_WORKER,
  LEAD_ROLE_ID,
  LIRA_ID,
  LUNA_ID,
  MEMBER_ROLE_ID,
  MIRA_ID,
  ORDER_TAKER,
  OWNER_ROLE_ID,
  PARTNER,
  PEOPLE_ADMIN,
  PEOPLE_READER,
  PRICING_EDITOR,
  ROLE_READER,
  SALES_LEAD,
  SALES_ROLE_ID,
  STAFF,
  WORKFLOW_EDITOR,
  WORKFLOW_READER,
  WORKSPACE,
} from "./seed";
import { fakeState } from "./state";

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${FAKE_API_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

describe("fake erp-api handlers", () => {
  it("signs in and answers /me with the access token", async () => {
    const login = await post("/auth/login", { workspace: WORKSPACE, email: STAFF.email, password: FAKE_PASSWORD });
    expect(login.status).toBe(200);
    const { access_token } = (await login.json()) as { access_token: string };
    const me = await fetch(`${FAKE_API_URL}/me`, { headers: { authorization: `Bearer ${access_token}` } });
    expect(await me.json()).toMatchObject({ user: { email: STAFF.email } });
  });

  it("answers a failed login as problem+json", async () => {
    const res = await post("/auth/login", { workspace: WORKSPACE, email: STAFF.email, password: "wrong" });
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toContain("application/problem+json");
    expect(await res.json()).toEqual({ type: "about:blank", title: "Unauthorized", status: 401, detail: "Invalid credentials" });
  });

  it("refuses a comment with visibility", async () => {
    const login = await post("/auth/login", { workspace: WORKSPACE, email: STAFF.email, password: FAKE_PASSWORD });
    const { access_token } = (await login.json()) as { access_token: string };
    const orderId = fakeState().orders.all().find((order) => order.number === 1049)!.id;
    const res = await post(`/orders/${orderId}/comments`, { body: "Ready on Friday", visibility: "staff" }, { authorization: `Bearer ${access_token}` });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ type: "urn:problem:validation", errors: [{ path: "visibility", message: 'Unrecognized key: "visibility"' }] });
    const answer = fakeState().comments.list(orderId, new URLSearchParams());
    expect(answer.ok && answer.body.data).toEqual([]);
  });

  it("saves nothing when a comment would reach other readers than staff were told", async () => {
    const login = await post("/auth/login", { workspace: WORKSPACE, email: STAFF.email, password: FAKE_PASSWORD });
    const { access_token } = (await login.json()) as { access_token: string };
    const order = fakeState().orders.all().find((candidate) => candidate.number === 1048)!;
    const line = order.lines[0]!;
    const before = fakeState().comments.list(order.id, new URLSearchParams());
    const res = await post(`/orders/${order.id}/comments`, { body: "Keep the price low", line_id: line.id, readers: "staff" }, { authorization: `Bearer ${access_token}` });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "readers_changed", partner: { id: line.partner!.id, name: "Northcast Foundry" } });
    expect(fakeState().comments.list(order.id, new URLSearchParams())).toEqual(before);

    const right = await post(`/orders/${order.id}/comments`, { body: "Matte, please", line_id: line.id, readers: line.partner!.id }, { authorization: `Bearer ${access_token}` });
    expect(right.status).toBe(201);
  });

  it("lists who has moved to anyone with workflow.read, Floor included", async () => {
    const actors = async (email: string) => {
      const login = await post("/auth/login", { workspace: WORKSPACE, email, password: FAKE_PASSWORD });
      const { access_token } = (await login.json()) as { access_token: string };
      return fetch(`${FAKE_API_URL}/workflow/moves/actors`, { headers: { authorization: `Bearer ${access_token}` } });
    };
    const floor = await actors(FLOOR_WORKER.email);
    expect(floor.status).toBe(200);
    expect(await floor.json()).toMatchObject({ data: [{ name: "Ana Ruiz", kind: "staff", partners: [] }] });
    expect((await actors(SALES_LEAD.email)).status).toBe(403);
  });

  it("asks each customer route for its own permission", async () => {
    const call = async (email: string, method: string, path: string, body?: unknown) => {
      const login = await post("/auth/login", { workspace: WORKSPACE, email, password: FAKE_PASSWORD });
      const { access_token } = (await login.json()) as { access_token: string };
      return fetch(`${FAKE_API_URL}${path}`, {
        method,
        headers: { authorization: `Bearer ${access_token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    };
    // SALES_LEAD reads customers and payments but changes nothing; ORDER_TAKER can't read payments.
    expect((await call(SALES_LEAD.email, "PATCH", `/customers/${LUNA_ID}`, { name: "Luna" })).status).toBe(403);
    expect((await call(SALES_LEAD.email, "PUT", `/customers/${LUNA_ID}/addresses`, { vat_number: null })).status).toBe(403);
    expect((await call(SALES_LEAD.email, "PUT", `/customers/${MIRA_ID}/payment-terms`, { terms: "pay_first" })).status).toBe(403);
    expect((await call(ORDER_TAKER.email, "GET", `/payments/customers/${MIRA_ID}`)).status).toBe(403);
    expect((await call(SALES_LEAD.email, "GET", "/customers/groups")).status).toBe(200);
    expect((await call(SALES_LEAD.email, "GET", "/customers/bands")).status).toBe(200);
    expect((await call(SALES_LEAD.email, "GET", "/customers?status=active&q=mira")).status).toBe(200);
    expect((await call(FLOOR_WORKER.email, "GET", "/customers")).status).toBe(403);

    const renamed = await call(STAFF.email, "PATCH", `/customers/${LUNA_ID}`, { name: "Luna Atelier" });
    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toMatchObject({ name: "Luna Atelier" });
    expect((await call(STAFF.email, "PUT", `/customers/${MIRA_ID}/payment-terms`, { terms: "pay_later", credit_limit: "5,000.00" })).status).toBe(400);
  });

  it("puts a short password on the password field", async () => {
    const res = await post("/auth/password-reset/confirm", { token: "x", password: "short" });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ type: "urn:problem:validation", errors: [{ path: "password" }] });
  });
});

/** Signs in as `email` and gives a way to call the fake with that person's token. */
async function signedIn(email: string) {
  const login = await post("/auth/login", { workspace: WORKSPACE, email, password: FAKE_PASSWORD });
  const { access_token } = (await login.json()) as { access_token: string };
  return (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(`${FAKE_API_URL}${path}`, {
      method,
      headers: { authorization: `Bearer ${access_token}`, ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
}

describe("fake erp-api people routes", () => {
  const anInvitation = "1b111111-0000-4000-8000-000000000002";
  const routes: [method: string, path: string, body?: unknown][] = [
    ["GET", "/users"],
    ["GET", "/users/invitations"],
    ["GET", `/users/${ERA_ID}/skills`],
    ["GET", "/skills"],
    ["GET", "/roles"],
    ["GET", "/permissions"],
    ["POST", "/users/invitations", { email: "new@demo.example.test", role_id: MEMBER_ROLE_ID }],
    ["DELETE", `/users/invitations/${anInvitation}`],
    ["POST", `/users/${ERA_ID}/deactivate`],
    ["POST", `/users/${ERA_ID}/reactivate`],
    ["PUT", `/users/${ERA_ID}/roles`, { role_ids: [MEMBER_ROLE_ID] }],
    ["PUT", `/users/${ERA_ID}/skills`, { skills: [] }],
    ["POST", "/skills", { name: "Welding" }],
    ["PATCH", `/skills/${CASTING_SKILL_ID}`, { archived: true }],
  ];

  it("asks every route for a permission", async () => {
    const call = await signedIn(CLERK.email);
    for (const [method, path, body] of routes) expect([method, path, (await call(method, path, body)).status]).toEqual([method, path, 403]);
  });

  it("lets someone with only user.read see people, invitations and skills, and nothing else", async () => {
    const call = await signedIn(PEOPLE_READER.email);
    const answers = await Promise.all(routes.map(async ([method, path, body]) => [method, path, (await call(method, path, body)).status] as const));
    const allowed = new Set(["GET /users", "GET /users/invitations", `GET /users/${ERA_ID}/skills`, "GET /skills"]);
    for (const [method, path, status] of answers) expect([method, path, status]).toEqual([method, path, allowed.has(`${method} ${path}`) ? 200 : 403]);
  });

  it("answers /me with the roles and whether the person is an owner", async () => {
    const owner = await (await (await signedIn(STAFF.email))("GET", "/me")).json();
    expect(owner).toMatchObject({ roles: [{ id: OWNER_ROLE_ID, name: "owner", is_system: true }], is_owner: true });
    expect(owner.permissions).toHaveLength(40);
    const admin = await (await (await signedIn(PEOPLE_ADMIN.email))("GET", "/me")).json();
    expect(admin).toMatchObject({ roles: [{ id: LEAD_ROLE_ID, name: "Production lead", is_system: false }], is_owner: false });
    expect(admin.permissions).not.toContain("payment.read");
    const partner = await (await (await signedIn(PARTNER.email))("GET", "/me")).json();
    expect(partner).toMatchObject({ roles: [], is_owner: false });
  });

  it("lists the permissions with what erp-api's catalogue says each one requires", async () => {
    const { data } = (await (await (await signedIn(STAFF.email))("GET", "/permissions")).json()) as { data: { key: string; requires: string[] }[] };
    const requires = (key: string) => data.find((permission) => permission.key === key)?.requires;
    expect(requires("pricing.read")).toEqual(["catalog.read"]);
    expect(requires("pricing.write")).toEqual(["pricing.read", "workflow.read"]);
    expect(requires("workflow.write")).toEqual(["workflow.read", "catalog.read"]);
    expect(WORKFLOW_EDITOR.permissions).toContain("catalog.read");
    expect(PRICING_EDITOR.permissions).toEqual(["pricing.read", "pricing.write", "workflow.read", "catalog.read"]);
  });

  it("refuses a key a list doesn't know as a validation problem", async () => {
    const res = await (await signedIn(STAFF.email))("GET", "/users?colour=red");
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ type: "urn:problem:validation", errors: [{ path: "colour" }] });
  });

  it("lists people, roles, permissions and skills for an owner", async () => {
    const call = await signedIn(STAFF.email);
    const users = (await (await call("GET", "/users?status=active&q=morina")).json()) as { data: { id: string }[]; next_cursor: string | null };
    expect(users.data.map((user) => user.id)).toEqual([ERA_ID]);
    expect(users.next_cursor).toBeNull();
    const { data: roles } = (await (await call("GET", "/roles")).json()) as { data: { name: string }[] };
    expect(roles.map((role) => role.name)).toContain("Finance");
    const { data: permissions } = (await (await call("GET", "/permissions")).json()) as { data: unknown[] };
    expect(permissions).toHaveLength(40);
    const { data: skills } = (await (await call("GET", "/skills?include_archived=true")).json()) as { data: { name: string }[] };
    expect(skills.map((skill) => skill.name)).toContain("Engraving");
    expect(((await (await call("GET", "/skills")).json()) as { data: { name: string }[] }).data.map((skill) => skill.name)).not.toContain("Engraving");
  });

  it("invites with a key, answers 201, and cancels twice with 204", async () => {
    const call = await signedIn(PEOPLE_ADMIN.email);
    const res = await call("POST", "/users/invitations", { email: "new.person@demo.example.test", role_id: SALES_ROLE_ID }, { "idempotency-key": "k1" });
    expect(res.status).toBe(201);
    const sent = (await res.json()) as { id: string; invited_by: { name: string }; email_status: string };
    expect(sent).toMatchObject({ invited_by: { name: "Petra" }, email_status: "sent" });
    expect((await call("DELETE", `/users/invitations/${sent.id}`)).status).toBe(204);
    expect((await call("DELETE", `/users/invitations/${sent.id}`)).status).toBe(204);
  });

  it("refuses with erp-api's codes and the permissions it names", async () => {
    const call = await signedIn(PEOPLE_ADMIN.email);
    const own = await call("PUT", `/users/${PEOPLE_ADMIN.id}/skills`, { skills: [] });
    // PEOPLE_ADMIN isn't one of the listed people, so the person is missing; own_skills comes first.
    expect(own.status).toBe(403);
    expect(await own.json()).toMatchObject({ code: "own_skills" });

    const held = await call("POST", `/users/${LIRA_ID}/deactivate`);
    expect(held.status).toBe(403);
    expect(held.headers.get("content-type")).toContain("application/problem+json");
    expect(await held.json()).toMatchObject({ status: 403, code: "person_holds_more", permissions: ["payment.read"] });

    const owner = await call("PUT", `/users/${ERA_ID}/roles`, { role_ids: [OWNER_ROLE_ID] });
    expect(owner.status).toBe(403);
    expect(await owner.json()).toMatchObject({ code: "owner_only" });

    const exceeds = await call("POST", "/users/invitations", { email: "someone@demo.example.test", role_id: MEMBER_ROLE_ID });
    expect(exceeds.status).toBe(403);
    expect(await exceeds.json()).toMatchObject({ code: "exceeds_own_permissions", permissions: expect.arrayContaining(["payment.read"]) as string[] });

    const taken = await call("POST", "/users/invitations", { email: "era@demo.example.test", role_id: SALES_ROLE_ID });
    expect(taken.status).toBe(409);
    expect(await taken.json()).toMatchObject({ code: "email_is_staff", user: { id: ERA_ID, name: "Era Morina", status: "active" } });
  });

  it("answers the owner's changes, and 409 for the last owner", async () => {
    const call = await signedIn(STAFF.email);
    expect((await call("POST", `/users/${ERA_ID}/deactivate`)).status).toBe(204);
    expect((await call("POST", `/users/${ERA_ID}/reactivate`)).status).toBe(204);
    const roles = await call("PUT", `/users/${ERA_ID}/roles`, { role_ids: [MEMBER_ROLE_ID, ACCOUNTANT_ROLE_ID] });
    expect(roles.status).toBe(200);
    expect(await roles.json()).toEqual({ role_ids: [MEMBER_ROLE_ID, ACCOUNTANT_ROLE_ID].sort() });
    const last = await call("PUT", `/users/${STAFF.id}/roles`, { role_ids: [MEMBER_ROLE_ID] });
    expect(last.status).toBe(409);
    expect(await last.json()).toMatchObject({ code: "last_owner" });
    const own = await call("PUT", `/users/${STAFF.id}/skills`, { skills: [] });
    expect(own.status).toBe(403);
    expect(await own.json()).toMatchObject({ code: "own_skills" });
  });

  it("asks the role writes for role.write", async () => {
    const call = await signedIn(ROLE_READER.email);
    const writes: [string, string, unknown?][] = [
      ["POST", "/roles", { name: "Packers", permissions: [] }],
      ["PUT", `/roles/${FINANCE_ROLE_ID}/permissions`, { permissions: [] }],
      ["PATCH", `/roles/${FINANCE_ROLE_ID}`, { name: "Money" }],
      ["DELETE", `/roles/${FINANCE_ROLE_ID}`],
    ];
    for (const [method, path, body] of writes) expect([method, path, (await call(method, path, body)).status]).toEqual([method, path, 403]);
  });

  it("makes, changes, renames and deletes a role with erp-api's answers", async () => {
    const call = await signedIn(STAFF.email);
    const made = await call("POST", "/roles", { name: "Packers", permissions: ["order.read", "file.read"] }, { "idempotency-key": "r1" });
    expect(made.status).toBe(201);
    const role = (await made.json()) as { id: string };
    expect(role).toMatchObject({ name: "Packers", is_system: false, permissions: ["file.read", "order.read"], members_count: 0, invitations_count: 0 });

    const dup = await call("POST", "/roles", { name: " Packers ", permissions: [] });
    expect(dup.status).toBe(409);
    expect(await dup.json()).toMatchObject({ code: "name_taken" });
    const otherCase = await call("POST", "/roles", { name: "packers", permissions: [] });
    expect(otherCase.status).toBe(409);
    expect(await otherCase.json()).toMatchObject({ code: "name_taken" });

    const long = await call("POST", "/roles", { name: "x".repeat(51), permissions: [] });
    expect(long.status).toBe(400);
    expect(await long.json()).toMatchObject({ type: "urn:problem:validation", errors: [{ path: "name" }] });

    const set = await call("PUT", `/roles/${role.id}/permissions`, { permissions: ["order.write"] });
    expect(set.status).toBe(200);
    expect(await set.json()).toMatchObject({ id: role.id, permissions: ["order.write"] });

    const renamed = await call("PATCH", `/roles/${role.id}`, { name: "Dispatch" });
    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toMatchObject({ id: role.id, name: "Dispatch" });

    expect((await call("DELETE", `/roles/${role.id}`)).status).toBe(204);
    expect((await call("DELETE", `/roles/${role.id}`)).status).toBe(404);
  });

  it("asks the skill writes for settings.write", async () => {
    const call = await signedIn(PEOPLE_READER.email);
    const writes: [string, string, unknown][] = [
      ["POST", "/skills", { name: "Welding" }],
      ["PATCH", `/skills/${CASTING_SKILL_ID}`, { archived: true }],
    ];
    for (const [method, path, body] of writes) expect([method, path, (await call(method, path, body)).status]).toEqual([method, path, 403]);
  });

  it("makes, renames, archives and restores a skill with erp-api's answers", async () => {
    const call = await signedIn(STAFF.email);
    const made = await call("POST", "/skills", { name: "  Welding  " }, { "idempotency-key": "s1" });
    expect(made.status).toBe(201);
    const skill = (await made.json()) as { id: string };
    expect(skill).toMatchObject({ name: "Welding", archived: false, holders_count: 0, required_by: [] });
    const replay = await call("POST", "/skills", { name: "  Welding  " }, { "idempotency-key": "s1" });
    expect(replay.status).toBe(201);
    expect(await replay.json()).toEqual(skill);

    const clash = await call("POST", "/skills", { name: "final qc" });
    expect(clash.status).toBe(409);
    expect(await clash.json()).toMatchObject({ code: "name_taken", detail: "A skill named final qc already exists" });
    expect(await (await call("POST", "/skills", { name: "x".repeat(101) })).json()).toMatchObject({ type: "urn:problem:validation", errors: [{ path: "name" }] });

    const renamed = await call("PATCH", `/skills/${skill.id}`, { name: "Soldering" });
    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toMatchObject({ id: skill.id, name: "Soldering" });
    const archived = await call("PATCH", `/skills/${skill.id}`, { archived: true });
    expect(await archived.json()).toMatchObject({ archived: true });
    const list = async (path: string) => ((await (await call("GET", path)).json()) as { data: { name: string }[] }).data.map((item) => item.name);
    expect(await list("/skills")).not.toContain("Soldering");
    expect(await list("/skills?include_archived=true")).toContain("Soldering");
    expect(await (await call("PATCH", `/skills/${skill.id}`, { archived: false })).json()).toMatchObject({ archived: false });
    expect(await list("/skills")).toContain("Soldering");

    expect((await call("PATCH", `/skills/${skill.id}`, {})).status).toBe(400);
    const renameClash = await call("PATCH", `/skills/${skill.id}`, { name: "casting" });
    expect(renameClash.status).toBe(409);
    expect(await renameClash.json()).toMatchObject({ code: "name_taken" });
    expect((await call("PATCH", "/skills/5a5a5a5a-0000-4000-8000-000000000999", { archived: true })).status).toBe(404);
  });

  it("refuses role writes with erp-api's codes and the people it names", async () => {
    const owner = await signedIn(STAFF.email);
    const system = await owner("PUT", `/roles/${MEMBER_ROLE_ID}/permissions`, { permissions: [] });
    expect(system.status).toBe(409);
    expect(await system.json()).toMatchObject({ code: "system_role" });

    const only = await owner("DELETE", `/roles/${LEAD_ROLE_ID}`);
    expect(only.status).toBe(409);
    expect(await only.json()).toMatchObject({ code: "only_role", people: [{ id: DREN_ID, name: "Dren Krasniqi", status: "active" }] });

    const admin = await signedIn(PEOPLE_ADMIN.email);
    const exceeds = await admin("POST", "/roles", { name: "Refunder", permissions: ["payment.refund"] });
    expect(exceeds.status).toBe(403);
    expect(await exceeds.json()).toMatchObject({ code: "exceeds_own_permissions", permissions: ["payment.refund"] });
  });

  it("refuses a last day in the past with its code, and a bad one under its field", async () => {
    const call = await signedIn(STAFF.email);
    const past = await call("PUT", `/users/${ARTA_ID}/skills`, { skills: [{ skill_id: CASTING_SKILL_ID, expires_on: "2020-01-01" }] });
    expect(past.status).toBe(400);
    expect(await past.json()).toMatchObject({ status: 400, code: "expires_in_past" });
    const bad = await call("PUT", `/users/${ARTA_ID}/skills`, { skills: [{ skill_id: CASTING_SKILL_ID, expires_on: "soon" }] });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ type: "urn:problem:validation", errors: [{ path: "skills.0.expires_on" }] });
  });
});

describe("fake erp-api workflow routes", () => {
  const standardId = "b2b2b2b2-0000-4000-8000-000000000001";

  it("asks the reads for workflow.read and the writes for workflow.write", async () => {
    const clerk = await signedIn(CLERK.email);
    expect((await clerk("GET", "/workflow/workflows")).status).toBe(403);
    expect((await clerk("GET", `/workflow/workflows/${standardId}`)).status).toBe(403);
    expect((await clerk("GET", "/workflow/step-types")).status).toBe(403);
    const reads = ["/workflow/step-types?include_inactive=true", "/workflow/skills", "/workflow/defects", `/workflow/workflows/${standardId}/steps/finish/sop`];
    for (const path of reads) expect([path, (await clerk("GET", path)).status]).toEqual([path, 403]);

    const reader = await signedIn(WORKFLOW_READER.email);
    expect((await reader("GET", "/workflow/workflows")).status).toBe(200);
    expect((await reader("GET", `/workflow/workflows/${standardId}`)).status).toBe(200);
    expect((await reader("GET", "/workflow/step-types")).status).toBe(200);
    for (const path of reads) expect([path, (await reader("GET", path)).status]).toEqual([path, 200]);
    const someId = "b1b1b1b1-0000-4000-8000-000000000001";
    const writes: [string, string, unknown][] = [
      ["POST", "/workflow/workflows", { name: "Engraved rings" }],
      ["PATCH", `/workflow/workflows/${standardId}`, { name: "Printing" }],
      ["POST", "/workflow/step-types", { name: "Engraving" }],
      ["PATCH", `/workflow/step-types/${someId}`, { active: false }],
      ["POST", "/workflow/defects", { name: "Bubbles" }],
      ["PATCH", `/workflow/defects/${someId}`, { active: false }],
      ["POST", `/workflow/workflows/${standardId}/sop-uploads`, { name: "a.pdf", content_type: "application/pdf", size: 1 }],
      ["POST", `/workflow/workflows/${standardId}/sop-uploads/${someId}/versions/${someId}/complete`, undefined],
      ["PUT", `/workflow/workflows/${standardId}/steps`, { steps: [], based_on_version: 1 }],
    ];
    for (const [method, path, body] of writes) expect([method, path, (await reader(method, path, body)).status]).toEqual([method, path, 403]);
  });

  it("lists the step types and makes one, or names the one to use", async () => {
    const call = await signedIn(WORKFLOW_EDITOR.email);
    const listed = (await (await call("GET", "/workflow/step-types")).json()) as { data: { name: string; priced: boolean }[] };
    expect(listed.data.map((type) => type.name)).toEqual(["Final QC", "Finish", "Packing", "Polishing", "Print"]);

    const made = await call("POST", "/workflow/step-types", { name: "Engraving" }, { "idempotency-key": "k1" });
    expect(made.status).toBe(201);
    expect(await made.json()).toMatchObject({ key: "engraving", name: "Engraving", priced: false });

    const taken = await call("POST", "/workflow/step-types", { name: "polishing" });
    expect(taken.status).toBe(409);
    expect(taken.headers.get("content-type")).toContain("application/problem+json");
    expect(await taken.json()).toMatchObject({ status: 409, code: "name_taken", step_type: { name: "Polishing", priced: true } });
    expect((await call("POST", "/workflow/step-types", { name: "" })).status).toBe(400);
  });

  it("leaves turned-off step types out unless include_inactive is true, and refuses turning off one in use", async () => {
    const call = await signedIn(WORKFLOW_EDITOR.email);
    type Listed = { data: { id: string; key: string; active: boolean; used_by: { workflows: unknown[] } }[] };
    const list = async (query: string) => (await (await call("GET", `/workflow/step-types${query}`)).json()) as Listed;
    const all = await list("?include_inactive=true");
    const polishing = all.data.find((type) => type.key === "polishing")!;
    const finish = all.data.find((type) => type.key === "finish")!;
    expect(finish.used_by.workflows).toHaveLength(1);

    const off = await call("PATCH", `/workflow/step-types/${polishing.id}`, { active: false }, { "idempotency-key": "k1" });
    expect(off.status).toBe(200);
    expect(await off.json()).toMatchObject({ key: "polishing", active: false });
    for (const query of ["", "?include_inactive=false"]) expect((await list(query)).data.map((type) => type.key)).not.toContain("polishing");
    expect((await list("?include_inactive=true")).data.map((type) => type.key)).toContain("polishing");
    expect((await call("GET", "/workflow/step-types?include_inactive=yes")).status).toBe(400);

    const used = await call("PATCH", `/workflow/step-types/${finish.id}`, { active: false });
    expect(used.status).toBe(409);
    expect(await used.json()).toMatchObject({ code: "in_use", used_by: { workflows: [{ step: { key: "finish" } }] } });
    expect((await call("PATCH", `/workflow/step-types/${finish.id}`, {})).status).toBe(400);
  });

  it("lists the skills and the defects, and makes, renames and turns off a defect", async () => {
    const call = await signedIn(WORKFLOW_EDITOR.email);
    const skills = (await (await call("GET", "/workflow/skills")).json()) as { data: { name: string; archived: boolean }[] };
    expect(skills.data.filter((skill) => skill.archived).map((skill) => skill.name)).toEqual(["Engraving"]);

    const made = await call("POST", "/workflow/defects", { name: "Bubbles" }, { "idempotency-key": "d1" });
    expect(made.status).toBe(201);
    const bubbles = (await made.json()) as { id: string };
    expect(bubbles).toMatchObject({ key: "bubbles", name: "Bubbles", active: true });
    const taken = await call("POST", "/workflow/defects", { name: "porosity" });
    expect(taken.status).toBe(409);
    expect(await taken.json()).toMatchObject({ code: "name_taken", defect: { name: "Porosity" } });
    expect((await call("POST", "/workflow/defects", { name: "" })).status).toBe(400);

    const renamed = await call("PATCH", `/workflow/defects/${bubbles.id}`, { name: "Air bubbles", active: false });
    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toEqual({ id: bubbles.id, key: "bubbles", name: "Air bubbles", active: false, description: null, outcome: "rework", rework_to_step_type: null });
    const listed = (await (await call("GET", "/workflow/defects")).json()) as { data: { key: string; active: boolean; used_by: { workflows: unknown[] } }[] };
    expect(listed.data.map((defect) => defect.key)).toEqual(["bubbles", "crack", "old_crack", "porosity", "scratch"]);
    expect(listed.data.find((defect) => defect.key === "old_crack")).toMatchObject({ active: false, used_by: { workflows: [] } });
    expect((await call("PATCH", "/workflow/defects/b3b3b3b3-0000-4000-8000-000000000099", { active: true })).status).toBe(404);
  });

  it("uploads a step's instructions, puts them on a step, and signs a link for them", async () => {
    // The save below hands priced steps to the workspace, which needs pricing.write too (PR #49): the owner has both.
    const call = await signedIn(STAFF.email);
    const started = await call("POST", `/workflow/workflows/${standardId}/sop-uploads`, { name: "Print.pdf", content_type: "application/pdf", size: 12 }, { "idempotency-key": "s1" });
    expect(started.status).toBe(201);
    const { file, version, upload } = (await started.json()) as { file: { id: string }; version: { id: string }; upload: { url: string; headers: Record<string, string> } };
    expect(upload.url).toContain(`/__storage/uploads/${file.id}/${version.id}`);
    const complete = `/workflow/workflows/${standardId}/sop-uploads/${file.id}/versions/${version.id}/complete`;
    expect((await call("POST", complete)).status).toBe(409);

    const stored = await fetch(upload.url, { method: "PUT", headers: { "content-type": "application/pdf" }, body: new Uint8Array(12) });
    expect(stored.status).toBe(200);
    const done = await call("POST", complete);
    expect(done.status).toBe(200);
    expect(await done.json()).toMatchObject({ id: version.id, status: "uploaded" });

    const current = (await (await call("GET", `/workflow/workflows/${standardId}`)).json()) as { current_version: { steps: { key: string; step_type: { id: string } }[] } };
    const steps = current.current_version.steps.map((step) => ({ key: step.key, name: step.key, step_type_id: step.step_type.id, done_by: "workspace", ...(step.key === "print" ? { sop_file_version_id: version.id } : {}) }));
    const saved = await call("PUT", `/workflow/workflows/${standardId}/steps`, { steps, based_on_version: 1 }, { "idempotency-key": "s2" });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ steps: [{ key: "print", sop: { file_id: file.id, file_version_id: version.id, name: "Print.pdf" } }, {}, {}, {}] });

    const link = await call("GET", `/workflow/workflows/${standardId}/steps/print/sop`);
    expect(link.status).toBe(200);
    expect(await link.json()).toMatchObject({ url: expect.stringContaining(version.id) as string });
    expect((await call("GET", `/workflow/workflows/${standardId}/steps/packing/sop`)).status).toBe(404);
  });

  it("answers the same save sent twice with the same version", async () => {
    // The save hands priced steps to the workspace, which needs pricing.write too (PR #49): the owner has both.
    const call = await signedIn(STAFF.email);
    const current = (await (await call("GET", `/workflow/workflows/${standardId}`)).json()) as { current_version: { steps: { key: string; step_type: { id: string } }[] } };
    const steps = current.current_version.steps.map((step) => ({ key: step.key, name: step.key, step_type_id: step.step_type.id, done_by: "workspace" }));
    const send = () => call("PUT", `/workflow/workflows/${standardId}/steps`, { steps, based_on_version: 1 }, { "idempotency-key": "same" });
    const first = await send();
    const second = await send();
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(await second.json()).toEqual(await first.json());
    expect(await (await call("GET", `/workflow/workflows/${standardId}`)).json()).toMatchObject({ current_version: { number: 2 } });
  });

  it("makes, renames and saves a workflow, and refuses a save from an old version", async () => {
    // A first version with a priced step (Print) needs pricing.write too (PR #49): the owner has both.
    const call = await signedIn(STAFF.email);
    const created = await call("POST", "/workflow/workflows", { name: "Engraved rings" }, { "idempotency-key": "k1" });
    expect(created.status).toBe(201);
    const workflow = (await created.json()) as { id: string; key: string; version: number | null };
    expect(workflow).toMatchObject({ key: "engraved_rings", version: null });

    expect(await (await call("GET", `/workflow/workflows/${workflow.id}`)).json()).toMatchObject({ current_version: null, steps_count: 0 });
    const renamed = await call("PATCH", `/workflow/workflows/${workflow.id}`, { name: "Rings" });
    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toMatchObject({ key: "engraved_rings", name: "Rings" });

    const types = (await (await call("GET", "/workflow/step-types")).json()) as { data: { id: string; key: string }[] };
    const print = types.data.find((type) => type.key === "print")!;
    const body = { steps: [{ key: "print", name: "Print", step_type_id: print.id, done_by: "workspace" }], based_on_version: null };
    const saved = await call("PUT", `/workflow/workflows/${workflow.id}/steps`, body, { "idempotency-key": "k2" });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ workflow_id: workflow.id, number: 1, payout_step: null, steps: [{ key: "print", step_type: { priced: true } }] });

    const stale = await call("PUT", `/workflow/workflows/${workflow.id}/steps`, body, { "idempotency-key": "k3" });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ status: 409, code: "version_changed", current_version: 1 });
  });

  it("answers a refused save with the path of the step it names", async () => {
    const call = await signedIn(WORKFLOW_EDITOR.email);
    const standard = (await (await call("GET", `/workflow/workflows/${standardId}`)).json()) as { current_version: { steps: { key: string; step_type: { id: string } }[] } };
    const [print, finish] = standard.current_version.steps;
    const send = (steps: unknown[]) => call("PUT", `/workflow/workflows/${standardId}/steps`, { steps, based_on_version: 1 });

    const after = await send([
      { key: "print", name: "Print", step_type_id: print!.step_type.id, done_by: "workspace" },
      { key: "finish", name: "Finish", step_type_id: finish!.step_type.id, rework_targets: ["packing"] },
      { key: "packing", name: "Packing", step_type_id: print!.step_type.id, done_by: "workspace" },
    ]);
    expect(after.status).toBe(400);
    expect(await after.json()).toMatchObject({ type: "urn:problem:validation", errors: [{ path: "steps.1.rework_targets.0" }] });

    const unknown = await send([{ key: "print", name: "Print", step_type_id: "b1b1b1b1-0000-4000-8000-000000000099" }]);
    expect(unknown.status).toBe(404);

    const skill = await send([{ key: "finish", name: "Finish", step_type_id: finish!.step_type.id, done_by: "partner", required_skill_id: CASTING_SKILL_ID }]);
    expect(skill.status).toBe(400);
    expect(await skill.json()).toMatchObject({ status: 400, errors: [{ path: "steps.0.required_skill_id" }] });
  });

  it("keeps serving a workflow's version from production", async () => {
    const call = await signedIn(WORKFLOW_EDITOR.email);
    const version = await call("GET", `/workflow/workflows/${standardId}/versions/1`);
    expect(version.status).toBe(200);
    expect(await version.json()).toMatchObject({ workflow_id: standardId, number: 1 });
  });
});
