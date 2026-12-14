"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { partnerApi } from "@/lib/api/client";
import type { MeResponse } from "@/lib/api/schema-types";
import { answer, CHAT_PAGE_SIZE, conversationFilters, historyParams, succeeded, type ChatApi } from "@/lib/chat/chat-api";
import { chatKeys } from "@/lib/chat/keys";
import type { ChatConversation } from "@/lib/chat/types";

const cursorOf = (cursor: string | undefined) => (cursor ? { cursor } : {});

/**
 * `GET /me` through the partner client, under the key the session gate already fills (`["me"]`), so a partner page
 * costs no second call. A partner's `/me` has no staff permissions: this is only for who they are and the workspace's name.
 */
function usePartnerChatMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: async (): Promise<MeResponse> => answer(await partnerApi.GET("/me")),
  });
}

/**
 * One workshop's chat over erp-api's `/partner-portal/partners/{partnerId}/chat/...` routes. They have no groups,
 * follow, `unanswered` or `order_id` (`partner-chat.controller.ts:56`), and a partner never reads an order number, a
 * customer or another partner: erp-api leaves them out of what it sends, and AMI adds none. A partner attaches any
 * file, as staff do: erp-api files a partner's upload by its content type (`partner-files.controller.ts`).
 */
export function partnerChatApi(partnerId: string, me: MeResponse | undefined): ChatApi {
  const base = { path: { partnerId } };

  return {
    area: "partner",
    scope: `partner:${partnerId}`,
    meId: me?.user.id ?? "",
    workspaceName: me?.workspace.name ?? "",
    canAttach: true,
    uploadTargetFor: () => ({ area: "partner", partnerId, anyType: true }),
    acceptedFileTypes: null,
    can: { inbox: false, moderate: false, groups: false, follow: false, orderLinks: false },

    async conversations(query, cursor) {
      return answer(
        await partnerApi.GET("/partner-portal/partners/{partnerId}/chat/conversations", {
          params: { ...base, query: { limit: CHAT_PAGE_SIZE, ...conversationFilters(query, false), ...cursorOf(cursor) } },
        }),
      );
    },
    async conversation(id) {
      return answer(
        await partnerApi.GET("/partner-portal/partners/{partnerId}/chat/conversations/{id}", { params: { path: { partnerId, id } } }),
      );
    },
    async history(id, query) {
      return answer(
        await partnerApi.GET("/partner-portal/partners/{partnerId}/chat/conversations/{id}/messages", {
          params: { path: { partnerId, id }, query: historyParams(query) },
        }),
      );
    },
    async thread(rootId, cursor) {
      return answer(
        await partnerApi.GET("/partner-portal/partners/{partnerId}/chat/messages/{id}/thread", {
          params: { path: { partnerId, id: rootId }, query: { limit: CHAT_PAGE_SIZE, ...cursorOf(cursor) } },
        }),
      );
    },
    async send(id, body) {
      return answer(
        await partnerApi.POST("/partner-portal/partners/{partnerId}/chat/conversations/{id}/messages", {
          params: { path: { partnerId, id } },
          body,
        }),
      );
    },
    async edit(messageId, body) {
      return answer(
        await partnerApi.PATCH("/partner-portal/partners/{partnerId}/chat/messages/{id}", {
          params: { path: { partnerId, id: messageId } },
          body: { body },
        }),
      );
    },
    async remove(messageId) {
      succeeded(
        await partnerApi.DELETE("/partner-portal/partners/{partnerId}/chat/messages/{id}", { params: { path: { partnerId, id: messageId } } }),
      );
    },
    async react(messageId, emoji, on) {
      const params = { path: { partnerId, id: messageId, emoji } };
      succeeded(
        on
          ? await partnerApi.PUT("/partner-portal/partners/{partnerId}/chat/messages/{id}/reactions/{emoji}", { params })
          : await partnerApi.DELETE("/partner-portal/partners/{partnerId}/chat/messages/{id}/reactions/{emoji}", { params }),
      );
    },
    async reactions(messageId) {
      return answer(
        await partnerApi.GET("/partner-portal/partners/{partnerId}/chat/messages/{id}/reactions", {
          params: { path: { partnerId, id: messageId } },
        }),
      );
    },
    async pin(messageId, on) {
      const params = { path: { partnerId, id: messageId } };
      succeeded(
        on
          ? await partnerApi.POST("/partner-portal/partners/{partnerId}/chat/messages/{id}/pin", { params })
          : await partnerApi.DELETE("/partner-portal/partners/{partnerId}/chat/messages/{id}/pin", { params }),
      );
    },
    async pins(id, cursor) {
      return answer(
        await partnerApi.GET("/partner-portal/partners/{partnerId}/chat/conversations/{id}/pins", {
          params: { path: { partnerId, id }, query: { limit: CHAT_PAGE_SIZE, ...cursorOf(cursor) } },
        }),
      );
    },
    async save(messageId, on) {
      const params = { path: { partnerId, id: messageId } };
      succeeded(
        on
          ? await partnerApi.PUT("/partner-portal/partners/{partnerId}/chat/messages/{id}/save", { params })
          : await partnerApi.DELETE("/partner-portal/partners/{partnerId}/chat/messages/{id}/save", { params }),
      );
    },
    async saved(cursor) {
      return answer(
        await partnerApi.GET("/partner-portal/partners/{partnerId}/chat/saved", {
          params: { ...base, query: { limit: CHAT_PAGE_SIZE, ...cursorOf(cursor) } },
        }),
      );
    },
    async read(id, messageId) {
      succeeded(
        await partnerApi.POST("/partner-portal/partners/{partnerId}/chat/conversations/{id}/read", {
          params: { path: { partnerId, id } },
          body: { message_id: messageId },
        }),
      );
    },
    async markUnread(id, messageId) {
      succeeded(
        await partnerApi.POST("/partner-portal/partners/{partnerId}/chat/conversations/{id}/unread", {
          params: { path: { partnerId, id } },
          body: { message_id: messageId },
        }),
      );
    },
    async readThread(rootId, messageId) {
      succeeded(
        await partnerApi.POST("/partner-portal/partners/{partnerId}/chat/messages/{id}/thread/read", {
          params: { path: { partnerId, id: rootId } },
          body: { message_id: messageId },
        }),
      );
    },
    async seenBy(messageId) {
      return answer(
        await partnerApi.GET("/partner-portal/partners/{partnerId}/chat/messages/{id}/seen-by", {
          params: { path: { partnerId, id: messageId } },
        }),
      );
    },
    async totals() {
      return answer(await partnerApi.GET("/partner-portal/partners/{partnerId}/chat/unread", { params: base }));
    },
    async threads(unread, cursor) {
      return answer(
        await partnerApi.GET("/partner-portal/partners/{partnerId}/chat/threads", {
          params: { ...base, query: { limit: CHAT_PAGE_SIZE, ...(unread ? { unread: "true" as const } : {}), ...cursorOf(cursor) } },
        }),
      );
    },
    async mentions(unread, cursor) {
      return answer(
        await partnerApi.GET("/partner-portal/partners/{partnerId}/chat/mentions", {
          params: { ...base, query: { limit: CHAT_PAGE_SIZE, ...(unread ? { unread: "true" as const } : {}), ...cursorOf(cursor) } },
        }),
      );
    },
    // No `order_id`: a partner never filters by an order.
    async search({ q, conversationId, authorId, from, to, has }, cursor) {
      return answer(
        await partnerApi.GET("/partner-portal/partners/{partnerId}/chat/search", {
          params: {
            ...base,
            query: {
              q,
              limit: CHAT_PAGE_SIZE,
              ...(conversationId ? { conversation_id: conversationId } : {}),
              ...(authorId ? { author_id: authorId } : {}),
              ...(from ? { from } : {}),
              ...(to ? { to } : {}),
              ...(has ? { has } : {}),
              ...cursorOf(cursor),
            },
          },
        }),
      );
    },
    async people(q, cursor) {
      return answer(
        await partnerApi.GET("/partner-portal/partners/{partnerId}/chat/people", {
          params: { ...base, query: { limit: CHAT_PAGE_SIZE, ...(q ? { q } : {}), ...cursorOf(cursor) } },
        }),
      );
    },
    async direct(userId) {
      return answer(
        await partnerApi.POST("/partner-portal/partners/{partnerId}/chat/direct", { params: base, body: { user_id: userId } }),
      );
    },
    async mute(id, until) {
      return answer(
        await partnerApi.POST("/partner-portal/partners/{partnerId}/chat/conversations/{id}/mute", {
          params: { path: { partnerId, id } },
          body: { until },
        }),
      );
    },
    async archive(id, on) {
      const params = { path: { partnerId, id } };
      return answer(
        on
          ? await partnerApi.POST("/partner-portal/partners/{partnerId}/chat/conversations/{id}/archive", { params })
          : await partnerApi.POST("/partner-portal/partners/{partnerId}/chat/conversations/{id}/unarchive", { params }),
      );
    },
    async attachmentUrl(messageId, fileVersionId) {
      return answer(
        await partnerApi.GET("/partner-portal/partners/{partnerId}/chat/messages/{id}/attachments/{fileVersionId}/url", {
          params: { path: { partnerId, id: messageId, fileVersionId } },
        }),
      ).url;
    },
    pageHref: (conversationId) => (conversationId ? `/partner-portal/${partnerId}/chat/${conversationId}` : `/partner-portal/${partnerId}/chat`),
  };
}

/** One workshop's `ChatApi`, rebuilt when `/me` or the workshop changes. */
export function usePartnerChatApi(partnerId: string): ChatApi {
  const { data: me } = usePartnerChatMe();
  return useMemo(() => partnerChatApi(partnerId, me), [partnerId, me]);
}

/**
 * The conversation of one job the workshop holds, for the job page's chat card. An offered job has none: erp-api
 * answers 404 (`partner-chat.controller.ts:519`).
 */
export function useJobConversation(partnerId: string, groupId: string, enabled = true) {
  return useQuery({
    queryKey: chatKeys(`partner:${partnerId}`).jobConversation(groupId),
    queryFn: async (): Promise<ChatConversation> =>
      answer(
        await partnerApi.GET("/partner-portal/partners/{partnerId}/jobs/{groupId}/conversation", {
          params: { path: { partnerId, groupId } },
        }),
      ),
    enabled,
  });
}
