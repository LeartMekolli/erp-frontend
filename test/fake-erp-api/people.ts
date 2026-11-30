/**
 * The fake erp-api's people: staff, their invitations, roles and skills. It keeps the rules the settings
 * screens depend on (erp-api PR #42 at 96ac5100, `src/modules/users/`, `src/modules/roles/` and
 * `src/modules/identity/grants.ts`): an owner may do anything, anyone else only what they hold themselves,
 * only an owner touches an owner, the last active owner can't go, nobody changes their own skills, and a
 * skill's last day can't be set in the past.
 */

import type { InviteBody, Permission, Role, SetSkillsBody, Skill, StaffInvitation, StaffUser, UserSkill } from "../../src/lib/api/schema-types";

import {
  ACCOUNTANT_ROLE_ID,
  ARTA_ID,
  ASSEMBLY_SKILL_ID,
  BEKIM_ID,
  CASTING_SKILL_ID,
  DREN_ID,
  ENGRAVING_SKILL_ID,
  ERA_ID,
  FINAL_QC_SKILL_ID,
  FINANCE_ROLE_ID,
  GRANIT_ID,
  LEAD_ROLE_ID,
  LIRA_ID,
  MEMBER_ROLE_ID,
  OWNER_ROLE_ID,
  PLATING_SKILL_ID,
  POLISHING_SKILL_ID,
  PRINTING_SKILL_ID,
  RESIN_SKILL_ID,
  ROLE_PERMISSIONS,
  SALES_ROLE_ID,
  STAFF,
  type FakeUser,
} from "./seed";
import type { Answer, FieldError, Page } from "./orders";
import { addDays, uuid } from "./orders-seed";
import { PERMISSION_CATALOGUE } from "./permission-catalogue";

/** Who is acting: the fake account behind the access token. Someone the store doesn't list as a person says whether they are an owner. */
export interface PeopleCaller {
  id: string;
  name: string;
  permissions: readonly string[];
  isOwner?: boolean;
}

/** Everyone with an account, by kind: an invited email that belongs to one is refused (`invitations.service.ts:61-77`). */
export interface DirectoryEntry {
  id: string;
  email: string;
  name: string;
  kind: "staff" | "partner" | "customer";
}

type Query = Readonly<Record<string, string | number | undefined>>;
type EmailStatus = StaffInvitation["email_status"];

interface PersonRecord {
  id: string;
  email: string;
  name: string;
  status: "active" | "deactivated";
  created_at: string;
  roleIds: string[];
  skills: { skill_id: string; expires_on: string | null }[];
}

interface RoleRecord {
  id: string;
  name: string;
  is_system: boolean;
  permissions: readonly string[];
}

interface SkillRecord {
  id: string;
  name: string;
  archived: boolean;
  created_at: string;
}

interface InvitationRecord {
  id: string;
  email: string;
  role_id: string;
  invited_by: { id: string; name: string } | null;
  created_at: string;
  expires_at: string;
  email_status: EmailStatus;
  cancelled: boolean;
}

const DAY_MS = 86_400_000;
/** An invitation lasts 7 days (`invitations.ts`). */
const INVITATION_MS = 7 * DAY_MS;
/** A skill "runs out soon" within 30 days (`skills.service.ts:91`). */
const SOON_DAYS = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const LIST_KEYS = ["limit", "cursor", "status", "q"];
const INVITATION_LIST_KEYS = ["limit", "cursor", "status"];

/** The messages of `grants.ts:11-13`. */
const EXCEEDS_OWN_PERMISSIONS = "You can't give or take away a permission you don't have";
const OWNER_ONLY = "Only an owner can do this to the owner role or an owner";
const PERSON_HOLDS_MORE = "This person has permissions you don't have";

const invalid = (errors: FieldError[]): Answer<never> => ({ ok: false, status: 400, errors });

/** erp-api's plain `BadRequestException`: a problem with a detail and maybe a `code`, not a failed Zod check. */
const badRequest = (detail: string, code?: string): Answer<never> => ({ ok: false, status: 400, errors: [], detail, ...(code ? { code } : {}) });

const failure = (status: 403 | 404 | 409, detail: string, code?: string, extensions?: Record<string, unknown>): Answer<never> => ({
  ok: false,
  status,
  detail,
  ...(code ? { code } : {}),
  ...(extensions ? { extensions } : {}),
});

const sortedNames = <T extends { name: string; id: string }>(items: T[]): T[] =>
  items.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

