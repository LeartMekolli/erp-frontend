"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { useMe } from "@/components/session/session-gate";
import { api } from "@/lib/api/client";
import type { MeResponse } from "@/lib/api/schema-types";
import { can } from "@/lib/auth/permissions";
import { answer, CHAT_PAGE_SIZE, conversationFilters, historyParams, succeeded, type ChatApi } from "@/lib/chat/chat-api";
import { chatKeys } from "@/lib/chat/keys";
import type { ChatConversation } from "@/lib/chat/types";
import type { UploadTarget } from "@/lib/upload/upload";

/** How many orders the composer's `#` menu offers. */
const ORDER_MENU_SIZE = 8;

const cursorOf = (cursor: string | undefined) => (cursor ? { cursor } : {});

/**
 * Where a staff file uploads: `image/*` as an image, a PDF as a document, anything else as other (erp-api
 * `files.service.ts:21`).
 */
function staffUploadTarget(file: File): UploadTarget {
  if (file.type.startsWith("image/")) return { area: "staff", kind: "image" };
  if (file.type === "application/pdf") return { area: "staff", kind: "document" };
  return { area: "staff", kind: "other" };
}

/**
 * The staff area's chat over erp-api's `/chat/...` routes. `me` decides what the views offer: `chat.inbox` for the
 * Unanswered tab, `chat.moderate` for removing others' messages, `order.read` for order links and the `#` menu, and
 * `file.write` for attaching (`POST /files` needs it). erp-api still decides; this only hides.
 */
