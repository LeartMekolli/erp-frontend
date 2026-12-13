/** Readable cookie that remembers a workspace, only to prefill the sign-in field. */
export const WORKSPACE_HINT_COOKIE = "ami_workspace_hint";

/**
 * First path segments AMI owns. Any other first segment followed by an email
 * destination is read as a workspace from an erp-api email link, so a page of
 * ours must be listed here (`/partner-portal/accept-invitation` is not a
 * workspace). Add every new top-level route here.
 */
export const APP_ROUTES: readonly string[] = [
  "",
  "sign-in",
  "forgot-password",
  "reset-password",
  "accept-invitation",
  "partner-portal",
  "session",
  "orders",
  "billing",
  "dashboard",
  "production",
  "partners",
  "customers",
  "claims",
  "catalog",
  "pricing",
  "workflows",
  "steps",
  "defects",
  "payments",
  "reports",
  "settings",
  "help",
  "chat",
  "_next",
  "favicon.ico",
];

/** A workspace slug as erp-api allows it: lowercase letters, digits and inner hyphens, at most 63. */
export const WORKSPACE_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * The pages erp-api's emails and payment-provider returns link to in AMI
 * (`modules/notifications/web-links.ts`: `webLink` builds `/accept-invitation`
 * and `/reset-password`, `partnerPortalLink` builds `/partner-portal/:id/...`).
 * Order and billing links in emails go to the customer site, never to AMI.
 * Chat notices link to `/chat/:id` for staff (`web-links.ts` `chatLink`), so `/demo/chat/:id` is a destination.
 */
export const EMAIL_DESTINATIONS: readonly string[] = ["accept-invitation", "reset-password", "partner-portal", "chat"];

/**
 * erp-api builds links as `<WEB_URL>/{tenant}/...` when there are no
 * subdomains, so `/demo/accept-invitation` means workspace `demo`, page
 * `/accept-invitation`. The first segment counts as a workspace only when what
 * follows it is one of those email destinations; any other path (a mistyped
 * address such as `/stepz` or `/demo`) passes through untouched, so Next shows
 * its not-found page and the session stays.
 */
export function splitWorkspacePrefix(pathname: string): { workspace: string | null; path: string } {
  const [, first = "", second = "", ...rest] = pathname.split("/");
  if (APP_ROUTES.includes(first) || !WORKSPACE_SLUG.test(first) || !EMAIL_DESTINATIONS.includes(second)) {
    return { workspace: null, path: pathname };
  }
  return { workspace: first, path: `/${[second, ...rest].join("/")}` };
}
