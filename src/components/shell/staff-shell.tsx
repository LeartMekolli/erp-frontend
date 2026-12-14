"use client";

import type { ReactNode } from "react";

import { ChatProvider } from "@/lib/chat/provider";
import { useStaffChatApi } from "@/lib/chat-api/staff";

import { AppShell } from "./app-shell";
import { Sidebar } from "./sidebar";
import { TopBar } from "./top-bar";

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
    </ChatProvider>
  );
}
