import { z } from "zod";

/**
 * The one-click demo accounts, read from server settings.
 *
 * Read only by server code (the `/session/demo` route and the sign-in page's
 * server half). Nothing here may reach the browser: the settings have no
 * `NEXT_PUBLIC_` names, and callers hand client code only a `DemoRole[]`.
 */

export const DEMO_ROLES = ["staff", "partner"] as const;
export type DemoRole = (typeof DEMO_ROLES)[number];

const EMAIL_SETTING: Record<DemoRole, string> = {
  staff: "DEMO_STAFF_EMAIL",
  partner: "DEMO_PARTNER_EMAIL",
};

const trimmed = z.string().trim().min(1);
// The password is kept exactly as set, but a blank one counts as unset.
const password = z.string().refine((s) => s.trim() !== "");

type Env = Record<string, string | undefined>;

/** A setting's value, or undefined when it is missing, empty or blank. */
function read(schema: z.ZodType<string>, value: string | undefined): string | undefined {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/** The sign-in details for a demo role, or null when demo mode or that role is off. */
export function demoAccount(
  role: DemoRole,
  env: Env = process.env,
): { workspace: string; email: string; password: string } | null {
  const workspace = read(trimmed, env.DEMO_WORKSPACE);
  const pass = read(password, env.DEMO_PASSWORD);
  const email = read(trimmed, env[EMAIL_SETTING[role]]);
  if (!workspace || !pass || !email) return null;
  return { workspace, email, password: pass };
}

/** The roles that are on, in `DEMO_ROLES` order. Empty when demo mode is off. */
export function demoRoles(env: Env = process.env): DemoRole[] {
  return DEMO_ROLES.filter((role) => demoAccount(role, env) !== null);
}
