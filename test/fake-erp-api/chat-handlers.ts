import type { HttpHandler } from "msw";
import { createOpenApiHttp } from "openapi-msw";

import type { paths } from "../../src/lib/api/schema-types";

import type { ChatViewer } from "./chat";
import { bearer, partnerPerson, problem, refusal } from "./handler-helpers";
import type { Answer } from "./orders";
import { fakeState } from "./state";

/** The query string of a request, for the store to read `limit`, `cursor` and the filters from. */
const queryOf = (request: Request) => new URL(request.url).searchParams;

/**
 * Who is calling a staff chat route: any staff person (`messages.service.ts:156-160`). Chat has no permission on
 * these routes except where the store checks one (`chat.inbox`, `chat.moderate`, `order.read`). Anyone else is told
 * "This route is for staff"; no token is a 401.
 */
function staffViewer(request: Request): ChatViewer | Response {
  const user = fakeState().authenticate(bearer(request));
  if (!user) return problem(401, "Unauthorized");
  if (user.kind !== "staff") return problem(403, "This route is for staff");
  return { userId: user.id, kind: "staff", permissions: user.permissions };
}

/**
 * Who is calling a partner chat route: a person acting for the workshop in the path, at least `member`, also while
 * the workshop is suspended (`@PartnerAccess('member', { whileSuspended: true })`). Not kept: a suspended workshop
 * can't do anything but read and send in erp-api (`test/chat-outsiders.e2e-spec.ts:356`); the fake lets the rest
 * through.
 */
function partnerViewer(request: Request, partnerId: string): ChatViewer | Response {
  const user = partnerPerson(request, partnerId);
  if (user instanceof Response) return user;
  return { userId: user.id, kind: "partner", partnerId, permissions: [] };
}

/**
 * The chat routes of erp-api (`src/modules/chat/` on PR #58): the staff routes, `GET /orders/{id}/conversations`,
 * the partner routes and the job's conversation. Success bodies are typed from the OpenAPI document; the rules
 * live in `chat.ts`. The answers are the store's, so the socket (`test/chat-socket.ts`) hears what a call changed.
 */