export function staffChatApi(me: MeResponse | undefined): ChatApi {
  const orderRead = can(me, "order.read");

  return {
    area: "staff",
    scope: "staff",
    meId: me?.user.id ?? "",
    workspaceName: me?.workspace.name ?? "",
    canAttach: can(me, "file.write"),
    uploadTargetFor: staffUploadTarget,
    acceptedFileTypes: null,
    can: {
      inbox: can(me, "chat.inbox"),
      moderate: can(me, "chat.moderate"),
      groups: true,
      follow: true,
      orderLinks: orderRead,
    },
    // `q` matches part of the number or the customer's name (`orders/orders.service.ts:90`).
    searchOrders: orderRead
      ? async (q) => {
          const page = answer(await api.GET("/orders", { params: { query: { q, limit: ORDER_MENU_SIZE } } }));
          return page.data.map((order) => ({ id: order.id, number: order.number }));
        }
      : undefined,

    async conversations(query, cursor) {
      return answer(
        await api.GET("/chat/conversations", {
          params: { query: { limit: CHAT_PAGE_SIZE, ...conversationFilters(query, true), ...cursorOf(cursor) } },
        }),
      );
    },
    async conversation(id) {
      return answer(await api.GET("/chat/conversations/{id}", { params: { path: { id } } }));
    },
    async history(id, query) {
      return answer(await api.GET("/chat/conversations/{id}/messages", { params: { path: { id }, query: historyParams(query) } }));
    },
    async thread(rootId, cursor) {
      return answer(
        await api.GET("/chat/messages/{id}/thread", { params: { path: { id: rootId }, query: { limit: CHAT_PAGE_SIZE, ...cursorOf(cursor) } } }),
      );
    },
    async send(id, body) {
      return answer(await api.POST("/chat/conversations/{id}/messages", { params: { path: { id } }, body }));
    },
    async edit(messageId, body) {
      return answer(await api.PATCH("/chat/messages/{id}", { params: { path: { id: messageId } }, body: { body } }));
    },
    async remove(messageId) {
      succeeded(await api.DELETE("/chat/messages/{id}", { params: { path: { id: messageId } } }));
    },
    async react(messageId, emoji, on) {
      const params = { path: { id: messageId, emoji } };
      succeeded(
        on
          ? await api.PUT("/chat/messages/{id}/reactions/{emoji}", { params })
          : await api.DELETE("/chat/messages/{id}/reactions/{emoji}", { params }),
      );
    },
    async reactions(messageId) {
      return answer(await api.GET("/chat/messages/{id}/reactions", { params: { path: { id: messageId } } }));
    },
    async pin(messageId, on) {
      const params = { path: { id: messageId } };
      succeeded(on ? await api.POST("/chat/messages/{id}/pin", { params }) : await api.DELETE("/chat/messages/{id}/pin", { params }));
    },
    async pins(id, cursor) {
      return answer(
        await api.GET("/chat/conversations/{id}/pins", { params: { path: { id }, query: { limit: CHAT_PAGE_SIZE, ...cursorOf(cursor) } } }),
      );
    },
    async save(messageId, on) {
      const params = { path: { id: messageId } };
      succeeded(on ? await api.PUT("/chat/messages/{id}/save", { params }) : await api.DELETE("/chat/messages/{id}/save", { params }));
    },
    async saved(cursor) {
      return answer(await api.GET("/chat/saved", { params: { query: { limit: CHAT_PAGE_SIZE, ...cursorOf(cursor) } } }));
    },
    async read(id, messageId) {
      succeeded(await api.POST("/chat/conversations/{id}/read", { params: { path: { id } }, body: { message_id: messageId } }));
    },
    async markUnread(id, messageId) {
      succeeded(await api.POST("/chat/conversations/{id}/unread", { params: { path: { id } }, body: { message_id: messageId } }));
    },
    async readThread(rootId, messageId) {
      succeeded(await api.POST("/chat/messages/{id}/thread/read", { params: { path: { id: rootId } }, body: { message_id: messageId } }));
    },
    async seenBy(messageId) {
      return answer(await api.GET("/chat/messages/{id}/seen-by", { params: { path: { id: messageId } } }));
    },
    async totals() {
      return answer(await api.GET("/chat/unread"));
    },
    async threads(unread, cursor) {
      return answer(
        await api.GET("/chat/threads", { params: { query: { limit: CHAT_PAGE_SIZE, ...(unread ? { unread: "true" as const } : {}), ...cursorOf(cursor) } } }),
      );
    },
    async mentions(unread, cursor) {
      return answer(
        await api.GET("/chat/mentions", { params: { query: { limit: CHAT_PAGE_SIZE, ...(unread ? { unread: "true" as const } : {}), ...cursorOf(cursor) } } }),
      );
    },
    async search({ q, conversationId, authorId, orderId, from, to, has }, cursor) {
      return answer(
        await api.GET("/chat/search", {
          params: {
            query: {
              q,
              limit: CHAT_PAGE_SIZE,
              ...(conversationId ? { conversation_id: conversationId } : {}),
              ...(authorId ? { author_id: authorId } : {}),
              ...(orderId ? { order_id: orderId } : {}),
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
      return answer(await api.GET("/chat/people", { params: { query: { limit: CHAT_PAGE_SIZE, ...(q ? { q } : {}), ...cursorOf(cursor) } } }));
    },
    async direct(userId) {
      return answer(await api.POST("/chat/direct", { body: { user_id: userId } }));
    },
    async mute(id, until) {
      return answer(await api.POST("/chat/conversations/{id}/mute", { params: { path: { id } }, body: { until } }));
    },
    async archive(id, on) {
      const params = { path: { id } };
      return answer(
        on
          ? await api.POST("/chat/conversations/{id}/archive", { params })
          : await api.POST("/chat/conversations/{id}/unarchive", { params }),
      );
    },
    async attachmentUrl(messageId, fileVersionId) {
      return answer(
        await api.GET("/chat/messages/{id}/attachments/{fileVersionId}/url", { params: { path: { id: messageId, fileVersionId } } }),
      ).url;
    },
    async follow(id, on) {
      const params = { path: { id } };
      return answer(
        on
          ? await api.POST("/chat/conversations/{id}/follow", { params })
          : await api.POST("/chat/conversations/{id}/unfollow", { params }),
      );
    },
    groups: {
      async create(title, memberIds) {
        return answer(await api.POST("/chat/groups", { body: { title, member_ids: memberIds } }));
      },
      async rename(id, title) {
        return answer(await api.PATCH("/chat/groups/{id}", { params: { path: { id } }, body: { title } }));
      },
      async add(id, userIds) {
        return answer(await api.POST("/chat/groups/{id}/members", { params: { path: { id } }, body: { user_ids: userIds } }));
      },
      async remove(id, userId) {
        return answer(await api.DELETE("/chat/groups/{id}/members/{userId}", { params: { path: { id, userId } } }));
      },
      async leave(id) {
        return answer(await api.POST("/chat/groups/{id}/leave", { params: { path: { id } } }));
      },
    },
    pageHref: (conversationId) => (conversationId ? `/chat/${conversationId}` : "/chat"),
  };
}

/** The staff area's `ChatApi`, rebuilt when `/me` (and so the permissions) changes. */
export function useStaffChatApi(): ChatApi {
  const { data: me } = useMe();
  return useMemo(() => staffChatApi(me), [me]);
}

/**
 * Every conversation of one order: the team's, the customer's, then one for each partner by name, with whether the
 * caller follows it (`GET /orders/{id}/conversations`, `order.read`). Staff only.
 */
export function useOrderConversations(orderId: string, enabled = true) {
  return useQuery({
    queryKey: chatKeys("staff").orderConversations(orderId),
    queryFn: async (): Promise<ChatConversation[]> =>
      answer(await api.GET("/orders/{id}/conversations", { params: { path: { id: orderId } } })),
    enabled,
  });
}
