import { HttpResponse, http as rawHttp, type HttpHandler } from "msw";
import { createOpenApiHttp } from "openapi-msw";

import type { PartnerRole, paths, Permission } from "../../src/lib/api/schema-types";
import type { Answer } from "./orders";
import { PARTNER_NAMES, type FakeUser } from "./seed";
import { search } from "./search";
import { fakeState } from "./state";

const TITLES: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  429: "Too Many Requests",
  503: "Service Unavailable",
};

/**
 * erp-api's error body for a Nest exception (`api-error.ts`, `toApiError`): a `code` brings its
 * extension members, and `errors` names what it refuses with or without one.
 */
function problem(
  status: number,
  detail: string,
  code?: string,
  extensions?: Record<string, unknown>,
  errors?: { path: string; message: string }[],
) {
  return HttpResponse.json(
    {
      ...(code ? extensions : {}),
      type: "about:blank",
      title: TITLES[status] ?? "Error",
      status,
      detail,
      ...(code ? { code } : {}),
      ...(errors ? { errors } : {}),
    },
    { status, headers: { "content-type": "application/problem+json" } },
  );
}

/** erp-api's error body for a failed Zod check (`api-error.ts:95-104`). */
function validation(errors: { path: string; message: string }[]) {
  return HttpResponse.json(
    { type: "urn:problem:validation", title: "Validation failed", status: 400, errors },
    { status: 400, headers: { "content-type": "application/problem+json" } },
  );
}

/** The password rule from erp-api `src/modules/identity/passwords.ts:20`. */
function passwordErrors(password: unknown): { path: string; message: string }[] {
  if (typeof password !== "string" || password.length < 12)
    return [{ path: "password", message: "Too small: expected string to have >=12 characters" }];
  if (password.length > 128)
    return [{ path: "password", message: "Too big: expected string to have <=128 characters" }];
  return [];
}

function bearer(request: Request): string {
  return request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
}

/** The photo types a partner may upload (erp-api `files.controller.ts:31`). */
const PHOTO_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp"];

/**
 * Who may call a file route: staff on `/files`, a person acting for that
 * workshop on its partner routes; anyone else is told the file isn't there.
 */
function fileCaller(request: Request, partnerId?: string): 200 | 401 | 404 {
  const user = fakeState().authenticate(bearer(request));
  if (!user) return 401;
  const allowed =
    partnerId === undefined ? user.kind === "staff" : user.kind === "partner" && user.organisations.includes(partnerId);
  return allowed ? 200 : 404;
}

/**
 * Who may call a partner route: someone acting for that workshop. A 401 with
 * no user and a 404 for anyone else (`route-markers.ts:41-48`); an answer
 * (`write`) from a suspended workshop is a 403, while reads still work. A
 * role below `role` is a 403. Returns the problem to send, or null when the
 * call may go on.
 */
function partnerCaller(request: Request, partnerId: string, write = false, role: PartnerRole = "member"): Response | null {
  const caller = partnerPerson(request, partnerId, write, role);
  return caller instanceof Response ? caller : null;
}

/** erp-api's order of partner roles (`src/modules/partners/partner-roles.ts:2-7`). */
const PARTNER_ROLES: readonly PartnerRole[] = ["member", "admin", "owner"];

/** As `partnerCaller`, but gives the person when the call may go on. */
function partnerPerson(request: Request, partnerId: string, write = false, role: PartnerRole = "member"): FakeUser | Response {
  const user = fakeState().authenticate(bearer(request));
  if (!user) return problem(401, "Unauthorized");
  if (user.kind !== "partner" || !user.organisations.includes(partnerId)) return problem(404, "Partner not found");
  if (PARTNER_ROLES.indexOf(user.partnerRole ?? "owner") < PARTNER_ROLES.indexOf(role)) return problem(403, "Your role can't do this");
  if (write && fakeState().isPartnerSuspended(partnerId)) return problem(403, "The partner is suspended");
  return user;
}

function refused(status: 401 | 404) {
  return status === 401 ? problem(401, "Unauthorized") : problem(404, "File not found");
}

/** Staff holding `permission`, or the problem erp-api answers anyone else with. */
function staffWith(request: Request, permission: Permission): FakeUser | Response {
  const user = fakeState().authenticate(bearer(request));
  if (!user) return problem(401, "Unauthorized");
  if (user.kind !== "staff" || !user.permissions.includes(permission)) return problem(403, "Forbidden");
  return user;
}

/**
 * Staff holding `permission` and also the report, payment and partner reads that the briefing's routes
 * ask for in their handlers (`dashboard.controller.ts:78-110`); a 403 otherwise.
 */
function briefingCaller(request: Request, permission: Permission): FakeUser | Response {
  const caller = staffWith(request, permission);
  if (caller instanceof Response) return caller;
  const all = (["report.read", "payment.read", "partner.read"] as const).every((one) => caller.permissions.includes(one));
  return all ? caller : problem(403, "Forbidden");
}

/** A store's refusal as erp-api would send it. */
function refusal(answer: Exclude<Answer<unknown>, { ok: true }>): Response {
  if (answer.status === 400)
    return answer.detail === undefined
      ? validation(answer.errors)
      : problem(400, answer.detail, answer.code, answer.extensions, answer.errors.length > 0 ? answer.errors : undefined);
  return problem(answer.status, answer.detail, answer.code, answer.extensions, answer.errors);
}

/** The bucket's CORS rules: browsers may PUT with `content-type` (erp-api `README.md`, "File storage"). */
const STORAGE_CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "PUT",
  "access-control-allow-headers": "content-type",
};

/**
 * Handlers for every erp-api route the foundation calls. Success bodies are
 * typed from erp-api's OpenAPI document, so a change there stops this compiling.
 * `baseUrl` is erp-api's address as the code under test calls it; the
 * standalone server passes "" so paths resolve against its own origin.
 */
