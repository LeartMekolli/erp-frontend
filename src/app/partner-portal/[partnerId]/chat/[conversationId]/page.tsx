import type { Metadata } from "next";

import { ChatPage } from "@/components/chat/chat-page";

export const metadata: Metadata = { title: "Chat · AMI" };

// The page reads the conversation from the address itself (`useParams`).
export default function WorkshopChatConversationRoute() {
  return <ChatPage />;
}