export function chatHandlers(baseUrl: string): HttpHandler[] {
  const http = createOpenApiHttp<paths>({ baseUrl });
  const chat = () => fakeState().chat;

  return [
    // ---- staff: conversations

    http.get("/chat/conversations", ({ request, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().list(viewer, queryOf(request));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/chat/conversations/{id}", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().get(viewer, params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/chat/people", ({ request, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().people(viewer, queryOf(request).get("q") ?? "");
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/chat/direct", async ({ request, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const body = await request.json();
      const answer = chat().direct(viewer, body.user_id);
      if (!answer.ok) return response.untyped(refusal(answer));
      // 200 for the one that already exists, 201 for a new one (`conversations.controller.ts:109`).
      return answer.body.created ? response(201).json(answer.body.conversation) : response(200).json(answer.body.conversation);
    }),

    http.post("/chat/groups", async ({ request, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().createGroup(viewer, await request.json());
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.patch("/chat/groups/{id}", async ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const body = await request.json();
      const answer = chat().rename(viewer, params.id, body.title);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/chat/groups/{id}/members", async ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const body = await request.json();
      const answer = chat().addMembers(viewer, params.id, body.user_ids);
      return answer.ok ? response(201).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.delete("/chat/groups/{id}/members/{userId}", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().removeMember(viewer, params.id, params.userId);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/chat/groups/{id}/leave", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().leave(viewer, params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/chat/conversations/{id}/follow", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().follow(viewer, params.id, true);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/chat/conversations/{id}/unfollow", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().follow(viewer, params.id, false);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/chat/conversations/{id}/mute", async ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const body = await request.json();
      const answer = chat().mute(viewer, params.id, body.until);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/chat/conversations/{id}/archive", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().archive(viewer, params.id, true);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/chat/conversations/{id}/unarchive", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().archive(viewer, params.id, false);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/orders/{id}/conversations", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().forOrder(viewer, params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    // ---- staff: messages

    http.get("/chat/search", ({ request, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().search(viewer, queryOf(request));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/chat/conversations/{id}/messages", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().history(viewer, params.id, queryOf(request));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/chat/conversations/{id}/messages", async ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().send(viewer, params.id, await request.json());
      if (!answer.ok) return response.untyped(refusal(answer));
      // 201 for a new message, 200 for a repeat of the same `client_message_id` (`messages.controller.ts:115`).
      return answer.body.created ? response(201).json(answer.body.message) : response(200).json(answer.body.message);
    }),

    http.get("/chat/messages/{id}/thread", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().thread(viewer, params.id, queryOf(request).get("cursor"));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.patch("/chat/messages/{id}", async ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const body = await request.json();
      const answer = chat().edit(viewer, params.id, body.body);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.delete("/chat/messages/{id}", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().remove(viewer, params.id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.get("/chat/messages/{id}/attachments/{fileVersionId}/url", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      return response.untyped(attachmentUrl(baseUrl, chat().seenBy(viewer, params.id), params.fileVersionId));
    }),

    // ---- staff: reactions, pins and saved messages

    http.put("/chat/messages/{id}/reactions/{emoji}", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().react(viewer, params.id, params.emoji);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.delete("/chat/messages/{id}/reactions/{emoji}", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().unreact(viewer, params.id, params.emoji);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.get("/chat/messages/{id}/reactions", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().reactions(viewer, params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/chat/messages/{id}/pin", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().pin(viewer, params.id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.delete("/chat/messages/{id}/pin", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().unpin(viewer, params.id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.get("/chat/conversations/{id}/pins", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().pins(viewer, params.id, queryOf(request));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.put("/chat/messages/{id}/save", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().save(viewer, params.id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.delete("/chat/messages/{id}/save", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().unsave(viewer, params.id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.get("/chat/saved", ({ request, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().saved(viewer, queryOf(request));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    // ---- staff: read state

    http.post("/chat/conversations/{id}/read", async ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const body = await request.json();
      const answer = chat().read(viewer, params.id, body.message_id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.post("/chat/conversations/{id}/unread", async ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const body = await request.json();
      const answer = chat().unread(viewer, params.id, body.message_id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.post("/chat/messages/{id}/thread/read", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().readThread(viewer, params.id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.get("/chat/messages/{id}/seen-by", ({ request, params, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().seenBy(viewer, params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/chat/unread", ({ request, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      return response(200).json(chat().totals(viewer));
    }),

    http.get("/chat/threads", ({ request, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().threads(viewer, queryOf(request));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/chat/mentions", ({ request, response }) => {
      const viewer = staffViewer(request);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().mentions(viewer, queryOf(request));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    // ---- partner: conversations (no groups, follow, `unanswered` or `order_id`: `partner-chat.controller.ts:56`)

    http.get("/partner-portal/partners/{partnerId}/chat/conversations", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().list(viewer, queryOf(request));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/partner-portal/partners/{partnerId}/chat/conversations/{id}", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().get(viewer, params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/partner-portal/partners/{partnerId}/chat/people", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().people(viewer, queryOf(request).get("q") ?? "");
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/partner-portal/partners/{partnerId}/chat/direct", async ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const body = await request.json();
      const answer = chat().direct(viewer, body.user_id);
      if (!answer.ok) return response.untyped(refusal(answer));
      return answer.body.created ? response(201).json(answer.body.conversation) : response(200).json(answer.body.conversation);
    }),

    http.post("/partner-portal/partners/{partnerId}/chat/conversations/{id}/mute", async ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const body = await request.json();
      const answer = chat().mute(viewer, params.id, body.until);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/partner-portal/partners/{partnerId}/chat/conversations/{id}/archive", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().archive(viewer, params.id, true);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/partner-portal/partners/{partnerId}/chat/conversations/{id}/unarchive", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().archive(viewer, params.id, false);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/partner-portal/partners/{partnerId}/jobs/{groupId}/conversation", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().forJob(viewer, params.groupId);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    // ---- partner: messages

    http.get("/partner-portal/partners/{partnerId}/chat/search", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().search(viewer, queryOf(request));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/partner-portal/partners/{partnerId}/chat/conversations/{id}/messages", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().history(viewer, params.id, queryOf(request));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/partner-portal/partners/{partnerId}/chat/conversations/{id}/messages", async ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().send(viewer, params.id, await request.json());
      if (!answer.ok) return response.untyped(refusal(answer));
      return answer.body.created ? response(201).json(answer.body.message) : response(200).json(answer.body.message);
    }),

    http.get("/partner-portal/partners/{partnerId}/chat/messages/{id}/thread", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().thread(viewer, params.id, queryOf(request).get("cursor"));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.patch("/partner-portal/partners/{partnerId}/chat/messages/{id}", async ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const body = await request.json();
      const answer = chat().edit(viewer, params.id, body.body);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.delete("/partner-portal/partners/{partnerId}/chat/messages/{id}", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().remove(viewer, params.id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.get("/partner-portal/partners/{partnerId}/chat/messages/{id}/attachments/{fileVersionId}/url", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      return response.untyped(attachmentUrl(baseUrl, chat().seenBy(viewer, params.id), params.fileVersionId));
    }),

    // ---- partner: reactions, pins and saved messages

    http.put("/partner-portal/partners/{partnerId}/chat/messages/{id}/reactions/{emoji}", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().react(viewer, params.id, params.emoji);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.delete("/partner-portal/partners/{partnerId}/chat/messages/{id}/reactions/{emoji}", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().unreact(viewer, params.id, params.emoji);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.get("/partner-portal/partners/{partnerId}/chat/messages/{id}/reactions", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().reactions(viewer, params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.post("/partner-portal/partners/{partnerId}/chat/messages/{id}/pin", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().pin(viewer, params.id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.delete("/partner-portal/partners/{partnerId}/chat/messages/{id}/pin", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().unpin(viewer, params.id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.get("/partner-portal/partners/{partnerId}/chat/conversations/{id}/pins", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().pins(viewer, params.id, queryOf(request));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.put("/partner-portal/partners/{partnerId}/chat/messages/{id}/save", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().save(viewer, params.id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.delete("/partner-portal/partners/{partnerId}/chat/messages/{id}/save", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().unsave(viewer, params.id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.get("/partner-portal/partners/{partnerId}/chat/saved", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().saved(viewer, queryOf(request));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    // ---- partner: read state

    http.post("/partner-portal/partners/{partnerId}/chat/conversations/{id}/read", async ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const body = await request.json();
      const answer = chat().read(viewer, params.id, body.message_id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.post("/partner-portal/partners/{partnerId}/chat/conversations/{id}/unread", async ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const body = await request.json();
      const answer = chat().unread(viewer, params.id, body.message_id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.post("/partner-portal/partners/{partnerId}/chat/messages/{id}/thread/read", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().readThread(viewer, params.id);
      return answer.ok ? response(204).empty() : response.untyped(refusal(answer));
    }),

    http.get("/partner-portal/partners/{partnerId}/chat/messages/{id}/seen-by", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().seenBy(viewer, params.id);
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/partner-portal/partners/{partnerId}/chat/unread", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      return response(200).json(chat().totals(viewer));
    }),

    http.get("/partner-portal/partners/{partnerId}/chat/threads", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().threads(viewer, queryOf(request));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),

    http.get("/partner-portal/partners/{partnerId}/chat/mentions", ({ request, params, response }) => {
      const viewer = partnerViewer(request, params.partnerId);
      if (viewer instanceof Response) return response.untyped(viewer);
      const answer = chat().mentions(viewer, queryOf(request));
      return answer.ok ? response(200).json(answer.body) : response.untyped(refusal(answer));
    }),
  ];
}

/**
 * The signed link to an attachment. The store keeps no file lookup, so the fake answers a link on its own origin
 * for any file of a message the caller reads (`seenBy` is that check: a 404 for a message they can't read).
 */
function attachmentUrl(baseUrl: string, readable: Answer<unknown>, fileVersionId: string): Response {
  if (!readable.ok) return refusal(readable);
  return Response.json({ url: `${baseUrl}/__storage/chat/${fileVersionId}`, expires_at: new Date(Date.now() + 15 * 60_000).toISOString() });
}
