import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { refuseCrossOrigin } from "@/lib/session/same-origin";
import { signIn } from "@/lib/session/sign-in";

const loginBody = z.object({
  workspace: z.string().trim().min(1).max(63),
  email: z.string().trim().min(1).max(320),
  password: z.string().min(1).max(128),
});

/** Signs in with the workspace, email and password the person typed. */
export async function POST(request: NextRequest) {
  const refused = refuseCrossOrigin(request);
  if (refused) return refused;

  const body = loginBody.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  return signIn(request, body.data);
}
