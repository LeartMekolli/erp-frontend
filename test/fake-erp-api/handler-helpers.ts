import { HttpResponse } from "msw";

import type { PartnerRole } from "../../src/lib/api/schema-types";
import type { Answer } from "./orders";
import type { FakeUser } from "./seed";
import { fakeState } from "./state";

/** What the route files (`handlers.ts`, `chat-handlers.ts`) share: erp-api's error bodies and who may call a route. */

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
export function problem(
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
export function validation(errors: { path: string; message: string }[]) {
  return HttpResponse.json(
    { type: "urn:problem:validation", title: "Validation failed", status: 400, errors },
    { status: 400, headers: { "content-type": "application/problem+json" } },
  );
}

export function bearer(request: Request): string {
  return request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
}

/** erp-api's order of partner roles (`src/modules/partners/partner-roles.ts:2-7`). */
const PARTNER_ROLES: readonly PartnerRole[] = ["member", "admin", "owner"];

/**
 * Who may call a partner route: someone acting for that workshop. A 401 with no user and a 404 for anyone else
 * (`route-markers.ts:41-48`); an answer (`write`) from a suspended workshop is a 403, while reads still work. A role
 * below `role` is a 403. Gives the person when the call may go on, else the problem to send.
 */
export function partnerPerson(request: Request, partnerId: string, write = false, role: PartnerRole = "member"): FakeUser | Response {
  const user = fakeState().authenticate(bearer(request));
  if (!user) return problem(401, "Unauthorized");
  if (user.kind !== "partner" || !user.organisations.includes(partnerId)) return problem(404, "Partner not found");
  if (PARTNER_ROLES.indexOf(user.partnerRole ?? "owner") < PARTNER_ROLES.indexOf(role)) return problem(403, "Your role can't do this");
  if (write && fakeState().isPartnerSuspended(partnerId)) return problem(403, "The partner is suspended");
  return user;
}

/** A store's refusal as erp-api would send it. */
export function refusal(answer: Exclude<Answer<unknown>, { ok: true }>): Response {
  if (answer.status === 400)
    return answer.detail === undefined
      ? validation(answer.errors)
      : problem(400, answer.detail, answer.code, answer.extensions, answer.errors.length > 0 ? answer.errors : undefined);
  return problem(answer.status, answer.detail, answer.code, answer.extensions, answer.errors);
}
