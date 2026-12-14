"use client";

import type { ReactNode } from "react";

import { OrderStrip } from "@/components/chat-staff/order-strip";
import { ChatPanel } from "@/components/chat/chat-panel";
import { ChatProvider } from "@/lib/chat/provider";
import type { ChatConversation } from "@/lib/chat/types";
import { useStaffChatApi } from "@/lib/chat-api/staff";

import { AppShell } from "./app-shell";
import { Sidebar } from "./sidebar";
import { TopBar } from "./top-bar";

/** Only staff see the order behind a conversation; the partner's panel has no strip. */
const orderStrip = (conversation: ChatConversation) => <OrderStrip conversation={conversation} />;

/**
 * The staff frame. A client component, because the shell takes render
 * functions and a server layout can't pass those across.
 */
export function StaffShell({ children }: { children: ReactNode }) {
  const chatApi = useStaffChatApi();
  return (
    <ChatProvider api={chatApi}>
      <AppShell
        sidebar={(props) => <Sidebar {...props} />}
        topBar={(onOpenMenu) => <TopBar onOpenMenu={onOpenMenu} />}
      >
        {children}
      </AppShell>
      <ChatPanel renderStrip={orderStrip} />
    </ChatProvider>
  );
}