export function createHandlers(baseUrl: string): HttpHandler[] {
  const http = createOpenApiHttp<paths>({ baseUrl });

  return [
    http.post("/auth/login", async ({ request, response }) => {
      const body = await request.json();
      const result = fakeState().login(body.workspace, body.email, body.password);
      if ("status" in result)
        return response.untyped(
          result.status === 429
            ? problem(429, "Too many attempts, try again later")
            : problem(401, "Invalid credentials"),
        );
      return response(200).json(result);
    }),

    http.post("/auth/refresh", async ({ request, response }) => {
      const body = await request.json();
      const result = fakeState().refresh(body.refresh_token);
      if ("status" in result) return response.untyped(problem(401, "Invalid refresh token"));
      return response(200).json(result);
    }),

    http.post("/auth/logout", async ({ request, response }) => {
      const body = await request.json();
      const result = fakeState().logout(bearer(request), body.refresh_token);
      if (result.status === 401) return response.untyped(problem(401, "Unauthorized"));
      return response(204).empty();
    }),

    http.post("/auth/invitations/accept", async ({ request, response }) => {
      const body = await request.json();
      const errors = passwordErrors(body.password);
      if (errors.length) return response.untyped(validation(errors));
      const result = fakeState().acceptStaffInvitation(body.token, body.name, body.password);
      if (result.status === 400) return response.untyped(problem(400, "Invitation is invalid or expired"));
      if (result.status === 409) return response.untyped(problem(409, "A user with this email already exists"));
      return response(204).empty();
    }),

    http.post("/auth/invitations/preview", async ({ request, response }) => {
      const body = await request.json();
      const result = fakeState().previewInvitation(body.token);
      if (!("kind" in result)) return response.untyped(problem(404, "Invitation not found"));
      return response(200).json(result);
    }),

    http.post("/auth/partner-invitations/accept", async ({ request, response }) => {
      const body = await request.json();
      if (body.password !== undefined) {
        const errors = passwordErrors(body.password);
        if (errors.length) return response.untyped(validation(errors));
      }
      const result = fakeState().acceptPartnerInvitation(body.token, body.name, body.password);
      if (result.status === 400) return response.untyped(problem(400, "Invitation is invalid or expired"));
      if (result.status === 409) return response.untyped(problem(409, "This person already acts for the partner"));
      return response(204).empty();
    }),

    http.post("/auth/password-reset", ({ response }) => {
      fakeState().requestPasswordReset();
      return response(202).empty();
    }),

    http.post("/auth/password-reset/confirm", async ({ request, response }) => {
      const body = await request.json();
      const errors = passwordErrors(body.password);
      if (errors.length) return response.untyped(validation(errors));
      const result = fakeState().confirmPasswordReset(body.token, body.password);
      if (result.status === 400) return response.untyped(problem(400, "Reset link is invalid or expired"));
      return response(204).empty();
    }),

    http.get("/me", ({ request, response }) => {
      const user = fakeState().authenticate(bearer(request));
      if (!user) return response.untyped(problem(401, "Unauthorized"));
      return response(200).json(fakeState().me(user));
    }),

    http.get("/partner-portal/me", ({ request, response }) => {
      const user = fakeState().authenticate(bearer(request));
      if (!user) return response.untyped(problem(401, "Unauthorized"));
      const result = fakeState().partnerMe(user);
      if ("status" in result) return response.untyped(problem(403, "Forbidden"));
      return response(200).json(result);
    }),

    // The partner's jobs (`partner-jobs.controller.ts:64-78`, `jobs.controller.ts:165-205`).
    http.get("/partner-portal/partners/{partnerId}/jobs", ({ request, params, response }) => {
      const refusedCall = partnerCaller(request, params.partnerId);
      if (refusedCall) return response.untyped(refusedCall);
      const answer = fakeState().partnerJobs.list(params.partnerId, new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    // Before `/jobs/{groupId}`, which would take `counts` for a job's id.
    http.get("/partner-portal/partners/{partnerId}/jobs/counts", ({ request, params, response }) => {
      const refusedCall = partnerCaller(request, params.partnerId);
      if (refusedCall) return response.untyped(refusedCall);
      return response(200).json(fakeState().partnerJobs.counts(params.partnerId));
    }),

    // The partner dashboard's reads (`partner-jobs.controller.ts:58`, `ratings.controller.ts:92`, `setup.controller.ts`):
    // anyone acting for the workshop; the summary leaves the money out below admin.
    http.get("/partner-portal/partners/{partnerId}/summary", ({ request, params, response }) => {
      const person = partnerPerson(request, params.partnerId);
      if (person instanceof Response) return response.untyped(person);
      const answer = fakeState().partnerDashboard.summary(params.partnerId, new URL(request.url).searchParams, person.partnerRole ?? "owner");
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/partner-portal/partners/{partnerId}/score", ({ request, params, response }) => {
      const refusedCall = partnerCaller(request, params.partnerId);
      if (refusedCall) return response.untyped(refusedCall);
      return response(200).json(fakeState().partnerDashboard.score(params.partnerId));
    }),

    http.get("/partner-portal/partners/{partnerId}/setup", ({ request, params, response }) => {
      const refusedCall = partnerCaller(request, params.partnerId);
      if (refusedCall) return response.untyped(refusedCall);
      return response(200).json(fakeState().partnerDashboard.setup(params.partnerId));
    }),

    http.get("/partner-portal/partners/{partnerId}/capacity-history", ({ request, params, response }) => {
      const refusedCall = partnerCaller(request, params.partnerId);
      if (refusedCall) return response.untyped(refusedCall);
      const answer = fakeState().partnerDashboard.capacity(params.partnerId, new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(problem(400, answer.detail));
    }),

    http.get("/partner-portal/partners/{partnerId}/jobs/{groupId}", ({ request, params, response }) => {
      const refusedCall = partnerCaller(request, params.partnerId);
      if (refusedCall) return response.untyped(refusedCall);
      const answer = fakeState().partnerJobs.detail(params.partnerId, params.groupId);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    // Submitting the setup for approval: owners only (`setup.controller.ts:223-233`).
    http.post("/partner-portal/partners/{partnerId}/submit", ({ request, params, response }) => {
      const refusedCall = partnerCaller(request, params.partnerId, true, "owner");
      if (refusedCall) return response.untyped(refusedCall);
      const answer = fakeState().submitSetup(params.partnerId);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/partner-portal/partners/{partnerId}/jobs/{groupId}/accept", ({ request, params, response }) => {
      const refusedCall = partnerCaller(request, params.partnerId, true);
      if (refusedCall) return response.untyped(refusedCall);
      const answer = fakeState().partnerJobs.answer(params.partnerId, params.groupId, "accept", request.headers.get("idempotency-key"));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/partner-portal/partners/{partnerId}/jobs/{groupId}/decline", ({ request, params, response }) => {
      const refusedCall = partnerCaller(request, params.partnerId, true);
      if (refusedCall) return response.untyped(refusedCall);
      const answer = fakeState().partnerJobs.answer(params.partnerId, params.groupId, "decline", request.headers.get("idempotency-key"));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    // The partner's pay (`partner-jobs.controller.ts:41`, `payouts.controller.ts:59`, `payout-accounts.controller.ts:27-48`):
    // admins and owners read it; only the owner gets the payout account link, never while suspended.
    http.get("/partner-portal/partners/{partnerId}/owed", ({ request, params, response }) => {
      const refusedCall = partnerCaller(request, params.partnerId, false, "admin");
      if (refusedCall) return response.untyped(refusedCall);
      const answer = fakeState().earnings.owed(params.partnerId, new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/partner-portal/partners/{partnerId}/payouts", ({ request, params, response }) => {
      const refusedCall = partnerCaller(request, params.partnerId, false, "admin");
      if (refusedCall) return response.untyped(refusedCall);
      const answer = fakeState().earnings.payouts(params.partnerId, new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/partner-portal/partners/{partnerId}/payout-account", ({ request, params, response }) => {
      const refusedCall = partnerCaller(request, params.partnerId, false, "admin");
      if (refusedCall) return response.untyped(refusedCall);
      return response(200).json(fakeState().earnings.account(params.partnerId));
    }),

    http.post("/partner-portal/partners/{partnerId}/payout-account/link", ({ request, params, response }) => {
      const refusedCall = partnerCaller(request, params.partnerId, true, "owner");
      if (refusedCall) return response.untyped(refusedCall);
      const answer = fakeState().earnings.link(params.partnerId, new URL(request.url).origin);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    // A job the partner holds (`partner-jobs.controller.ts`, `job-moves.controller.ts`, `job-comments.controller.ts`):
    // anything of an offer, or of anyone else's job, is a 404.
    http.get("/partner-portal/partners/{partnerId}/jobs/{groupId}/work-orders/{workOrderId}", ({ request, params, response }) => {
      const refusedCall = partnerCaller(request, params.partnerId);
      if (refusedCall) return response.untyped(refusedCall);
      const answer = fakeState().partnerJobs.piece(params.partnerId, params.groupId, params.workOrderId);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/partner-portal/partners/{partnerId}/jobs/{groupId}/moves", ({ request, params, response }) => {
      const refusedCall = partnerCaller(request, params.partnerId);
      if (refusedCall) return response.untyped(refusedCall);
      const answer = fakeState().partnerJobs.moves(params.partnerId, params.groupId, new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/partner-portal/partners/{partnerId}/jobs/{groupId}/moves/{moveId}/photos/{fileVersionId}/url", ({ request, params, response }) => {
      const refusedCall = partnerCaller(request, params.partnerId);
      if (refusedCall) return response.untyped(refusedCall);
      const answer = fakeState().partnerJobs.photoUrl(params.partnerId, params.groupId, params.moveId, params.fileVersionId);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/partner-portal/partners/{partnerId}/jobs/{groupId}/design", ({ request, params, response }) => {
      const refusedCall = partnerCaller(request, params.partnerId);
      if (refusedCall) return response.untyped(refusedCall);
      const answer = fakeState().partnerJobs.design(params.partnerId, params.groupId);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/partner-portal/partners/{partnerId}/jobs/{groupId}/steps/{stepKey}/sop", ({ request, params, response }) => {
      const refusedCall = partnerCaller(request, params.partnerId);
      if (refusedCall) return response.untyped(refusedCall);
      const answer = fakeState().partnerJobs.sop(params.partnerId, params.groupId, params.stepKey);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    // A suspended partner can still move the pieces of jobs it holds, so it can finish them (`partner-jobs.controller.ts:146`).
    http.post("/partner-portal/partners/{partnerId}/moves", async ({ request, params, response }) => {
      const person = partnerPerson(request, params.partnerId);
      if (person instanceof Response) return response.untyped(person);
      const body = await request.json();
      const answer = fakeState().partnerJobs.move(params.partnerId, body, request.headers.get("idempotency-key"), { id: person.id, name: person.name });
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/partner-portal/partners/{partnerId}/jobs/{groupId}/comments", ({ request, params, response }) => {
      const refusedCall = partnerCaller(request, params.partnerId);
      if (refusedCall) return response.untyped(refusedCall);
      if (!fakeState().partnerJobs.holds(params.partnerId, params.groupId)) return response.untyped(problem(404, "Job not found"));
      const answer = fakeState().comments.partnerList(params.groupId, params.partnerId, new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/partner-portal/partners/{partnerId}/jobs/{groupId}/comments", async ({ request, params, response }) => {
      const person = partnerPerson(request, params.partnerId, true);
      if (person instanceof Response) return response.untyped(person);
      if (!fakeState().partnerJobs.holds(params.partnerId, params.groupId)) return response.untyped(problem(404, "Job not found"));
      const partner = { id: params.partnerId, name: PARTNER_NAMES[params.partnerId] ?? "Workshop" };
      const answer = fakeState().comments.partnerPost(
        params.groupId,
        partner,
        { id: person.id, name: person.name },
        (await request.json()) as Record<string, unknown>,
        request.headers.get("idempotency-key"),
      );
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/partner-portal/partners/{partnerId}/jobs/{groupId}/comments/{commentId}/attachments/{fileVersionId}/url", ({ request, params, response }) => {
      const refusedCall = partnerCaller(request, params.partnerId);
      if (refusedCall) return response.untyped(refusedCall);
      if (!fakeState().partnerJobs.holds(params.partnerId, params.groupId)) return response.untyped(problem(404, "Job not found"));
      const answer = fakeState().comments.partnerAttachmentUrl(params.groupId, params.partnerId, params.commentId, params.fileVersionId);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/files", async ({ request, response }) => {
      const caller = fileCaller(request);
      if (caller !== 200) return response.untyped(refused(caller));
      const body = await request.json();
      if (body.kind === "design" && body.declared_unit === undefined)
        return response.untyped(validation([{ path: "declared_unit", message: "Required for a design file" }]));
      return response(201).json(fakeState().startFile(body, { origin: new URL(request.url).origin }));
    }),

    http.get("/files/{id}", ({ request, params, response }) => {
      const caller = fileCaller(request);
      if (caller !== 200) return response.untyped(refused(caller));
      const result = fakeState().getFile(params.id);
      if (!("id" in result)) return response.untyped(problem(404, "File not found"));
      return response(200).json(result);
    }),

    http.get("/files/{id}/versions/{versionId}/url", ({ request, params, response }) => {
      const caller = staffWith(request, "file.read");
      if (caller instanceof Response) return response.untyped(caller);
      return response(200).json({
        url: `https://storage.example.test/${params.versionId}`,
        expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
      });
    }),

    http.post("/files/{id}/versions/{versionId}/complete", ({ request, params, response }) => {
      const caller = fileCaller(request);
      if (caller !== 200) return response.untyped(refused(caller));
      const result = fakeState().completeFile(params.id, params.versionId);
      if (!("id" in result))
        return response.untyped(
          result.status === 409 ? problem(409, "Upload not found") : problem(404, "File version not found"),
        );
      return response(200).json(result);
    }),

    http.post("/partner-portal/partners/{partnerId}/files", async ({ request, params, response }) => {
      const caller = fileCaller(request, params.partnerId);
      if (caller !== 200) return response.untyped(refused(caller));
      const body = await request.json();
      if (!PHOTO_CONTENT_TYPES.includes(body.content_type))
        return response.untyped(
          validation([{ path: "content_type", message: `must be one of ${PHOTO_CONTENT_TYPES.join(", ")}` }]),
        );
      const started = fakeState().startFile(
        { ...body, kind: "image" },
        { origin: new URL(request.url).origin, partnerId: params.partnerId },
      );
      return response(201).json(started);
    }),

    http.get("/partner-portal/partners/{partnerId}/files/{id}", ({ request, params, response }) => {
      const caller = fileCaller(request, params.partnerId);
      if (caller !== 200) return response.untyped(refused(caller));
      const result = fakeState().getFile(params.id, params.partnerId);
      if (!("id" in result)) return response.untyped(problem(404, "File not found"));
      return response(200).json(result);
    }),

    http.post(
      "/partner-portal/partners/{partnerId}/files/{id}/versions/{versionId}/complete",
      ({ request, params, response }) => {
        const caller = fileCaller(request, params.partnerId);
        if (caller !== 200) return response.untyped(refused(caller));
        const result = fakeState().completeFile(params.id, params.versionId, params.partnerId);
        if (!("id" in result))
          return response.untyped(
            result.status === 409 ? problem(409, "Upload not found") : problem(404, "File version not found"),
          );
        return response(200).json(result);
      },
    ),

    // Staff and partners (`partners.controller.ts:60`, `jobs.controller.ts:148`, `payouts.controller.ts:31`,
    // `payout-accounts.controller.ts:62`): each route has its own permission, and a partner that isn't there is a 404.
    http.get("/partners", ({ request, response }) => {
      const caller = staffWith(request, "partner.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().partners.list(new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/partners/{id}/owed", ({ request, params, response }) => {
      const caller = staffWith(request, "partner.read");
      if (caller instanceof Response) return response.untyped(caller);
      const known = fakeState().partners.get(params.id);
      if (!known.ok) return response.untyped(refusal(known));
      const answer = fakeState().earnings.staffOwed(params.id, new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/partners/{id}/payouts", ({ request, params, response }) => {
      const caller = staffWith(request, "payment.read");
      if (caller instanceof Response) return response.untyped(caller);
      const known = fakeState().partners.get(params.id);
      if (!known.ok) return response.untyped(refusal(known));
      const answer = fakeState().earnings.staffPayouts(params.id, new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/partners/{id}/payouts", ({ request, params, response }) => {
      const caller = staffWith(request, "payment.payout");
      if (caller instanceof Response) return response.untyped(caller);
      const known = fakeState().partners.get(params.id);
      if (!known.ok) return response.untyped(refusal(known));
      const answer = fakeState().earnings.pay(params.id, request.headers.get("idempotency-key"));
      return answer.ok ? response(202).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/partners/{id}/payout-account/link", ({ request, params, response }) => {
      const caller = staffWith(request, "partner.write");
      if (caller instanceof Response) return response.untyped(caller);
      const known = fakeState().partners.get(params.id);
      if (!known.ok) return response.untyped(refusal(known));
      const answer = fakeState().earnings.link(params.id, new URL(request.url).origin);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/orders", ({ request, response }) => {
      const caller = staffWith(request, "order.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().orders.list(new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/orders/counts", ({ request, response }) => {
      const caller = staffWith(request, "order.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().orders.counts(new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/orders/{id}", ({ request, params, response }) => {
      const caller = staffWith(request, "order.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().orders.get(params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/orders/{id}/cancel", async ({ request, params, response }) => {
      const caller = staffWith(request, "order.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().orders.cancel(params.id, await request.json(), request.headers.get("idempotency-key"), caller.permissions.includes("payment.refund"));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/orders/ship", async ({ request, response }) => {
      const caller = staffWith(request, "order.ship");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().orders.shipMany(await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/orders/{id}/ship", async ({ request, params, response }) => {
      const caller = staffWith(request, "order.ship");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().orders.ship(params.id, await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/orders/{id}/deliver", ({ request, params, response }) => {
      const caller = staffWith(request, "order.ship");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().orders.deliver(params.id, request.headers.get("idempotency-key"));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/orders/{id}/paid-by-hand", async ({ request, params, response }) => {
      const caller = staffWith(request, "payment.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().orders.paidByHand(params.id, await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/workflow/groups/{id}", ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().production.group(params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/workflow/groups/{id}/moves", ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().production.moves(params.id, new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/workflow/work-orders", ({ request, response }) => {
      const caller = staffWith(request, "workflow.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().production.pieces(new URL(request.url).searchParams, caller);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    // Before `/workflow/work-orders/{id}`, which would otherwise take "counts" and "groups" for an id.
    http.get("/workflow/work-orders/counts", ({ request, response }) => {
      const caller = staffWith(request, "workflow.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().production.counts(new URL(request.url).searchParams, caller);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/workflow/work-orders/groups", ({ request, response }) => {
      const caller = staffWith(request, "workflow.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().production.stepGroups(new URL(request.url).searchParams, caller);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/workflow/moves", ({ request, response }) => {
      const caller = staffWith(request, "workflow.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().production.moveList(new URL(request.url).searchParams, caller);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/workflow/moves/actors", ({ request, response }) => {
      const caller = staffWith(request, "workflow.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().production.actors(new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/workflow/transitions", ({ request, response }) => {
      const caller = staffWith(request, "workflow.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().production.transitions(new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/workflow/defects", ({ request, response }) => {
      const caller = staffWith(request, "workflow.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().workflows.defects();
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/workflow/defects", async ({ request, response }) => {
      const caller = staffWith(request, "workflow.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().workflows.createDefect(await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/workflow/defects/{id}", ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().workflows.defect(params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.put("/workflow/defects/{id}", async ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().workflows.replaceDefect(params.id, await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.patch("/workflow/defects/{id}", async ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().workflows.updateDefect(params.id, await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/workflow/skills", ({ request, response }) => {
      const caller = staffWith(request, "workflow.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().workflows.skills();
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    // Workflows (`workflows.controller.ts`): reads need `workflow.read`, every write `workflow.write`.
    http.get("/workflow/workflows", ({ request, response }) => {
      const caller = staffWith(request, "workflow.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().workflows.list();
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/workflow/workflows", async ({ request, response }) => {
      const caller = staffWith(request, "workflow.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().workflows.create(await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/workflow/step-types", ({ request, response }) => {
      const caller = staffWith(request, "workflow.read");
      if (caller instanceof Response) return response.untyped(caller);
      const flag = new URL(request.url).searchParams.get("include_inactive");
      if (flag !== null && flag !== "true" && flag !== "false") {
        return response.untyped(validation([{ path: "include_inactive", message: 'Invalid option: expected one of "true"|"false"' }]));
      }
      const answer = fakeState().workflows.stepTypes(flag === "true");
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/workflow/step-types/{id}", ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().workflows.stepType(params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.put("/workflow/step-types/{id}", async ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().workflows.replaceStepType(params.id, await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/workflow/step-types/{id}/sop-uploads", async ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().workflows.startStepTypeSop(
        params.id,
        await request.json(),
        new URL(request.url).origin,
        request.headers.get("idempotency-key"),
      );
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/workflow/step-types/{id}/sop-uploads/{fileId}/versions/{versionId}/complete", ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().workflows.completeStepTypeSop(params.id, params.fileId, params.versionId);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/workflow/step-types/{id}/sop", ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().workflows.stepTypeSop(params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.patch("/workflow/step-types/{id}", async ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().workflows.updateStepType(params.id, await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/workflow/step-types", async ({ request, response }) => {
      const caller = staffWith(request, "workflow.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().workflows.createStepType(await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/workflow/workflows/{id}", ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().workflows.get(params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.patch("/workflow/workflows/{id}", async ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().workflows.rename(params.id, await request.json());
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.put("/workflow/workflows/{id}/steps", async ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().workflows.setSteps(params.id, await request.json(), request.headers.get("idempotency-key"), caller.permissions.includes("pricing.write"));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.put("/workflow/categories/{id}/workflow", async ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.write");
      if (caller instanceof Response) return response.untyped(caller);
      const body: unknown = await request.json();
      const workflowId = typeof body === "object" && body !== null && "workflow_id" in body ? body.workflow_id : undefined;
      const answer = fakeState().catalogItems.setCategoryWorkflow(params.id, workflowId, caller.permissions);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/workflow/products/{id}/workflow", ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.productWorkflow(params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.put("/workflow/products/{id}/workflow", async ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.write");
      if (caller instanceof Response) return response.untyped(caller);
      const body: unknown = await request.json();
      const workflowId = typeof body === "object" && body !== null && "workflow_id" in body ? body.workflow_id : undefined;
      const answer = fakeState().catalogItems.setProductWorkflow(params.id, workflowId, caller.permissions);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.delete("/workflow/products/{id}/workflow", ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.clearProductWorkflow(params.id, caller.permissions);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.post("/workflow/workflows/{id}/sop-uploads", async ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().workflows.startSop(
        params.id,
        await request.json(),
        new URL(request.url).origin,
        request.headers.get("idempotency-key"),
      );
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/workflow/workflows/{id}/sop-uploads/{fileId}/versions/{versionId}/complete", ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().workflows.completeSop(params.id, params.fileId, params.versionId);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/workflow/workflows/{id}/steps/{key}/sop", ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().workflows.sopLink(params.id, params.key);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/workflow/work-orders/{id}", ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().production.piece(params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/workflow/workflows/{id}/versions/{number}", ({ request, params, response }) => {
      const caller = staffWith(request, "workflow.read");
      if (caller instanceof Response) return response.untyped(caller);
      // Production's pieces stay on its own copy of version 1; a version saved from the workflows screens is read from there.
      const own = fakeState().production.version(params.id, Number(params.number));
      const answer = own.ok ? own : fakeState().workflows.version(params.id, Number(params.number));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/workflow/moves", async ({ request, response }) => {
      const caller = staffWith(request, "workflow.move");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().production.move(await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/partners/eligible", ({ request, response }) => {
      const caller = staffWith(request, "partner.assign");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().jobs.eligible(new URL(request.url).searchParams.get("group_id") ?? "");
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/partners/jobs/{groupId}/offer", async ({ request, params, response }) => {
      const caller = staffWith(request, "partner.assign");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().jobs.offer(params.groupId, await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/partners/jobs/{groupId}/withdraw", ({ request, params, response }) => {
      const caller = staffWith(request, "partner.assign");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().jobs.withdraw(params.groupId, request.headers.get("idempotency-key"));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/partners/jobs/{groupId}/reassign", async ({ request, params, response }) => {
      const caller = staffWith(request, "partner.assign");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().jobs.reassign(params.groupId, await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    // After `/partners/eligible`: handlers match in order, and `{id}` would take "eligible".
    http.get("/partners/{id}", ({ request, params, response }) => {
      const caller = staffWith(request, "partner.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().partners.get(params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/orders/{id}/comments", ({ request, params, response }) => {
      const caller = staffWith(request, "order.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().comments.list(params.id, new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/orders/{id}/comments", async ({ request, params, response }) => {
      const caller = staffWith(request, "order.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().comments.post(params.id, await request.json(), caller, request.headers.get("idempotency-key"));
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/orders/{id}/comments/{commentId}/attachments/{fileVersionId}/url", ({ request, params, response }) => {
      const caller = staffWith(request, "order.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().comments.attachmentUrl(params.id, params.commentId, params.fileVersionId);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/claims", ({ request, response }) => {
      const caller = staffWith(request, "order.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().comments.claims(new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    // Customers (`customers.controller.ts`, `payment-terms.controller.ts:28`, `credit.controller.ts:47`)
    // and what the New order page reads (`products.controller.ts`, `options.controller.ts:39`,
    // `quotes.controller.ts`): each route has its own permission.
    http.get("/customers", ({ request, response }) => {
      const caller = staffWith(request, "customer.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalog.list(new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/customers", async ({ request, response }) => {
      const caller = staffWith(request, "customer.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalog.create(await request.json(), request.headers.get("idempotency-key"), caller.id);
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    // Before `/customers/{id}`, which would take "groups" and "bands" for an id.
    http.get("/customers/groups", ({ request, response }) => {
      const caller = staffWith(request, "customer.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalog.groups();
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/customers/bands", ({ request, response }) => {
      const caller = staffWith(request, "customer.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalog.bands();
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/customers/{id}", ({ request, params, response }) => {
      const caller = staffWith(request, "customer.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalog.customer(params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.patch("/customers/{id}", async ({ request, params, response }) => {
      const caller = staffWith(request, "customer.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalog.update(params.id, await request.json());
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/customers/{id}/addresses", ({ request, params, response }) => {
      const caller = staffWith(request, "customer.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalog.addresses(params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.put("/customers/{id}/addresses", async ({ request, params, response }) => {
      const caller = staffWith(request, "customer.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalog.setAddresses(params.id, await request.json());
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/customers/{id}/invitations", async ({ request, params, response }) => {
      const caller = staffWith(request, "customer.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalog.invite(params.id, await request.json(), request.headers.get("idempotency-key"), caller.id);
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.put("/customers/{id}/payment-terms", async ({ request, params, response }) => {
      const caller = staffWith(request, "payment.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalog.setTerms(params.id, await request.json());
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/payments/customers/{id}", ({ request, params, response }) => {
      const caller = staffWith(request, "payment.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalog.money(params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/catalog/products", ({ request, response }) => {
      const caller = staffWith(request, "catalog.read");
      if (caller instanceof Response) return response.untyped(caller);
      const query = new URL(request.url).searchParams;
      const answer = fakeState().catalog.products(query.get("customer_id"), query);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/catalog/products", async ({ request, response }) => {
      const caller = staffWith(request, "catalog.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.createProduct(await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/catalog/products/{id}", ({ request, params, response }) => {
      const caller = staffWith(request, "catalog.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.product(params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.patch("/catalog/products/{id}", async ({ request, params, response }) => {
      const caller = staffWith(request, "catalog.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.updateProduct(params.id, await request.json(), caller.permissions);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.put("/catalog/products/{id}/options", async ({ request, params, response }) => {
      const caller = staffWith(request, "catalog.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.setOptions(params.id, await request.json());
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.put("/catalog/products/{id}/parts", async ({ request, params, response }) => {
      const caller = staffWith(request, "catalog.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.setParts(params.id, await request.json());
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    // The configuration check (`check.controller.ts:18-39`): `catalog.read`, always a 200 for a real product.
    http.post("/catalog/products/{id}/check", async ({ request, params, response }) => {
      const caller = staffWith(request, "catalog.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.check(params.id, await request.json());
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.put("/catalog/products/{id}/design-file", async ({ request, params, response }) => {
      const caller = staffWith(request, "catalog.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.setDesignFile(params.id, await request.json());
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/catalog/option-groups", ({ request, response }) => {
      const caller = staffWith(request, "catalog.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.optionGroups(new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    // Options and categories (`options.controller.ts`, `products.controller.ts`): reads need `catalog.read`, changes `catalog.write`.
    http.post("/catalog/option-groups", async ({ request, response }) => {
      const caller = staffWith(request, "catalog.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.createGroup(await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.patch("/catalog/option-groups/{id}", async ({ request, params, response }) => {
      const caller = staffWith(request, "catalog.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.updateGroup(params.id, await request.json());
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/catalog/option-groups/{id}/values", async ({ request, params, response }) => {
      const caller = staffWith(request, "catalog.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.createValue(params.id, await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.patch("/catalog/option-values/{id}", async ({ request, params, response }) => {
      const caller = staffWith(request, "catalog.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.updateValue(params.id, await request.json());
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/catalog/option-rules", ({ request, response }) => {
      const caller = staffWith(request, "catalog.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.rules();
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/catalog/option-rules", async ({ request, response }) => {
      const caller = staffWith(request, "catalog.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.createRule(await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.delete("/catalog/option-rules/{id}", ({ request, params, response }) => {
      const caller = staffWith(request, "catalog.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.deleteRule(params.id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.get("/catalog/categories", ({ request, response }) => {
      const caller = staffWith(request, "catalog.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.categories(new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/catalog/categories", async ({ request, response }) => {
      const caller = staffWith(request, "catalog.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.createCategory(await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.patch("/catalog/categories/{id}", async ({ request, params, response }) => {
      const caller = staffWith(request, "catalog.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.updateCategory(params.id, await request.json());
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/catalog/materials", ({ request, response }) => {
      const caller = staffWith(request, "catalog.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.materials(new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    // Materials (`materials.controller.ts`): reads need `catalog.read`, changes `catalog.write`, a hand-set price `material.price.override`.
    http.post("/catalog/materials", async ({ request, response }) => {
      const caller = staffWith(request, "catalog.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.createMaterial(await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/catalog/materials/{id}", ({ request, params, response }) => {
      const caller = staffWith(request, "catalog.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.material(params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.patch("/catalog/materials/{id}", async ({ request, params, response }) => {
      const caller = staffWith(request, "catalog.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.updateMaterial(params.id, await request.json());
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.put("/catalog/materials/{id}/price-override", async ({ request, params, response }) => {
      const caller = staffWith(request, "material.price.override");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.setOverride(params.id, await request.json(), { id: caller.id, name: caller.name });
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.delete("/catalog/materials/{id}/price-override", ({ request, params, response }) => {
      const caller = staffWith(request, "material.price.override");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.removeOverride(params.id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.get("/catalog/feed-metals", ({ request, response }) => {
      const caller = staffWith(request, "catalog.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.feedMetals();
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/catalog/feed-metals/{metal}/history", ({ request, params, response }) => {
      const caller = staffWith(request, "catalog.read");
      if (caller instanceof Response) return response.untyped(caller);
      const query = new URL(request.url).searchParams;
      const answer = fakeState().catalogItems.metalHistory(params.metal, query.get("from"), query.get("to"));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/catalog/units", ({ request, response }) => {
      const caller = staffWith(request, "catalog.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.units(new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/catalog/units", async ({ request, response }) => {
      const caller = staffWith(request, "catalog.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.createUnit(await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.patch("/catalog/units/{key}", async ({ request, params, response }) => {
      const caller = staffWith(request, "catalog.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalogItems.updateUnit(params.key, await request.json());
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    // Pricing setup (`step-types.controller.ts`, `step-prices.controller.ts`): reads need `pricing.read`, every change `pricing.write`.
    http.get("/pricing/step-types", ({ request, response }) => {
      const caller = staffWith(request, "pricing.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().pricing.list(new URL(request.url).searchParams.get("include_inactive") === "true");
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.patch("/pricing/step-types/{id}", async ({ request, params, response }) => {
      const caller = staffWith(request, "pricing.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().pricing.setGroup(params.id, await request.json());
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/pricing/step-types/{id}/prices", ({ request, params, response }) => {
      const caller = staffWith(request, "pricing.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().pricing.prices(params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.put("/pricing/step-types/{id}/prices", async ({ request, params, response }) => {
      const caller = staffWith(request, "pricing.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().pricing.putPrice(params.id, await request.json());
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.delete("/pricing/step-prices/{id}", ({ request, params, response }) => {
      const caller = staffWith(request, "pricing.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().pricing.removePrice(params.id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.get("/pricing/profile", ({ request, response }) => {
      const caller = staffWith(request, "pricing.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().pricing.profile();
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.put("/pricing/profile", async ({ request, response }) => {
      const caller = staffWith(request, "pricing.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().pricing.setProfile(await request.json());
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/pricing/quotes/delivery-speeds", ({ request, response }) => {
      const caller = staffWith(request, "quote.create");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().catalog.speeds(new URL(request.url).searchParams.get("customer_id"));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    // Quoting and placing (`quotes.controller.ts`, `couriers.controller.ts:104`, `orders.controller.ts:24-47`).
    // A quote that can't be priced is a 200, which erp-api documents under its 201.
    http.post("/pricing/quotes", async ({ request, response }) => {
      const caller = staffWith(request, "quote.create");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().quotes.quote(await request.json(), request.headers.get("idempotency-key"));
      if (!answer.ok) return response.untyped(refusal(answer));
      return answer.body.accepted ? response(201).json(answer.body) : response(200).json(answer.body);
    }),

    // Pricing a configuration without saving it (`quotes.controller.ts:75-102`): `quote.create`, always a 200; the breakdown is only for `pricing.read`.
    http.post("/pricing/quotes/preview", async ({ request, response }) => {
      const caller = staffWith(request, "quote.create");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().quotes.preview(await request.json(), caller.permissions.includes("pricing.read"));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/orders/shipping-rates", async ({ request, response }) => {
      const caller = staffWith(request, "order.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().quotes.rates((await request.json()).customer_id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/orders", async ({ request, response }) => {
      const caller = staffWith(request, "order.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().quotes.place(
        await request.json(),
        { id: caller.id, name: caller.name },
        request.headers.get("idempotency-key"),
      );
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    // The dashboard (`dashboard.controller.ts`): every route needs `report.read` (the briefing's `ai.use`), and what comes back is cut to the reader.
    http.get("/reports/dashboard", ({ request, response }) => {
      const caller = staffWith(request, "report.read");
      if (caller instanceof Response) return response.untyped(caller);
      return response(200).json(fakeState().reports.dashboard(caller.permissions));
    }),

    http.get("/reports/range", ({ request, response }) => {
      const caller = staffWith(request, "report.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().reports.range(new URL(request.url).searchParams, caller.permissions);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/reports/dashboard/briefing", ({ request, response }) => {
      const caller = briefingCaller(request, "ai.use");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().reports.writeBriefing(request.headers.get("idempotency-key"));
      return answer.ok ? response(202).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/reports/dashboard/suggestions/{id}/dismiss", ({ request, params, response }) => {
      const caller = briefingCaller(request, "report.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().reports.dismiss(params.id, { id: caller.id, name: caller.name });
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.delete("/reports/dashboard/dismissals/{id}", ({ request, params, response }) => {
      const caller = briefingCaller(request, "report.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().reports.undoDismissal(params.id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.get("/search", ({ request, response }) => {
      const user = fakeState().authenticate(bearer(request));
      if (!user) return response.untyped(problem(401, "Unauthorized"));
      const q = new URL(request.url).searchParams.get("q")?.trim() ?? "";
      if (q.length < 1 || q.length > 100)
        return response.untyped(validation([{ path: "q", message: "must be 1 to 100 characters" }]));
      if (user.kind !== "staff") return response.untyped(problem(403, "Search is for staff"));
      return response(200).json(search(user, q, fakeState().orders.all(), fakeState().catalog.names()));
    }),

    http.post("/ai/ask", async ({ request, response }) => {
      const caller = staffWith(request, "ai.use");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().ai.ask(caller.id, (await request.json()).question);
      return answer.ok ? response(202).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/ai/runs/{id}", ({ request, params, response }) => {
      const caller = staffWith(request, "ai.use");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().ai.run(caller.id, params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    // Anyone signed in reads their own feed; no permission (`feed.controller.ts:33-37`).
    http.get("/notifications", ({ request, response }) => {
      const user = fakeState().authenticate(bearer(request));
      if (!user) return response.untyped(problem(401, "Unauthorized"));
      const answer = fakeState().notifications.list(user.id, new URL(request.url).searchParams);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/notifications/unread-count", ({ request, response }) => {
      const user = fakeState().authenticate(bearer(request));
      if (!user) return response.untyped(problem(401, "Unauthorized"));
      return response(200).json({ count: fakeState().notifications.unread(user.id) });
    }),

    http.post("/notifications/read-all", ({ request, response }) => {
      const user = fakeState().authenticate(bearer(request));
      if (!user) return response.untyped(problem(401, "Unauthorized"));
      fakeState().notifications.readAll(user.id);
      return response(204).empty();
    }),

    http.post("/notifications/{id}/read", ({ request, params, response }) => {
      const user = fakeState().authenticate(bearer(request));
      if (!user) return response.untyped(problem(401, "Unauthorized"));
      const answer = fakeState().notifications.markRead(user.id, params.id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    // The people settings (`users.controller.ts`, `invitations.controller.ts`, `skills.controller.ts`, `roles.controller.ts`,
    // `permissions.controller.ts`): each route has its own permission. Before `/users/{id}/...`, which would take "invitations" for an id.
    http.get("/users/invitations", ({ request, response }) => {
      const caller = staffWith(request, "user.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().people.listInvitations(Object.fromEntries(new URL(request.url).searchParams));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/users/invitations", async ({ request, response }) => {
      const caller = staffWith(request, "user.invite");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().people.invite(caller, await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.delete("/users/invitations/{id}", ({ request, params, response }) => {
      const caller = staffWith(request, "user.invite");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().people.cancelInvitation(caller, params.id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.get("/users", ({ request, response }) => {
      const caller = staffWith(request, "user.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().people.listUsers(Object.fromEntries(new URL(request.url).searchParams));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    // After `/users/invitations`, so that route isn't read as a person called "invitations" (as in erp-api).
    http.get("/users/{id}", ({ request, params, response }) => {
      const caller = staffWith(request, "user.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().people.getUser(params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/users/{id}/deactivate", ({ request, params, response }) => {
      const caller = staffWith(request, "user.deactivate");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().people.deactivate(caller, params.id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.post("/users/{id}/reactivate", ({ request, params, response }) => {
      const caller = staffWith(request, "user.deactivate");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().people.reactivate(caller, params.id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.put("/users/{id}/roles", async ({ request, params, response }) => {
      const caller = staffWith(request, "role.assign");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().people.setRoles(caller, params.id, (await request.json()).role_ids);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/users/{id}/skills", ({ request, params, response }) => {
      const caller = staffWith(request, "user.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().people.userSkills(params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.put("/users/{id}/skills", async ({ request, params, response }) => {
      const caller = staffWith(request, "role.assign");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().people.setUserSkills(caller, params.id, (await request.json()).skills);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/roles", ({ request, response }) => {
      const caller = staffWith(request, "role.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().people.listRoles();
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/roles", async ({ request, response }) => {
      const caller = staffWith(request, "role.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().people.createRole(caller, await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.put("/roles/{id}/permissions", async ({ request, params, response }) => {
      const caller = staffWith(request, "role.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().people.setRolePermissions(caller, params.id, (await request.json()).permissions);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.patch("/roles/{id}", async ({ request, params, response }) => {
      const caller = staffWith(request, "role.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().people.renameRole(caller, params.id, (await request.json()).name);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.delete("/roles/{id}", ({ request, params, response }) => {
      const caller = staffWith(request, "role.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().people.deleteRole(caller, params.id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.get("/permissions", ({ request, response }) => {
      const caller = staffWith(request, "role.read");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().people.permissions();
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/skills", ({ request, response }) => {
      const caller = staffWith(request, "user.read");
      if (caller instanceof Response) return response.untyped(caller);
      const query = fakeState().people.skillsQuery(Object.fromEntries(new URL(request.url).searchParams));
      if (!query.ok) return response.untyped(refusal(query));
      const answer = fakeState().people.listSkills(query.body.includeArchived);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/skills", async ({ request, response }) => {
      const caller = staffWith(request, "settings.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().people.createSkill(caller, await request.json(), request.headers.get("idempotency-key"));
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.patch("/skills/{id}", async ({ request, params, response }) => {
      const caller = staffWith(request, "settings.write");
      if (caller instanceof Response) return response.untyped(caller);
      const answer = fakeState().people.updateSkill(caller, params.id, await request.json());
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    // Object storage, where a signed upload link points: not erp-api, so not typed from its document.
    rawHttp.options(
      `${baseUrl}/__storage/uploads/:fileId/:versionId`,
      () => new HttpResponse(null, { status: 204, headers: STORAGE_CORS }),
    ),

    rawHttp.put(`${baseUrl}/__storage/uploads/:fileId/:versionId`, async ({ request, params }) => {
      const bytes = await request.arrayBuffer();
      const result = fakeState().storeObject(String(params.fileId), String(params.versionId), {
        contentType: request.headers.get("content-type") ?? "",
        size: bytes.byteLength,
      });
      return new HttpResponse(null, { status: result.status, headers: STORAGE_CORS });
    }),
  ];
}
