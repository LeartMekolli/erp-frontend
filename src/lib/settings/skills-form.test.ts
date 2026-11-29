import { describe, expect, it } from "vitest";

import type { Skill, UserSkill } from "@/lib/api/schema-types";

import { minLastDay, skillsBody, skillTicks, type SkillTick } from "./skills-form";

const TODAY = "2026-11-28";

const skill = (id: string, archived = false) => ({ id, name: id, archived }) as Skill;
const held = (id: string, expires_on: string | null, over: Partial<UserSkill> = {}): UserSkill =>
  ({ skill: { id, name: id }, expires_on, expired: false, archived: false, ...over }) as UserSkill;

describe("skillTicks", () => {
  const all = [skill("casting"), skill("final-qc"), skill("engraving", true), skill("polishing")];

  it("lists every unarchived skill in order, ticking the held ones with their day", () => {
    const ticks = skillTicks(all, [held("final-qc", "2026-11-25", { expired: true }), held("casting", null)]);
    expect(ticks).toEqual([
      { skillId: "casting", ticked: true, expiresOn: null, heldBefore: null },
      { skillId: "final-qc", ticked: true, expiresOn: "2026-11-25", heldBefore: "2026-11-25" },
      { skillId: "polishing", ticked: false, expiresOn: null, heldBefore: undefined },
    ]);
  });

  it("keeps a held archived skill and leaves out an unheld one", () => {
    const ticks = skillTicks(all, [held("engraving", "2027-01-01", { archived: true })]);
    expect(ticks.map((tick) => tick.skillId)).toEqual(["casting", "final-qc", "engraving", "polishing"]);
    expect(ticks[2]).toEqual({ skillId: "engraving", ticked: true, expiresOn: "2027-01-01", heldBefore: "2027-01-01" });
    expect(skillTicks(all, []).map((tick) => tick.skillId)).toEqual(["casting", "final-qc", "polishing"]);
  });

  it("keeps a held skill the list doesn't have", () => {
    expect(skillTicks([skill("casting")], [held("gone", null, { archived: true })]).map((tick) => tick.skillId)).toEqual(
      ["casting", "gone"],
    );
  });
});

describe("skillsBody", () => {
  it("leaves out an unticked skill and sends the ticked ones with their day", () => {
    const ticks: SkillTick[] = [
      { skillId: "a", ticked: true, expiresOn: "2027-03-03", heldBefore: undefined },
      { skillId: "b", ticked: false, expiresOn: "2027-01-01", heldBefore: "2027-01-01" },
      { skillId: "c", ticked: true, expiresOn: null, heldBefore: null },
    ];
    expect(skillsBody(ticks)).toEqual({
      skills: [
        { skill_id: "a", expires_on: "2027-03-03" },
        { skill_id: "c", expires_on: null },
      ],
    });
  });

  it("sends a held expired day as it was, so erp-api keeps it", () => {
    const ticks = skillTicks([skill("final-qc")], [held("final-qc", "2026-11-25", { expired: true })]);
    expect(skillsBody(ticks)).toEqual({ skills: [{ skill_id: "final-qc", expires_on: "2026-11-25" }] });
  });

  it("sends nothing when nothing is ticked", () => {
    expect(skillsBody(skillTicks([skill("a")], []))).toEqual({ skills: [] });
  });
});

describe("minLastDay", () => {
  it("is today for a skill that is newly ticked", () => {
    const tick: SkillTick = { skillId: "a", ticked: true, expiresOn: null, heldBefore: undefined };
    expect(minLastDay(tick, TODAY)).toBe(TODAY);
  });

  it("is open for a held day left alone, even a past one", () => {
    const tick: SkillTick = { skillId: "a", ticked: true, expiresOn: "2026-11-25", heldBefore: "2026-11-25" };
    expect(minLastDay(tick, TODAY)).toBeUndefined();
    expect(minLastDay({ ...tick, expiresOn: null, heldBefore: null }, TODAY)).toBeUndefined();
  });

  it("is today again once the held day is changed", () => {
    const tick: SkillTick = { skillId: "a", ticked: true, expiresOn: "2026-12-01", heldBefore: "2026-11-25" };
    expect(minLastDay(tick, TODAY)).toBe(TODAY);
    expect(minLastDay({ ...tick, expiresOn: null }, TODAY)).toBe(TODAY);
  });
});
