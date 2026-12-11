// @vitest-environment node
import { describe, expect, it } from "vitest";

import { demoAccount, demoRoles } from "./demo-accounts";

const ALL = {
  DEMO_WORKSPACE: "demo",
  DEMO_PASSWORD: "demo-password-12",
  DEMO_STAFF_EMAIL: "owner@demo.example.test",
  DEMO_PARTNER_EMAIL: "owner@northcast.example.test",
};

describe("demo accounts", () => {
  it("is off with no settings", () => {
    expect(demoRoles({})).toEqual([]);
    expect(demoAccount("staff", {})).toBeNull();
  });

  it("offers both roles when everything is set", () => {
    expect(demoRoles(ALL)).toEqual(["staff", "partner"]);
    expect(demoAccount("partner", ALL)).toEqual({
      workspace: "demo",
      email: "owner@northcast.example.test",
      password: "demo-password-12",
    });
  });

  it("leaves out a role whose email is missing", () => {
    const env = { ...ALL, DEMO_PARTNER_EMAIL: undefined };
    expect(demoRoles(env)).toEqual(["staff"]);
    expect(demoAccount("partner", env)).toBeNull();
  });

  it("is off without the workspace or the password", () => {
    expect(demoRoles({ ...ALL, DEMO_WORKSPACE: undefined })).toEqual([]);
    expect(demoRoles({ ...ALL, DEMO_PASSWORD: undefined })).toEqual([]);
  });

  it("is off when the password is set but no email is", () => {
    expect(demoRoles({ DEMO_WORKSPACE: "demo", DEMO_PASSWORD: "demo-password-12" })).toEqual([]);
  });

  it("treats empty and blank values as unset", () => {
    expect(demoRoles({ ...ALL, DEMO_WORKSPACE: "  ", DEMO_PASSWORD: "" })).toEqual([]);
    expect(demoRoles({ ...ALL, DEMO_PASSWORD: "   " })).toEqual([]);
    expect(demoRoles({ ...ALL, DEMO_STAFF_EMAIL: " " })).toEqual(["partner"]);
  });

  it("trims the workspace and emails but not the password", () => {
    expect(
      demoAccount("staff", {
        ...ALL,
        DEMO_WORKSPACE: " demo ",
        DEMO_STAFF_EMAIL: " owner@demo.example.test ",
        DEMO_PASSWORD: " p w ",
      }),
    ).toEqual({ workspace: "demo", email: "owner@demo.example.test", password: " p w " });
  });

  it("reads process.env when no settings are passed", () => {
    expect(demoRoles()).toEqual(demoRoles(process.env));
  });
});
