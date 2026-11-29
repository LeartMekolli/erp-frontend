import { describe, expect, it } from "vitest";

import type { MeResponse, PermissionInfo, Role } from "@/lib/api/schema-types";

import { PEOPLE_ADMIN, STAFF } from "../../../test/fake-erp-api/seed";
import { grantable, isOwnerRole, missingRequires, permissionGrantable } from "./grants";

const asMe = (permissions: MeResponse["permissions"]) => ({ permissions }) as MeResponse;
const admin = asMe(PEOPLE_ADMIN.permissions);
const owner = asMe(STAFF.permissions);

const role = (over: Partial<Role>): Role =>
  ({
    id: "r1",
    name: "custom",
    is_system: false,
    permissions: [],
    members_count: 0,
    invitations_count: 0,
    ...over,
  }) as Role;

describe("isOwnerRole", () => {
  it("is the system role named owner", () => {
    expect(isOwnerRole({ name: "owner", is_system: true })).toBe(true);
  });

  it("is not a custom role that happens to be called Owner", () => {
    expect(isOwnerRole({ name: "Owner", is_system: false })).toBe(false);
    expect(isOwnerRole({ name: "owner", is_system: false })).toBe(false);
  });

  it("is not another system role", () => {
    expect(isOwnerRole({ name: "member", is_system: true })).toBe(false);
  });
});

describe("grantable", () => {
  const ownerRole = role({ name: "owner", is_system: true, permissions: ["payment.read", "user.read"] });

  it("lets an owner give every role", () => {
    expect(grantable(ownerRole, owner, true)).toEqual({ ok: true });
    expect(grantable(role({ permissions: ["payment.read"] }), asMe([]), true)).toEqual({ ok: true });
  });

  it("keeps the owner role for an owner", () => {
    expect(grantable(ownerRole, admin, false)).toEqual({ ok: false, reason: "owner_only", missing: [] });
  });

  it("names the permissions the giver lacks, in the role's order", () => {
    const accountant = role({
      name: "accountant",
      is_system: true,
      permissions: ["payment.read", "report.read", "payment.refund", "user.read"],
    });
    expect(grantable(accountant, admin, false)).toEqual({
      ok: false,
      reason: "lacks",
      missing: ["payment.read", "payment.refund"],
    });
  });

  it("allows a role made only of permissions the giver holds", () => {
    expect(grantable(role({ permissions: ["user.read", "role.read"] }), admin, false)).toEqual({ ok: true });
    expect(grantable(role({ permissions: [] }), asMe([]), false)).toEqual({ ok: true });
  });

  it("treats a custom role named owner as an ordinary role", () => {
    const lookalike = role({ name: "owner", is_system: false, permissions: ["user.read"] });
    expect(grantable(lookalike, admin, false)).toEqual({ ok: true });
  });
});

describe("permissionGrantable", () => {
  it("lets an owner give any permission", () => {
    expect(permissionGrantable("payment.read", asMe([]), true)).toBe(true);
  });

  it("lets anyone else give only what they hold", () => {
    expect(permissionGrantable("user.read", admin, false)).toBe(true);
    expect(permissionGrantable("payment.read", admin, false)).toBe(false);
  });
});

describe("missingRequires", () => {
  const entry = (key: string, requires: string[]): PermissionInfo =>
    ({
      key,
      area: { key: "pricing", name: "Pricing" },
      name: key,
      description: "",
      sensitive: false,
      requires,
    }) as PermissionInfo;
  const catalogue = [
    entry("pricing.read", []),
    entry("pricing.write", ["pricing.read"]),
    entry("user.invite", ["user.read", "role.read"]),
    entry("user.read", []),
    entry("role.read", []),
  ];

  it("lists what a ticked permission needs and isn't ticked", () => {
    expect(missingRequires(new Set(["pricing.write"]), catalogue)).toEqual(
      new Map([["pricing.write", ["pricing.read"]]]),
    );
  });

  it("lists only the missing ones", () => {
    expect(missingRequires(new Set(["user.invite", "user.read"]), catalogue)).toEqual(
      new Map([["user.invite", ["role.read"]]]),
    );
  });

  it("is empty when everything needed is ticked, or nothing is", () => {
    expect(missingRequires(new Set(["pricing.write", "pricing.read"]), catalogue).size).toBe(0);
    expect(missingRequires(new Set(), catalogue).size).toBe(0);
  });

  it("ignores a ticked key the catalogue doesn't know", () => {
    expect(missingRequires(new Set(["nothing.here"]), catalogue).size).toBe(0);
  });
});
