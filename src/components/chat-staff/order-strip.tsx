"use client";

import { cn } from "cn";
import Link from "next/link";

import { LoadFailure } from "@/components/data/load-failure";
import { STATE_DOT } from "@/components/orders/order-row";
import type { LinePartner, Order } from "@/lib/api/schema-types";
import { useCan } from "@/lib/auth/permissions";
import type { ChatConversation } from "@/lib/chat/types";
import { useChat } from "@/lib/chat/provider";
import { useFormat } from "@/lib/format/use-format";
import { NEEDS_LABEL, STATE_LABEL, promisedText, workspaceToday } from "@/lib/orders/labels";
import { useOrder } from "@/lib/orders/queries";
import { useGroup } from "@/lib/production/queries";

const PARTNER_STATUS: Record<LinePartner["status"], string> = { offered: "Offered", accepted: "Accepted" };

/**
 * Under the header of an order's conversation, for staff: which order it is and where it stands (number, status as a
 * dot and words, when it is promised), and in the partner's room what that partner holds and the step it is at. A
 * person who can't read orders gets no strip: the order isn't theirs to see (and the conversation carries no number).
 */
export function OrderStrip({ conversation }: { conversation: ChatConversation }) {
  const mayReadOrders = useCan("order.read");
  if (!conversation.order || !mayReadOrders) return null;
  return <Strip conversation={conversation} orderId={conversation.order.id} />;
}

function Strip({ conversation, orderId }: { conversation: ChatConversation; orderId: string }) {
  const order = useOrder(orderId);
  const { closePanel } = useChat();
  const { timeZone } = useFormat();

  if (order.isPending) {
    return (
      <div role="status" aria-label="Loading the order" className="mx-3 mb-2 h-12 animate-pulse rounded-xl bg-ground motion-reduce:animate-none" />
    );
  }
  if (!order.data) {
    return (
      <div className="px-4 pb-2">
        <LoadFailure error={order.error} fallback="The order couldn't be loaded." onRetry={() => void order.refetch()} />
      </div>
    );
  }

  const data = order.data;
  const late = data.needs.includes("late");
  const reason = data.needs[0];
  const status = reason ? `${STATE_LABEL[data.state]} · ${NEEDS_LABEL[reason]}` : STATE_LABEL[data.state];
  const partnerLine = conversation.kind === "order_partner" ? partnerLineOf(data, conversation.partner?.id) : null;

  return (
    <div className="mx-3 mb-2 flex flex-col gap-1 rounded-xl bg-ground px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-semibold text-ink">{`#${data.number}`}</span>
        <span className={cn("inline-flex items-center gap-2 font-medium", late ? "text-late" : "text-ink")}>
          <span aria-hidden className={cn("size-2 shrink-0 rounded-full", late ? "bg-late" : STATE_DOT[data.state])} />
          {status}
        </span>
        <span className="text-caption text-ink-2">{promisedText(data.promised_on, workspaceToday(timeZone), late)}</span>
        <Link
          href={`/orders/${data.id}`}
          onClick={closePanel}
          className="ml-auto rounded-md px-1 text-sm font-medium text-violet-ink underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-violet"
        >
          Open order
        </Link>
      </div>
      {partnerLine && <PartnerLine partner={partnerLine.partner} groupId={partnerLine.groupId} />}
    </div>
  );
}

/** The first line of the order that this conversation's partner holds. */
function partnerLineOf(order: Order, partnerId: string | undefined): { partner: LinePartner; groupId: string | null } | null {
  if (!partnerId) return null;
  for (const line of order.lines) {
    if (line.partner?.id === partnerId) return { partner: line.partner, groupId: line.group_id };
  }
  return null;
}

/** "Northcast Foundry · Accepted · At Casting": the step is the one holding pieces (read with `workflow.read`). */
function PartnerLine({ partner, groupId }: { partner: LinePartner; groupId: string | null }) {
  const mayReadWork = useCan("workflow.read");
  const group = useGroup(groupId ?? "", mayReadWork && groupId !== null);
  const steps = group.data ? group.data.steps.filter((step) => step.count > 0).map((step) => step.name) : [];
  return (
    <p className="text-caption text-ink-2">
      {partner.name} · {PARTNER_STATUS[partner.status]}
      {steps.length > 0 && ` · At ${steps.join(", ")}`}
    </p>
  );
}
