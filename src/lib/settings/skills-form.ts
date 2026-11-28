import type { SetSkillsBody, Skill, UserSkill } from "@/lib/api/schema-types";

/** One skill in the Change skills form. `heldBefore` is the day the person held it with: `undefined` when they didn't hold it. */
export interface SkillTick {
  skillId: string;
  ticked: boolean;
  expiresOn: string | null;
  heldBefore: string | null | undefined;
}

/** Every unarchived skill in the list's order, plus the archived ones the person still holds. */
export function skillTicks(all: Skill[], held: UserSkill[]): SkillTick[] {
  const heldBy = new Map(held.map((entry) => [entry.skill.id, entry]));
  const tick = (skillId: string): SkillTick => {
    const entry = heldBy.get(skillId);
    return entry
      ? { skillId, ticked: true, expiresOn: entry.expires_on, heldBefore: entry.expires_on }
      : { skillId, ticked: false, expiresOn: null, heldBefore: undefined };
  };
  const listed = new Set(all.map((entry) => entry.id));
  return [
    ...all.filter((entry) => !entry.archived || heldBy.has(entry.id)).map((entry) => tick(entry.id)),
    ...held.filter((entry) => !listed.has(entry.skill.id)).map((entry) => tick(entry.skill.id)),
  ];
}

/** What `PUT /users/:id/skills` takes: the ticked skills only, each with its last day. */
export function skillsBody(ticks: SkillTick[]): SetSkillsBody {
  return {
    skills: ticks.filter((tick) => tick.ticked).map((tick) => ({ skill_id: tick.skillId, expires_on: tick.expiresOn })),
  };
}

/**
 * The earliest last day the date field allows: erp-api refuses a new day in the past (`expires_in_past`),
 * but keeps a held day that isn't changed, so that one has no minimum.
 */
export function minLastDay(tick: SkillTick, today: string): string | undefined {
  return tick.heldBefore !== undefined && tick.expiresOn === tick.heldBefore ? undefined : today;
}
