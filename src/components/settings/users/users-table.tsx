"use client";

import { Clock, TriangleAlert } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";

import { cn } from "cn";

import { CustomerInitials } from "@/components/orders/customer-initials";
import type { HeldSkill, StaffUser } from "@/lib/api/schema-types";
import { isOwnerRole } from "@/lib/settings/grants";
import { heldSkillText, roleName } from "@/lib/settings/labels";

/** An owner can work every step, so their skills don't say what they may do. */
export const isOwner = (user: Pick<StaffUser, "roles">) => user.roles.some(isOwnerRole);

/** A person's status as a dot plus the word: a filled dot for Active, a hollow one for Deactivated. */
export function PersonStatus({ status, className }: { status: StaffUser["status"]; className?: string }) {
  const active = status === "active";
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap text-ink", className)}>
      <span
        aria-hidden
        data-dot={active ? "filled" : "hollow"}
        className={cn("size-2 shrink-0 rounded-full", active ? "bg-ink" : "border-[1.5px] border-ink-2")}
      />
      {active ? "Active" : "Deactivated"}
    </span>
  );
}

/** A role's name in a grey chip. */
export function RoleChip({ role }: { role: StaffUser["roles"][number] }) {
  return <span className="mr-1 mb-0.5 inline-flex items-center rounded-lg bg-ground px-2 py-0.5 text-caption whitespace-nowrap text-ink">{roleName(role)}</span>;
}

/** "Runs out 3 Dec" in warning ink with a clock, "Expired" in late ink with an alert; a plain day says nothing here. */
export function SkillFlag({ text, tone }: { text: string; tone: "warn" | "late" }) {
  const Icon = tone === "warn" ? Clock : TriangleAlert;
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap", tone === "warn" ? "text-warn" : "text-late-ink")}>
      <Icon aria-hidden className="size-3.5" />
      {text}
    </span>
  );
}

type Flag = { text: string; tone: "warn" | "late" };

/** What a held skill says in a list row: nothing for a far or no last day, "runs out 3 Dec" or "Expired". */
function rowFlag(skill: HeldSkill, today: string): Flag | null {
  const said = heldSkillText(skill, today);
  if (said.tone === "plain") return null;
  return said.tone === "late" ? { text: said.text, tone: "late" } : { text: said.text.charAt(0).toLowerCase() + said.text.slice(1), tone: "warn" };
}

/** Skills that count for a step: an archived skill no longer does. */
const liveSkills = (user: StaffUser) => user.skills.filter((skill) => !skill.archived);

/** The Skills column: every skill by name, each running out or expired one saying so after its name. */
function SkillsCell({ user, today }: { user: StaffUser; today: string }) {
  if (isOwner(user)) return <span className="text-ink-2">Every step (owner)</span>;
  const skills = liveSkills(user);
  if (skills.length === 0) return <span className="text-ink-2">None</span>;
  return (
    <span className="text-ink">
      {skills.map((skill, index) => {
        const flag = rowFlag(skill, today);
        return (
          <span key={skill.id}>
            {index > 0 && ", "}
            {skill.name}
            {flag && (
              <>
                {" "}
                <SkillFlag {...flag} />
              </>
            )}
          </span>
        );
      })}
    </span>
  );
}

/** The phone's line under the name: the roles, then the most pressing skill warning, if any. */
function PhoneLine({ user, today }: { user: StaffUser; today: string }) {
  const roles = user.roles.map(roleName).join(", ");
  const flags = isOwner(user) ? [] : liveSkills(user).flatMap((skill) => rowFlag(skill, today) ?? []);
  const flag = flags.find((one) => one.tone === "late") ?? flags[0];
  return (
    <span className="truncate text-caption text-ink-2 md:hidden">
      {roles}
      {flag && (
        <>
          {" · "}
          <span className={flag.tone === "late" ? "text-late-ink" : "text-warn"}>{flag.tone === "late" ? "skill expired" : `skill ${flag.text}`}</span>
        </>
      )}
    </span>
  );
}

