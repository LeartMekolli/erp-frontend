import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { DEMO_ROLES, demoAccount, demoRoles } from "@/lib/session/demo-accounts";
import { refuseCrossOrigin } from "@/lib/session/same-origin";
import { signIn } from "@/lib/session/sign-in";

const demoBody = z.object({ role: z.enum(DEMO_ROLES) });

const notFound = () => NextResponse.json({ error: "not_found" }, { status: 404 });

/**
 * One-click demo sign-in. The credentials come from server settings and never
 * reach the browser; the page only says which role it wants.
 */
export async function POST(request: NextRequest) {
  const refused = refuseCrossOrigin(request);
  if (refused) return refused;

  // Demo mode off: answer 404 to everything, whatever the body says.
  if (demoRoles().length === 0) return notFound();

  const body = demoBody.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const account = demoAccount(body.data.role);
  if (!account) return notFound();

  const response = await signIn(request, account);
  // The visitor typed nothing, so "your password is wrong" would blame them.
  // erp-api's 401 here means the server's demo password is off or locked.
  if (response.status === 401) return NextResponse.json({ error: "demo_unavailable" }, { status: 503 });
  return response;
}
