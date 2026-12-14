// @vitest-environment node
import { readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { APP_ROUTES, splitWorkspacePrefix } from "./routes";

/** The first path segments the app folder makes: its folders, going into route groups `(name)`, and none that are dynamic. */
function topLevelRoutes(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      if (entry.name.startsWith("(")) return topLevelRoutes(join(dir, entry.name));
      if (entry.name.startsWith("[")) return [];
      return [entry.name];
    });
}

// A folder missing from APP_ROUTES is read as a workspace by the proxy, which redirects it and signs the person out.
describe("APP_ROUTES", () => {
  it("has every top-level folder in src/app", () => {
    const folders = topLevelRoutes(join(process.cwd(), "src/app"));
    expect(folders.length).toBeGreaterThan(0);
    for (const folder of folders) expect(APP_ROUTES, folder).toContain(folder);
  });
});

describe("splitWorkspacePrefix", () => {
  it("strips a workspace", () => {
    expect(splitWorkspacePrefix("/demo/accept-invitation")).toEqual({ workspace: "demo", path: "/accept-invitation" });
  });

  it("reads /demo/chat/<id> from an email as workspace demo, page /chat/<id>", () => {
    expect(splitWorkspacePrefix("/demo/chat/0190")).toEqual({ workspace: "demo", path: "/chat/0190" });
  });

  it("keeps /chat/<id> as AMI's own page", () => {
    expect(splitWorkspacePrefix("/chat/0190")).toEqual({ workspace: null, path: "/chat/0190" });
  });

  it("strips a workspace from a deep link", () => {
    expect(splitWorkspacePrefix("/demo/partner-portal/abc/jobs")).toEqual({
      workspace: "demo",
      path: "/partner-portal/abc/jobs",
    });
  });

  it("strips a workspace from the reset link", () => {
    expect(splitWorkspacePrefix("/demo/reset-password")).toEqual({ workspace: "demo", path: "/reset-password" });
  });

  it.each(["/demo", "/demo/", "/stepz", "/order", "/stepz/abc", "/demo/orders/1", "/demo/billing"])(
    "leaves the mistyped or unlinked address %s alone",
    (path) => {
      expect(splitWorkspacePrefix(path)).toEqual({ workspace: null, path });
    },
  );

  it.each(["/", "/sign-in", "/partner-portal/abc", "/partner-portal/accept-invitation", "/orders/1", "/billing", "/workflows", "/workflows/abc", "/session/refresh", "/accept-invitation"])(
    "keeps AMI's own route %s",
    (path) => {
      expect(splitWorkspacePrefix(path)).toEqual({ workspace: null, path });
    },
  );

  it.each(["/Demo/x", "/demo_1/x", "/-demo/x", "/demo-/x", `/${"a".repeat(64)}/x`])("ignores the invalid slug in %s", (path) => {
    expect(splitWorkspacePrefix(path)).toEqual({ workspace: null, path });
  });
});