function Head({ className, children }: { className?: string; children: ReactNode }) {
  return <th className={cn("px-3 pt-3 pb-2 text-left text-caption font-medium whitespace-nowrap text-ink-2", className)}>{children}</th>;
}

function Cell({ className, children }: { className?: string; children?: ReactNode }) {
  return <td className={cn("border-t border-line px-2.5 py-2.5 align-middle md:px-3", className)}>{children}</td>;
}

/**
 * Staff, one row each. From 1280 px: Person, Roles, Skills and Status; at 768 Skills leaves (it stays in the
 * panel); below that the name with the roles under it, and the status. A row opens the person's panel; the
 * open person's row is lilac. `meId` marks your own row "· You".
 */
export function UsersTable({
  users,
  meId,
  today,
  selectedId,
  onOpen,
  busy,
}: {
  users: StaffUser[];
  meId: string;
  today: string;
  selectedId: string | null;
  onOpen: (user: StaffUser) => void;
  busy: boolean;
}) {
  function open(event: MouseEvent<HTMLTableRowElement>, user: StaffUser) {
    // The name's button handles its own clicks; elsewhere on the row, move focus there too, so Esc on the
    // panel brings it back to this row.
    if ((event.target as HTMLElement).closest("button")) return;
    event.currentTarget.querySelector("button")?.focus();
    onOpen(user);
  }

  return (
    <table aria-busy={busy || undefined} className={cn("w-full border-collapse text-sm transition-opacity", busy && "opacity-60")}>
      <thead className="max-md:sr-only">
        <tr>
          <Head className="md:w-[44%] xl:w-[34%]">Person</Head>
          <Head className="hidden md:table-cell xl:w-[22%]">Roles</Head>
          <Head className="hidden xl:table-cell">Skills</Head>
          <Head className="w-px">Status</Head>
        </tr>
      </thead>
      <tbody>
        {users.map((user) => {
          const selected = user.id === selectedId;
          return (
            <tr
              key={user.id}
              data-selected={selected || undefined}
              onClick={(event) => open(event, user)}
              className={cn(
                "cursor-pointer",
                selected ? "bg-lilac" : "hover:bg-panel-soft has-[button:focus-visible]:bg-panel-soft",
                "has-[button:focus-visible]:outline-2 has-[button:focus-visible]:-outline-offset-2 has-[button:focus-visible]:outline-violet",
              )}
            >
              {/* `w-full max-w-0` on a phone gives the name only the width left over, so a long one is cut, not the table widened. */}
              <Cell className="w-full max-w-0 md:w-auto md:max-w-none">
                {/* The button is the name alone, so what it shows is what it's called (WCAG 2.5.3); the
                    initials, email and phone line sit beside it, and a click anywhere on the row opens too. */}
                <div className="flex w-full min-w-0 items-center gap-2.5 pointer-coarse:min-h-11">
                  <CustomerInitials customer={user} className="size-8 text-xs" />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-semibold text-ink" title={user.name}>
                      <button
                        type="button"
                        aria-haspopup="dialog"
                        aria-expanded={selected}
                        onClick={() => onOpen(user)}
                        className="cursor-pointer text-left font-semibold outline-none"
                      >
                        {user.name}
                      </button>
                      {user.id === meId && <span className="font-normal text-ink-2"> · You</span>}
                    </span>
                    <span className="truncate text-caption text-ink-2 max-md:hidden" title={user.email}>
                      {user.email}
                    </span>
                    <PhoneLine user={user} today={today} />
                  </span>
                </div>
              </Cell>
              <Cell className="hidden md:table-cell">
                {user.roles.map((role) => (
                  <RoleChip key={role.id} role={role} />
                ))}
              </Cell>
              <Cell className="hidden xl:table-cell">
                <SkillsCell user={user} today={today} />
              </Cell>
              <Cell className="align-top max-md:pt-3 md:align-middle">
                <PersonStatus status={user.status} />
              </Cell>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