/** A real calendar day written `YYYY-MM-DD`. */
function isDay(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

/** The workflows and steps that require each skill, as `GET /skills` answers them: by workflow name, then step order (`skills.service.ts:113-125`). */
const CAST_METAL = { id: uuid("3c111111", 1), name: "Cast metal parts" };
const PRINTED = { id: uuid("3c111111", 2), name: "Printed parts" };
const ASSEMBLIES = { id: uuid("3c111111", 3), name: "Assemblies" };
const requires = (workflow: { id: string; name: string }, n: number, name: string): Skill["required_by"][number] => ({
  workflow: { ...workflow },
  step: { id: uuid("3c222222", n), name },
});
const REQUIRED_BY: Record<string, Skill["required_by"]> = {
  [ASSEMBLY_SKILL_ID]: [requires(ASSEMBLIES, 1, "Assembly")],
  [CASTING_SKILL_ID]: [requires(CAST_METAL, 2, "Casting")],
  [FINAL_QC_SKILL_ID]: [requires(CAST_METAL, 3, "Final QC")],
  [PLATING_SKILL_ID]: [requires(CAST_METAL, 4, "Plating")],
  [POLISHING_SKILL_ID]: [requires(CAST_METAL, 5, "Polishing")],
  [PRINTING_SKILL_ID]: [requires(CAST_METAL, 6, "Print pattern"), requires(PRINTED, 7, "Print")],
};

/** The invitation emails the seed uses, so a test names them. */
export const INVITED_EMAILS = {
  failed: "mira.dobra@demo.example.test",
  sent: "ilir@demo.example.test",
  endsToday: "valon.berisha.workshop@demo.example.test",
  expired: "late.hire@demo.example.test",
} as const;

/**
 * The fake workspace's people. `directory` lists everyone with a fake account, so an invitation to one of
 * their emails is refused as erp-api does; a person in the store wins over their directory entry.
 */
export function createPeopleStore(now: () => number, directory: readonly DirectoryEntry[] = []) {
  /** Today in the workspace's zone, which the fake sets to UTC (`WORKSPACE_INFO.timezone`). */
  const today = () => new Date(now()).toISOString().slice(0, 10);
  const stamp = (ms: number) => new Date(ms).toISOString();

  const roles = new Map<string, RoleRecord>(
    [
      { id: OWNER_ROLE_ID, name: "owner", is_system: true },
      { id: MEMBER_ROLE_ID, name: "member", is_system: true },
      { id: ACCOUNTANT_ROLE_ID, name: "accountant", is_system: true },
      { id: LEAD_ROLE_ID, name: "Production lead", is_system: false },
      { id: SALES_ROLE_ID, name: "Sales desk", is_system: false },
      { id: FINANCE_ROLE_ID, name: "Finance", is_system: false },
    ].map((role): [string, RoleRecord] => [role.id, { ...role, permissions: ROLE_PERMISSIONS[role.id] ?? [] }]),
  );

  const skills = new Map<string, SkillRecord>(
    (
      [
        [CASTING_SKILL_ID, "Casting", false],
        [FINAL_QC_SKILL_ID, "Final QC", false],
        [POLISHING_SKILL_ID, "Polishing", false],
        [PLATING_SKILL_ID, "Plating", false],
        [PRINTING_SKILL_ID, "Printing", false],
        [ASSEMBLY_SKILL_ID, "Assembly", false],
        [RESIN_SKILL_ID, "Resin handling", false],
        [ENGRAVING_SKILL_ID, "Engraving", true],
      ] as const
    ).map(([id, name, archived]): [string, SkillRecord] => [id, { id, name, archived, created_at: "2026-02-10T09:00:00.000Z" }]),
  );

  const day = today();
  const person = (
    id: string,
    name: string,
    email: string,
    created: string,
    roleIds: string[],
    held: [string, string | null][],
    status: PersonRecord["status"] = "active",
  ): [string, PersonRecord] => [
    id,
    { id, name, email, status, created_at: created, roleIds, skills: held.map(([skill_id, expires_on]) => ({ skill_id, expires_on })) },
  ];

  const people = new Map<string, PersonRecord>([
    person(STAFF.id, STAFF.name, STAFF.email, "2026-01-05T09:00:00.000Z", [OWNER_ROLE_ID], []),
    person(DREN_ID, "Dren Krasniqi", "dren@demo.example.test", "2026-11-12T09:30:00.000Z", [LEAD_ROLE_ID], [
      [CASTING_SKILL_ID, "2027-03-03"],
      [FINAL_QC_SKILL_ID, null],
      [POLISHING_SKILL_ID, addDays(day, 6)],
    ]),
    person(BEKIM_ID, "Bekim Gashi-Rexhepi Shala", "bekim.gashi.rexhepi@demo.example.test", "2026-10-20T08:15:00.000Z", [MEMBER_ROLE_ID, SALES_ROLE_ID], [
      [CASTING_SKILL_ID, addDays(day, 20)],
      [ENGRAVING_SKILL_ID, null],
      [FINAL_QC_SKILL_ID, addDays(day, -3)],
      [PRINTING_SKILL_ID, null],
    ]),
    person(ERA_ID, "Era Morina", "era@demo.example.test", "2026-09-14T10:00:00.000Z", [MEMBER_ROLE_ID], [
      [CASTING_SKILL_ID, null],
      [FINAL_QC_SKILL_ID, null],
      [PLATING_SKILL_ID, null],
      [POLISHING_SKILL_ID, null],
    ]),
    person(ARTA_ID, "Arta Leka", "arta@demo.example.test", "2026-08-03T11:20:00.000Z", [SALES_ROLE_ID], [
      [CASTING_SKILL_ID, null],
      [PLATING_SKILL_ID, null],
      [POLISHING_SKILL_ID, null],
      [PRINTING_SKILL_ID, null],
    ]),
    person(LIRA_ID, "Lira Hoxha", "lira@demo.example.test", "2026-06-22T07:45:00.000Z", [ACCOUNTANT_ROLE_ID], [
      [ENGRAVING_SKILL_ID, null],
      [RESIN_SKILL_ID, null],
    ]),
    // Deactivated: counts for no role and no skill, but keeps both.
    person(GRANIT_ID, "Granit Thaqi", "granit@demo.example.test", "2026-05-11T13:00:00.000Z", [MEMBER_ROLE_ID], [
      [CASTING_SKILL_ID, null],
      [FINAL_QC_SKILL_ID, null],
    ], "deactivated"),
  ]);

  const dana = { id: STAFF.id, name: STAFF.name };
  const dren = { id: DREN_ID, name: "Dren Krasniqi" };
  const endOfToday = Date.parse(`${day}T23:59:59.000Z`);
  const invitations: InvitationRecord[] = [
    {
      id: uuid("1b111111", 1),
      email: INVITED_EMAILS.failed,
      role_id: LEAD_ROLE_ID,
      invited_by: dana,
      created_at: stamp(now()),
      expires_at: stamp(now() + INVITATION_MS),
      email_status: "failed",
      cancelled: false,
    },
    {
      id: uuid("1b111111", 2),
      email: INVITED_EMAILS.sent,
      role_id: SALES_ROLE_ID,
      invited_by: dana,
      created_at: stamp(now() - 2 * DAY_MS),
      expires_at: stamp(now() + 5 * DAY_MS),
      email_status: "sent",
      cancelled: false,
    },
    {
      id: uuid("1b111111", 3),
      email: INVITED_EMAILS.endsToday,
      role_id: MEMBER_ROLE_ID,
      invited_by: dren,
      created_at: stamp(endOfToday - INVITATION_MS),
      expires_at: stamp(endOfToday),
      email_status: "sent",
      cancelled: false,
    },
    {
      id: uuid("1b111111", 4),
      email: INVITED_EMAILS.expired,
      role_id: SALES_ROLE_ID,
      invited_by: dana,
      created_at: stamp(now() - 10 * DAY_MS),
      expires_at: stamp(now() - 3 * DAY_MS),
      email_status: "sent",
      cancelled: false,
    },
  ];

  const inviteKeys = new Map<string, { input: string; body: StaffInvitation }>();
  const roleKeys = new Map<string, { input: string; body: Role }>();
  const skillKeys = new Map<string, { input: string; body: Skill }>();
  /** Roles deleted so far, so a fake account that held one stops naming it. */
  const deletedRoles = new Set<string>();
  let emailStatus: EmailStatus = "sent";

  const isOwnerRole = (role: RoleRecord) => role.is_system && role.name === "owner";
  const rolesOf = (record: PersonRecord) => record.roleIds.flatMap((id) => roles.get(id) ?? []);
  const holdsOwner = (record: PersonRecord) => rolesOf(record).some(isOwnerRole);
  const permissionsOf = (record: PersonRecord) => [...new Set(rolesOf(record).flatMap((role) => role.permissions))].sort();
  const callerIsOwner = (caller: PeopleCaller) => {
    const record = people.get(caller.id);
    return record ? holdsOwner(record) : caller.isOwner === true;
  };
  /** A change that leaves no active owner would lock the workspace out (`users.service.ts:27-34`). */
  const ownerRemains = () => [...people.values()].some((record) => record.status === "active" && holdsOwner(record));

  /** `assertMayGrantPermissions` (`grants.ts:35-48`): an owner may give anything, anyone else only permissions they hold. */
  function mayGrant(caller: PeopleCaller, wanted: Iterable<string>): Answer<never> | null {
    if (callerIsOwner(caller)) return null;
    const held = new Set(caller.permissions);
    const missing = [...new Set(wanted)].filter((permission) => !held.has(permission)).sort();
    return missing.length > 0 ? failure(403, EXCEEDS_OWN_PERMISSIONS, "exceeds_own_permissions", { permissions: missing }) : null;
  }

  /** `assertMayChangeRoles` (`grants.ts:54-65`): only an owner touches the owner role; every other role needs each of its permissions. */
  function mayChangeRoles(caller: PeopleCaller, changed: readonly RoleRecord[]): Answer<never> | null {
    if (!callerIsOwner(caller) && changed.some(isOwnerRole)) return failure(403, OWNER_ONLY, "owner_only");
    return mayGrant(caller, changed.flatMap((role) => role.permissions));
  }

  /** `assertMayManagePerson` (`grants.ts:68-83`): not an owner unless the caller is one, not someone holding more. */
  function mayManage(caller: PeopleCaller, target: PersonRecord): Answer<never> | null {
    if (callerIsOwner(caller)) return null;
    if (holdsOwner(target)) return failure(403, OWNER_ONLY, "owner_only");
    const held = new Set(caller.permissions);
    const missing = permissionsOf(target).filter((permission) => !held.has(permission));
    return missing.length > 0 ? failure(403, PERSON_HOLDS_MORE, "person_holds_more", { permissions: missing }) : null;
  }

  const emailsOfStaff = () =>
    new Map<string, { id: string; name: string; status: string }>([
      ...directory.filter((entry) => entry.kind === "staff").map((entry): [string, { id: string; name: string; status: string }] => [
        entry.email.toLowerCase(),
        { id: entry.id, name: entry.name, status: "active" },
      ]),
      ...[...people.values()].map((record): [string, { id: string; name: string; status: string }] => [
        record.email.toLowerCase(),
        { id: record.id, name: record.name, status: record.status },
      ]),
    ]);

  function heldSkills(record: PersonRecord): UserSkill[] {
    const dayNow = today();
    return record.skills
      .flatMap((held) => {
        const skill = skills.get(held.skill_id);
        return skill ? [{ skill, held }] : [];
      })
      .sort((a, b) => a.skill.name.localeCompare(b.skill.name) || a.skill.id.localeCompare(b.skill.id))
      .map(({ skill, held }) => ({
        skill: { id: skill.id, name: skill.name },
        expires_on: held.expires_on,
        expired: held.expires_on !== null && held.expires_on < dayNow,
        archived: skill.archived,
      }));
  }

  function userView(record: PersonRecord): StaffUser {
    return {
      id: record.id,
      email: record.email,
      name: record.name,
      status: record.status,
      locale: "en",
      created_at: record.created_at,
      roles: sortedNames(rolesOf(record).map((role) => ({ id: role.id, name: role.name, is_system: role.is_system }))),
      skills: heldSkills(record).map((held) => ({
        id: held.skill.id,
        name: held.skill.name,
        expires_on: held.expires_on,
        expired: held.expired,
        archived: held.archived,
      })),
    };
  }

  /** An invitation can still be accepted: not cancelled and not past its end. */
  const isWaiting = (invitation: InvitationRecord) => !invitation.cancelled && Date.parse(invitation.expires_at) > now();

  function invitationView(invitation: InvitationRecord): StaffInvitation {
    const role = roles.get(invitation.role_id);
    return {
      id: invitation.id,
      email: invitation.email,
      role: { id: invitation.role_id, name: role?.name ?? "", is_system: role?.is_system ?? false },
      invited_by: invitation.invited_by ? { ...invitation.invited_by } : null,
      status: isWaiting(invitation) ? "waiting" : "expired",
      created_at: invitation.created_at,
      expires_at: invitation.expires_at,
      email_status: invitation.email_status,
    };
  }

  /** Paging as erp-api's `paginationQuerySchema` does (`page.ts:5-8`), with the keys the route knows; the cursor is a position, opaque to callers. */
  function readPaging(query: Query, allowed: readonly string[], errors: FieldError[]): { limit: number; offset: number } {
    for (const key of Object.keys(query)) {
      if (query[key] !== undefined && !allowed.includes(key)) errors.push({ path: key, message: `Unrecognized key: "${key}"` });
    }
    const limit = query.limit === undefined ? 50 : Number(query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) errors.push({ path: "limit", message: "must be 1 to 200" });
    const offset = query.cursor === undefined ? 0 : Number(query.cursor);
    if (!Number.isInteger(offset) || offset < 0) errors.push({ path: "cursor", message: "Invalid cursor" });
    return { limit, offset };
  }

  const pageOf = <T>(all: T[], offset: number, limit: number): Page<T> => ({
    data: structuredClone(all.slice(offset, offset + limit)),
    next_cursor: offset + limit < all.length ? String(offset + limit) : null,
  });

  const newestFirst = <T extends { created_at: string; id: string }>(items: T[]): T[] =>
    items.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));

  function skillView(skill: SkillRecord): Skill {
    const dayNow = today();
    const soon = addDays(dayNow, SOON_DAYS);
    const held = [...people.values()]
      .filter((record) => record.status === "active")
      .flatMap((record) => record.skills.filter((entry) => entry.skill_id === skill.id));
    return {
      id: skill.id,
      name: skill.name,
      archived: skill.archived,
      created_at: skill.created_at,
      holders_count: held.filter((entry) => entry.expires_on === null || entry.expires_on >= dayNow).length,
      expiring_soon_count: held.filter((entry) => entry.expires_on !== null && entry.expires_on >= dayNow && entry.expires_on <= soon).length,
      expired_count: held.filter((entry) => entry.expires_on !== null && entry.expires_on < dayNow).length,
      required_by: structuredClone(REQUIRED_BY[skill.id] ?? []),
    };
  }

  /** A role as erp-api answers it: permissions sorted, with how many active people and waiting invitations hold it (`role-response.ts`). */
  function roleView(role: RoleRecord): Role {
    return {
      id: role.id,
      name: role.name,
      is_system: role.is_system,
      permissions: [...role.permissions].sort(),
      members_count: [...people.values()].filter((record) => record.status === "active" && record.roleIds.includes(role.id)).length,
      invitations_count: invitations.filter((invitation) => invitation.role_id === role.id && isWaiting(invitation)).length,
    };
  }

  /** The body's `name`: a string, trimmed, 1 to 50 characters (`roles.controller.ts`). */
  function readRoleName(value: unknown, errors: FieldError[]): string {
    if (typeof value !== "string") {
      errors.push({ path: "name", message: "Invalid input: expected string" });
      return "";
    }
    const name = value.trim();
    if (name.length < 1) errors.push({ path: "name", message: "Too small: expected string to have >=1 characters" });
    if (name.length > 50) errors.push({ path: "name", message: "Too big: expected string to have <=50 characters" });
    return name;
  }

  /** The body's `permissions`: tenant permission keys, none twice. */
  function readRolePermissions(value: unknown, errors: FieldError[]): string[] {
    if (!Array.isArray(value)) {
      errors.push({ path: "permissions", message: "Invalid input: expected array" });
      return [];
    }
    const known = new Set(PERMISSION_CATALOGUE.map((permission) => permission.key));
    if (value.length > known.size) errors.push({ path: "permissions", message: `Too big: expected array to have <=${known.size} items` });
    value.forEach((key, index) => {
      if (typeof key !== "string" || !known.has(key)) errors.push({ path: `permissions.${index}`, message: "Invalid option: expected a tenant permission" });
    });
    if (new Set(value).size !== value.length) errors.push({ path: "permissions", message: "permissions must not repeat" });
    return value as string[];
  }

  /** `editableRole` (`roles.service.ts`): 404 for an unknown role, 409 `system_role` for a built-in one. */
  function editableRole(id: string): Answer<never> | RoleRecord {
    const role = roles.get(id);
    if (!role) return failure(404, "Role not found");
    if (role.is_system) return failure(409, "System roles cannot be changed", "system_role");
    return role;
  }

  /**
   * Role names are unique whatever their case, system roles included: "Sales desk" and "sales desk" clash, as do "owner" and
   * "Owner" (a unique index on `lower(name)`). A role never clashes with itself, so `except` lets a role change only the case
   * of its own name: erp-api's update then touches the same row, and the index is happy.
   */
  const nameTaken = (name: string, except?: string) =>
    [...roles.values()].some((role) => role.id !== except && role.name.toLowerCase() === name.toLowerCase());
  const NAME_TAKEN = (name: string) => failure(409, `A role named ${name} already exists`, "name_taken");

  /** The body's `name` for a skill: a string, trimmed, 1 to 100 characters (`skills.controller.ts`). */
  function readSkillName(value: unknown, errors: FieldError[]): string {
    if (typeof value !== "string") {
      errors.push({ path: "name", message: "Invalid input: expected string" });
      return "";
    }
    const name = value.trim();
    if (name.length < 1) errors.push({ path: "name", message: "Too small: expected string to have >=1 characters" });
    if (name.length > 100) errors.push({ path: "name", message: "Too big: expected string to have <=100 characters" });
    return name;
  }

  /** Skill names are unique whatever their case, archived skills included (`skills.service.ts`). */
  const skillNameTaken = (name: string, except?: string) =>
    [...skills.values()].some((skill) => skill.id !== except && skill.name.toLowerCase() === name.toLowerCase());
  /** erp-api's `nameTaken` (`skills.service.ts`): the same 409 `name_taken` roles give. */
  const SKILL_NAME_TAKEN = (name: string) => failure(409, `A skill named ${name} already exists`, "name_taken");

  return {
    /**
     * A signed-in staff account as erp-api reads it on each request ("Takes effect from the next request",
     * `roles.controller.ts:71`): someone in the people list holds what their roles hold now, so a saved, renamed or
     * deleted role changes their routes and `/me` straight away. The other fake accounts keep their fixed permissions,
     * which tests choose one by one; only their role names follow a rename, and a deleted role drops out.
     */
    signedIn(user: FakeUser): FakeUser {
      if (user.kind !== "staff") return user;
      const record = people.get(user.id);
      if (record) {
        return {
          ...user,
          roles: sortedNames(rolesOf(record).map((role) => ({ id: role.id, name: role.name, is_system: role.is_system }))),
          permissions: permissionsOf(record) as Permission[],
          isOwner: holdsOwner(record),
        };
      }
      return {
        ...user,
        roles: user.roles.flatMap((role) => {
          if (deletedRoles.has(role.id)) return [];
          const live = roles.get(role.id);
          return [live ? { id: live.id, name: live.name, is_system: live.is_system } : role];
        }),
      };
    },

    /**
     * `GET /users` (`users.controller.ts:13-50`): staff, newest first, by status and by a search of name and email.
     * Stricter than erp-api, which drops a key it doesn't know instead of refusing it.
     */
    listUsers(query: Query): Answer<Page<StaffUser>> {
      const errors: FieldError[] = [];
      const { limit, offset } = readPaging(query, LIST_KEYS, errors);
      const status = query.status;
      if (status !== undefined && status !== "active" && status !== "deactivated") errors.push({ path: "status", message: 'Expected "active" or "deactivated"' });
      const q = query.q === undefined ? null : String(query.q).trim();
      if (q !== null && (q.length < 1 || q.length > 100)) errors.push({ path: "q", message: "must be 1 to 100 characters" });
      if (errors.length > 0) return invalid(errors);

      const all = newestFirst(
        [...people.values()].filter(
          (record) =>
            (status === undefined || record.status === status) &&
            (q === null || record.name.toLowerCase().includes(q.toLowerCase()) || record.email.toLowerCase().includes(q.toLowerCase())),
        ),
      ).map(userView);
      return { ok: true, body: pageOf(all, offset, limit) };
    },

    /** `GET /users/{id}` (`users.controller.ts:52-68`): one staff member in the list's shape; 404 for anyone else. */
    getUser(id: string): Answer<StaffUser> {
      if (!UUID.test(id)) return invalid([{ path: "id", message: "Invalid UUID" }]);
      const target = people.get(id);
      return target ? { ok: true, body: userView(target) } : failure(404, "User not found");
    },

    /**
     * `POST /users/{id}/deactivate` (`users.service.ts:129-158`): not yourself, not an owner unless you are one, not
     * someone holding more than you, and never the last active owner. Idempotent.
     */
    deactivate(caller: PeopleCaller, id: string): Answer<null> {
      const target = people.get(id);
      if (!target) return failure(404, "User not found");
      if (id === caller.id) return failure(409, "You can't deactivate yourself", "own_account");
      const refused = mayManage(caller, target);
      if (refused) return refused;
      if (target.status === "deactivated") return { ok: true, body: null };
      target.status = "deactivated";
      if (!ownerRemains()) {
        target.status = "active";
        return failure(409, "A tenant must keep at least one active owner", "last_owner");
      }
      return { ok: true, body: null };
    },

    /** `POST /users/{id}/reactivate` (`users.service.ts:164-197`): the same rules; an active person answers 204 and nothing changes. */
    reactivate(caller: PeopleCaller, id: string): Answer<null> {
      const target = people.get(id);
      if (!target) return failure(404, "User not found");
      const refused = mayManage(caller, target);
      if (refused) return refused;
      target.status = "active";
      return { ok: true, body: null };
    },

    /**
     * `PUT /users/{id}/roles` (`users.service.ts:202-262`): the person's roles as a whole, 1 to 20 without repeats. Roles
     * the change adds or removes must pass `mayChangeRoles`; the last active owner keeps Owner.
     */
    setRoles(caller: PeopleCaller, id: string, roleIds: readonly string[]): Answer<{ role_ids: string[] }> {
      const errors: FieldError[] = [];
      if (!Array.isArray(roleIds)) return invalid([{ path: "role_ids", message: "Expected an array" }]);
      if (roleIds.length < 1) errors.push({ path: "role_ids", message: "Too small: expected array to have >=1 items" });
      if (roleIds.length > 20) errors.push({ path: "role_ids", message: "Too big: expected array to have <=20 items" });
      roleIds.forEach((roleId, index) => {
        if (typeof roleId !== "string" || !UUID.test(roleId)) errors.push({ path: `role_ids.${index}`, message: "Invalid UUID" });
      });
      if (new Set(roleIds).size !== roleIds.length) errors.push({ path: "role_ids", message: "role_ids must not repeat" });
      if (errors.length > 0) return invalid(errors);

      const target = people.get(id);
      if (!target) return failure(404, "User not found");
      if (roleIds.some((roleId) => !roles.has(roleId))) return failure(404, "Role not found");

      const before = [...target.roleIds];
      const added = roleIds.filter((roleId) => !before.includes(roleId));
      const removed = before.filter((roleId) => !roleIds.includes(roleId));
      const changed = [...added, ...removed].flatMap((roleId) => roles.get(roleId) ?? []);
      const refused = mayChangeRoles(caller, changed);
      if (refused) return refused;

      target.roleIds = [...roleIds];
      if (!ownerRemains()) {
        target.roleIds = before;
        return failure(409, "A tenant must keep at least one active owner", "last_owner");
      }
      return { ok: true, body: { role_ids: [...roleIds].sort() } };
    },

    /** `GET /users/{id}/skills` (`skills.service.ts:178-183`). */
    userSkills(id: string): Answer<{ data: UserSkill[] }> {
      const target = people.get(id);
      return target ? { ok: true, body: { data: heldSkills(target) } } : failure(404, "User not found");
    },

    /**
     * `PUT /users/{id}/skills` (`skills.controller.ts:113-132`, `skills.service.ts:189-234`): the person's skills as a whole.
     * Never your own, an owner included (403 `own_skills`). A skill that is new to them or has a new last day must be in the
     * catalogue, not archived and not end before today (400 `expires_in_past`); one sent back unchanged is kept, whatever its state.
     */
    setUserSkills(caller: PeopleCaller, id: string, given: SetSkillsBody["skills"]): Answer<{ data: UserSkill[] }> {
      const errors: FieldError[] = [];
      if (!Array.isArray(given)) return invalid([{ path: "skills", message: "Expected an array" }]);
      if (given.length > 100) errors.push({ path: "skills", message: "Too big: expected array to have <=100 items" });
      given.forEach((held, index) => {
        if (typeof held?.skill_id !== "string" || !UUID.test(held.skill_id)) errors.push({ path: `skills.${index}.skill_id`, message: "Invalid UUID" });
        if (held?.expires_on !== null && !isDay(held?.expires_on)) errors.push({ path: `skills.${index}.expires_on`, message: "Invalid ISO date" });
      });
      if (new Set(given.map((held) => held?.skill_id)).size !== given.length) errors.push({ path: "skills", message: "skill_id must not repeat" });
      if (errors.length > 0) return invalid(errors);

      if (caller.id === id) return failure(403, "You can't change your own skills", "own_skills");
      const target = people.get(id);
      if (!target) return failure(404, "User not found");

      const current = new Map(target.skills.map((held) => [held.skill_id, held.expires_on]));
      const isChanged = (held: SetSkillsBody["skills"][number]) => !current.has(held.skill_id) || current.get(held.skill_id) !== held.expires_on;
      const changed = given.filter(isChanged);
      if (changed.some((held) => !skills.get(held.skill_id) || skills.get(held.skill_id)?.archived)) {
        return badRequest("Only skills in the catalogue that are not archived can be given");
      }
      // Each past day is named by its place in the request, and the first one's skill (`skills.service.ts:43-64`).
      const dayNow = today();
      const past = given.flatMap((held, index) => (held.expires_on !== null && held.expires_on < dayNow && isChanged(held) ? [{ index, skill_id: held.skill_id }] : []));
      if (past.length > 0) {
        const message = "A skill's last day can't be in the past";
        return {
          ok: false,
          status: 400,
          detail: message,
          code: "expires_in_past",
          errors: past.map(({ index }) => ({ path: `skills.${index}.expires_on`, message })),
          extensions: { skill_id: past[0]!.skill_id },
        };
      }
      target.skills = given.map((held) => ({ skill_id: held.skill_id, expires_on: held.expires_on }));
      return { ok: true, body: { data: heldSkills(target) } };
    },

    /**
     * `GET /users/invitations` (`invitations.controller.ts:17-63`, `invitations.service.ts:138-201`): the newest invitation of each
     * email, waiting or expired, never one that was cancelled or whose email now belongs to staff; newest first.
     */
    listInvitations(query: Query): Answer<Page<StaffInvitation>> {
      const errors: FieldError[] = [];
      const { limit, offset } = readPaging(query, INVITATION_LIST_KEYS, errors);
      const status = query.status;
      if (status !== undefined && status !== "waiting" && status !== "expired") errors.push({ path: "status", message: 'Expected "waiting" or "expired"' });
      if (errors.length > 0) return invalid(errors);

      const newest = new Map<string, InvitationRecord>();
      for (const invitation of invitations) {
        const seen = newest.get(invitation.email);
        if (!seen || invitation.created_at >= seen.created_at) newest.set(invitation.email, invitation);
      }
      const staff = emailsOfStaff();
      // Newest first; two made in the same instant keep the order they were made in, as ids ordered by time do in erp-api.
      const all = [...newest.values()]
        .filter((invitation) => !invitation.cancelled && !staff.has(invitation.email))
        .filter((invitation) => status === undefined || (status === "waiting") === isWaiting(invitation))
        .sort((a, b) => b.created_at.localeCompare(a.created_at) || invitations.indexOf(b) - invitations.indexOf(a))
        .map(invitationView);
      return { ok: true, body: pageOf(all, offset, limit) };
    },

    /**
     * `POST /users/invitations` (`invitations.service.ts:40-131`): the role must exist, the caller may give it and each role of
     * the waiting invitation it replaces, and the email must not belong to anyone. A second invitation replaces the first.
     * The same key and body replays the first answer.
     */
    invite(caller: PeopleCaller, body: InviteBody, key: string | null = null): Answer<StaffInvitation> {
      const input = JSON.stringify(body);
      const seen = key ? inviteKeys.get(key) : undefined;
      if (seen) {
        return seen.input === input
          ? { ok: true, body: structuredClone(seen.body) }
          : { ok: false, status: 409, code: "idempotency_key_reused", detail: "Idempotency key reused with a different request" };
      }
      const errors: FieldError[] = [];
      const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
      if (!EMAIL.test(email) || email.length > 320) errors.push({ path: "email", message: "Invalid email address" });
      if (typeof body?.role_id !== "string" || !UUID.test(body.role_id)) errors.push({ path: "role_id", message: "Invalid UUID" });
      if (errors.length > 0) return invalid(errors);

      const role = roles.get(body.role_id);
      if (!role) return failure(404, "Role not found");
      const replaced = invitations.filter((invitation) => invitation.email === email && isWaiting(invitation));
      const refused = mayChangeRoles(caller, [role, ...replaced.flatMap((invitation) => roles.get(invitation.role_id) ?? [])]);
      if (refused) return refused;

      const taken = emailsOfStaff().get(email);
      if (taken) return failure(409, "This email already belongs to someone on your team", "email_is_staff", { user: { ...taken } });
      if (directory.some((entry) => entry.email.toLowerCase() === email)) {
        return failure(409, "This email belongs to a customer or partner person and cannot be invited as staff", "email_is_other_kind");
      }

      for (const invitation of replaced) invitation.expires_at = stamp(now());
      const created: InvitationRecord = {
        id: crypto.randomUUID(),
        email,
        role_id: role.id,
        invited_by: { id: caller.id, name: caller.name },
        created_at: stamp(now()),
        expires_at: stamp(now() + INVITATION_MS),
        email_status: emailStatus,
        cancelled: false,
      };
      invitations.push(created);
      const view = invitationView(created);
      if (key) inviteKeys.set(key, { input, body: structuredClone(view) });
      return { ok: true, body: view };
    },

    /**
     * `DELETE /users/invitations/{id}` (`invitations.service.ts:208-250`): cancelling takes the role back, so the role rules
     * apply first, whatever the invitation's state. Idempotent.
     */
    cancelInvitation(caller: PeopleCaller, id: string): Answer<null> {
      const invitation = invitations.find((entry) => entry.id === id);
      if (!invitation) return failure(404, "Invitation not found");
      const refused = mayChangeRoles(caller, [roles.get(invitation.role_id)].flatMap((role) => role ?? []));
      if (refused) return refused;
      if (!invitation.cancelled) {
        invitation.cancelled = true;
        if (Date.parse(invitation.expires_at) > now()) invitation.expires_at = stamp(now());
      }
      return { ok: true, body: null };
    },

    /** `GET /roles` (`roles.service.ts:34-43`): by name, with how many active people and waiting invitations hold each. */
    listRoles(): Answer<{ data: Role[] }> {
      const data = sortedNames([...roles.values()].map((role) => ({ ...role }))).map(roleView);
      return { ok: true, body: { data } };
    },

    /**
     * `POST /roles` (`roles.service.ts:44-71`): a custom role with its permissions. Unless the caller is an owner, each
     * permission must be one they hold; a name another role has is 409 `name_taken`.
     */
    createRole(caller: PeopleCaller, body: { name: unknown; permissions: unknown }, key: string | null = null): Answer<Role> {
      const input = JSON.stringify(body);
      const seen = key ? roleKeys.get(key) : undefined;
      if (seen) {
        return seen.input === input
          ? { ok: true, body: structuredClone(seen.body) }
          : { ok: false, status: 409, code: "idempotency_key_reused", detail: "Idempotency key reused with a different request" };
      }
      const errors: FieldError[] = [];
      const name = readRoleName(body?.name, errors);
      const permissions = readRolePermissions(body?.permissions, errors);
      if (errors.length > 0) return invalid(errors);

      const refused = mayGrant(caller, permissions);
      if (refused) return refused;
      if (nameTaken(name)) return NAME_TAKEN(name);
      const role: RoleRecord = { id: crypto.randomUUID(), name, is_system: false, permissions: [...permissions].sort() };
      roles.set(role.id, role);
      const view = roleView(role);
      if (key) roleKeys.set(key, { input, body: structuredClone(view) });
      return { ok: true, body: view };
    },

    /**
     * `PUT /roles/{id}/permissions` (`roles.service.ts:73-102`): the role's permissions as a whole. Not a built-in role; unless
     * the caller is an owner, each permission added or removed must be one they hold.
     */
    setRolePermissions(caller: PeopleCaller, id: string, permissions: unknown): Answer<Role> {
      const errors: FieldError[] = [];
      if (!UUID.test(id)) errors.push({ path: "id", message: "Invalid UUID" });
      const wanted = readRolePermissions(permissions, errors);
      if (errors.length > 0) return invalid(errors);

      const role = editableRole(id);
      if ("ok" in role) return role;
      const before = new Set(role.permissions);
      const after = new Set(wanted);
      const refused = mayGrant(caller, [...wanted.filter((key) => !before.has(key)), ...role.permissions.filter((key) => !after.has(key))]);
      if (refused) return refused;
      role.permissions = [...wanted].sort();
      return { ok: true, body: roleView(role) };
    },

    /** `PATCH /roles/{id}` (`roles.service.ts:105-132`): a new name; another role's name, in any case, is 409 `name_taken`; the role's own name changes nothing, and its own name in another case is a rename. */
    renameRole(_caller: PeopleCaller, id: string, name: unknown): Answer<Role> {
      const errors: FieldError[] = [];
      if (!UUID.test(id)) errors.push({ path: "id", message: "Invalid UUID" });
      const next = readRoleName(name, errors);
      if (errors.length > 0) return invalid(errors);

      const role = editableRole(id);
      if ("ok" in role) return role;
      if (role.name !== next) {
        if (nameTaken(next, role.id)) return NAME_TAKEN(next);
        role.name = next;
      }
      return { ok: true, body: roleView(role) };
    },

    /**
     * `DELETE /roles/{id}` (`roles.service.ts:134-181`): not a built-in role; unless the caller is an owner, they must hold each
     * of its permissions; nobody, active or deactivated, may be left with no role (409 `only_role`, naming them). The role,
     * its assignments and its invitations go.
     */
    deleteRole(caller: PeopleCaller, id: string): Answer<null> {
      if (!UUID.test(id)) return invalid([{ path: "id", message: "Invalid UUID" }]);
      const role = editableRole(id);
      if ("ok" in role) return role;
      const refused = mayGrant(caller, role.permissions);
      if (refused) return refused;

      const holders = [...people.values()].filter((record) => record.roleIds.includes(id));
      const stranded = holders.filter((record) => record.roleIds.length === 1);
      if (stranded.length > 0) {
        return failure(409, "Some people have no other role. Give them another role first", "only_role", {
          people: sortedNames(stranded.map((record) => ({ id: record.id, name: record.name, status: record.status }))),
        });
      }
      for (const record of holders) record.roleIds = record.roleIds.filter((roleId) => roleId !== id);
      for (let index = invitations.length - 1; index >= 0; index--) {
        if (invitations[index]!.role_id === id) invitations.splice(index, 1);
      }
      roles.delete(id);
      deletedRoles.add(id);
      return { ok: true, body: null };
    },

    /** `GET /permissions` (`permissions.controller.ts`): every tenant permission in words, in display order. */
    permissions(): Answer<{ data: typeof PERMISSION_CATALOGUE }> {
      return { ok: true, body: { data: structuredClone(PERMISSION_CATALOGUE) } };
    },

    /** `GET /skills`'s query (`skills.controller.ts:14-16`): `include_archived` of `true` or `false`. */
    skillsQuery(query: Query): Answer<{ includeArchived: boolean }> {
      const errors: FieldError[] = [];
      for (const key of Object.keys(query)) {
        if (query[key] !== undefined && key !== "include_archived") errors.push({ path: key, message: `Unrecognized key: "${key}"` });
      }
      const given = query.include_archived;
      if (given !== undefined && given !== "true" && given !== "false") errors.push({ path: "include_archived", message: 'Expected "true" or "false"' });
      return errors.length > 0 ? invalid(errors) : { ok: true, body: { includeArchived: given === "true" } };
    },

    /** `GET /skills` (`skills.service.ts:62-75`): by name, leaving archived ones out unless asked; the counts count active staff only. */
    listSkills(includeArchived: boolean): Answer<{ data: Skill[] }> {
      const data = sortedNames([...skills.values()].filter((skill) => includeArchived || !skill.archived)).map(skillView);
      return { ok: true, body: { data } };
    },

    /**
     * `POST /skills` (`skills.controller.ts`, `skills.service.ts`): a skill with a name of 1 to 100 characters, no one holding
     * it and no step requiring it. A name any skill has, archived or not and in any case, is 409 `name_taken`. The same
     * key and body replays the first answer.
     */
    createSkill(_caller: PeopleCaller, body: { name: unknown }, key: string | null = null): Answer<Skill> {
      const input = JSON.stringify(body);
      const seen = key ? skillKeys.get(key) : undefined;
      if (seen) {
        return seen.input === input
          ? { ok: true, body: structuredClone(seen.body) }
          : { ok: false, status: 409, code: "idempotency_key_reused", detail: "Idempotency key reused with a different request" };
      }
      const errors: FieldError[] = [];
      const name = readSkillName(body?.name, errors);
      if (errors.length > 0) return invalid(errors);
      if (skillNameTaken(name)) return SKILL_NAME_TAKEN(name);

      const skill: SkillRecord = { id: crypto.randomUUID(), name, archived: false, created_at: stamp(now()) };
      skills.set(skill.id, skill);
      const view = skillView(skill);
      if (key) skillKeys.set(key, { input, body: structuredClone(view) });
      return { ok: true, body: view };
    },

    /**
     * `PATCH /skills/{id}` (`skills.controller.ts`, `skills.service.ts`): a new name, archived or restored, or both; at least one.
     * Another skill's name in any case is 409 `name_taken`; the skill's own name changes nothing.
     */
    updateSkill(_caller: PeopleCaller, id: string, body: { name?: unknown; archived?: unknown }): Answer<Skill> {
      const errors: FieldError[] = [];
      if (!UUID.test(id)) errors.push({ path: "id", message: "Invalid UUID" });
      const name = body?.name === undefined ? undefined : readSkillName(body.name, errors);
      if (body?.archived !== undefined && typeof body.archived !== "boolean") errors.push({ path: "archived", message: "Invalid input: expected boolean" });
      if (body?.name === undefined && body?.archived === undefined) errors.push({ path: "", message: "Give name, archived or both" });
      if (errors.length > 0) return invalid(errors);

      const skill = skills.get(id);
      if (!skill) return failure(404, "Skill not found");
      if (name !== undefined && name !== skill.name) {
        if (skillNameTaken(name, skill.id)) return SKILL_NAME_TAKEN(name);
        skill.name = name;
      }
      if (typeof body.archived === "boolean") skill.archived = body.archived;
      return { ok: true, body: skillView(skill) };
    },

    /** What the next invitations' emails turn out as (`email_status`); "sent" until a test says otherwise. */
    setInvitationEmail(status: EmailStatus): void {
      emailStatus = status;
    },
  };
}

export type PeopleStore = ReturnType<typeof createPeopleStore>;
