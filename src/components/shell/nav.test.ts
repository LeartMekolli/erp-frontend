import { describe, expect, it } from "vitest";

import type { MeResponse } from "@/lib/api/schema-types";
import { splitWorkspacePrefix } from "@/lib/routes";

import { STAFF } from "../../../test/fake-erp-api/seed";
import { createFakeState } from "../../../test/fake-erp-api/state";

import { EXTRA_SECTIONS, NAV, firstAllowedHref, navAllows, visibleNav } from "./nav";

// A section missing from APP_ROUTES is read as a workspace: the proxy redirects it and leaves a workspace hint, and the
// session gate then signs the person out. Next prefetches the sidebar's links, so one such link signs everyone out.
describe("every staff section is one of AMI's own routes", () => {
  it.each([...NAV.map((link) => link.href), ...Object.keys(EXTRA_SECTIONS).map((section) => `/${section}`)])("%s", (href) => {
    expect(splitWorkspacePrefix(href)).toEqual({ workspace: null, path: href });
  });
});

const staffMe = (permissions: MeResponse["permissions"]): MeResponse => ({
  ...createFakeState().me(STAFF),
  permissions,
});

describe("staff navigation", () => {
  it("shows each link only with its permission", () => {
    expect(visibleNav(staffMe(["order.read"])).map((link) => link.label)).toEqual(["Orders", "Claims"]);
    expect(visibleNav(staffMe(["order.read", "pricing.read"])).map((link) => link.group)).toEqual(["work", "work", "setup"]);
  });

  it("shows Workflows with workflow.read, in Setup right after Pricing", () => {
    expect(visibleNav(staffMe(["workflow.read"])).map((link) => link.label)).toEqual(["Production", "Workflows", "Steps", "Defects"]);
    expect(visibleNav(staffMe(["order.read"])).map((link) => link.label)).not.toContain("Workflows");
    const labels = visibleNav(staffMe(["pricing.read", "workflow.read"])).map((link) => link.label);
    expect(labels.indexOf("Workflows")).toBe(labels.indexOf("Pricing") + 1);
    expect(navAllows(staffMe(["workflow.read"]), "workflows")).toBe(true);
    expect(navAllows(staffMe(["order.read"]), "workflows")).toBe(false);
  });

  it("shows Steps and Defects in Setup, right after Workflows, with workflow.read only", () => {
    const links = visibleNav(staffMe(["pricing.read", "workflow.read"]));
    expect(links.map((link) => link.label)).toEqual(["Production", "Pricing", "Workflows", "Steps", "Defects"]);
    expect(links.filter((link) => ["Steps", "Defects"].includes(link.label)).map((link) => [link.href, link.group])).toEqual([
      ["/steps", "setup"],
      ["/defects", "setup"],
    ]);
    const without = visibleNav(staffMe(["order.read", "pricing.read"])).map((link) => link.label);
    expect(without).not.toContain("Steps");
    expect(without).not.toContain("Defects");
    expect(navAllows(staffMe(["workflow.read"]), "steps")).toBe(true);
    expect(navAllows(staffMe(["workflow.read"]), "defects")).toBe(true);
    expect(navAllows(staffMe(["order.read"]), "steps")).toBe(false);
  });

  it("shows Settings with user.read or role.read, and not with other settings permissions alone", () => {
    for (const permission of ["user.read", "role.read"] as const) {
      expect(visibleNav(staffMe([permission])).map((link) => link.label)).toEqual(["Settings"]);
    }
    for (const permission of ["settings.read", "template.read"] as const) {
      expect(visibleNav(staffMe([permission]))).toEqual([]);
    }
  });

  it("sends staff to Orders first, else the first link they may see", () => {
    expect(firstAllowedHref(staffMe(["catalog.read", "order.read"]))).toBe("/orders");
    expect(firstAllowedHref(staffMe(["catalog.read"]))).toBe("/catalog");
    expect(firstAllowedHref(staffMe(["file.read"]))).toBeNull();
  });

  it("allows a section by the same rule as its link", () => {
    const me = staffMe(["order.read"]);
    expect(navAllows(me, "claims")).toBe(true);
    expect(navAllows(me, "pricing")).toBe(false);
    expect(navAllows(me, "help")).toBe(true);
    expect(navAllows(me, "nowhere")).toBe(false);
  });
});
