"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { CustomerInitials } from "@/components/orders/customer-initials";
import { useMe } from "@/components/session/session-gate";
import { Button } from "@/components/ui/button";
import type { StaffUser } from "@/lib/api/schema-types";
import { can } from "@/lib/auth/permissions";
import { useFormat } from "@/lib/format/use-format";
import { workspaceToday } from "@/lib/orders/labels";
import { isOwnerRole } from "@/lib/settings/grants";
import { heldSkillText } from "@/lib/settings/labels";
import { useIsOwner, useRoles } from "@/lib/settings/queries";

import { SidePanel, SidePanelBody, SidePanelHead } from "../side-panel";
import { useLeaveGuard } from "../unsaved-dialog";

import { ChangeRoles } from "./change-roles";
import { ChangeSkills } from "./change-skills";
import { PersonStatusAction } from "./deactivate-dialog";
import { ONLY_OWNER, OWN_SKILLS } from "./refusal";
import { isOwner, PersonStatus, RoleChip, SkillFlag } from "./users-table";

type Editing = "roles" | "skills";

/**
 * One person, in the narrow side panel over the Users list: who they are, Status and Joined, their roles and
 * their skills with each one's last day. `user` is null while nobody is open; the last person stays shown
 * while the panel slides away.
 *
 * What the signed-in person may do hangs on it: Change roles (`role.assign` and `role.read`) and Change skills
 * (`role.assign`, never on your own panel) replace the panel's inside until Back or Save; Deactivate or
 * Reactivate (`user.deactivate`, never yourself, and on an owner only for an owner) sit at its foot. `onChange` hands back the person as a save
 * left them, so the panel stays right when they leave the list's view.
 */
export function PersonPanel({ user, onClose, onChange }: { user: StaffUser | null; onClose: () => void; onChange: (user: StaffUser) => void }) {
  const [shown, setShown] = useState(user);
  if (user && user !== shown) setShown(user);
  const person = user ?? shown;
  const me = useMe().data;
  // Which editor is open, and for whom: another row shows that person's details.
  const [editing, setEditing] = useState<{ id: string; what: Editing } | null>(null);
  // The Change button to focus when an editor closes, since the editor's Back is gone.
  const [returnTo, setReturnTo] = useState<Editing | null>(null);
  // Another person shows their details: an editor left open for someone else doesn't come back with them.
  if (user && editing && editing.id !== user.id) setEditing(null);
  const mode = person && editing?.id === person.id ? editing.what : null;
  const own = me?.user.id === person?.id;
  // Back, Esc and Close with changes in Change roles or Change skills ask first ("Leave without saving?").
  const { leave } = useLeaveGuard();

  const back = () => {
    setReturnTo(mode);
    setEditing(null);
  };
  const saved = (next: StaffUser) => {
    back();
    onChange(next);
  };
  const close = () =>
    leave(() => {
      setEditing(null);
      setReturnTo(null);
      onClose();
    });

  const mayAssign = can(me, "role.assign");
  const iAmOwner = useIsOwner();
  // Only an owner may deactivate or reactivate an owner (erp-api's 403 `owner_only`), so nobody else sees it.
  const mayDeactivate = can(me, "user.deactivate") && !own && !(person && isOwner(person) && !iAmOwner);
  const name = person?.name ?? "";
  const label = mode === "roles" ? `Change ${name}'s roles` : mode === "skills" ? `Change ${name}'s skills` : name;

  return (
    <SidePanel
      open={user !== null}
      width="narrow"
      label={label}
      onClose={close}
      footer={person && !mode && mayDeactivate ? <PersonStatusAction key={person.id} user={person} onChange={onChange} /> : undefined}
    >
      {person &&
        (mode === "roles" ? (
          <ChangeRoles user={person} own={own} onBack={() => leave(back)} onSaved={saved} />
        ) : mode === "skills" ? (
          <ChangeSkills user={person} onBack={() => leave(back)} onSaved={saved} />
        ) : (
          <PersonDetails
            user={person}
            own={own}
            mayChangeRoles={mayAssign && can(me, "role.read")}
            mayChangeSkills={mayAssign && !own}
            mayReadRoles={can(me, "role.read")}
            returnTo={returnTo}
            onEdit={(what) => setEditing({ id: person.id, what })}
          />
        ))}
    </SidePanel>
  );
}

function Section({ title, action, children }: { title?: string; action?: ReactNode; children: ReactNode }) {
  if (!title) return <section className="border-b border-line py-4 last:border-b-0">{children}</section>;
  return (
    // From 768px the action sits beside the heading; on a phone it's a full-width row under the section (mock shot 9).
    <section className="flex flex-wrap items-center gap-x-2 border-b border-line py-4 last:border-b-0">
      <h3 className="mb-2.5 min-w-0 flex-1 text-[15px] font-semibold text-ink">{title}</h3>
      {action && <div className="max-md:order-last max-md:mt-3 max-md:basis-full md:mb-2.5">{action}</div>}
      <div className="basis-full">{children}</div>
    </section>
  );
}

function ChangeButton({ label, onClick, buttonRef }: { label: string; onClick: () => void; buttonRef: RefObject<HTMLButtonElement | null> }) {
  return (
    <Button ref={buttonRef} variant="secondary" onClick={onClick} className="h-9 px-3 max-md:h-11 max-md:w-full pointer-coarse:h-11">
      {label}
    </Button>
  );
}

/** The panel when it shows the person: head, then Status and Joined, Roles and Skills. */
function PersonDetails({
  user,
  own,
  mayChangeRoles,
  mayChangeSkills,
  mayReadRoles,
  returnTo,
  onEdit,
}: {
  user: StaffUser;
  own: boolean;
  mayChangeRoles: boolean;
  mayChangeSkills: boolean;
  mayReadRoles: boolean;
  returnTo: Editing | null;
  onEdit: (what: Editing) => void;
}) {
  const format = useFormat();
  const today = workspaceToday(format.timeZone);
  const rolesButton = useRef<HTMLButtonElement>(null);
  const skillsButton = useRef<HTMLButtonElement>(null);
  const ownOwner = own && isOwner(user);
  // Your own panel as an owner says when nobody else is one; erp-api's counts decide it.
  const roles = useRoles(mayReadRoles && ownOwner);
  const onlyOwner = ownOwner && roles.data?.some((role) => isOwnerRole(role) && role.members_count === 1) === true;

  // Back from Change roles or Change skills: focus goes to the button that opened it. Only when the details
  // come back (they mount again), not when another row is shown.
  const focusFirst = useRef(returnTo);
  useEffect(() => {
    if (focusFirst.current === "roles") rolesButton.current?.focus();
    if (focusFirst.current === "skills") skillsButton.current?.focus();
  }, []);

  return (
    <>
      <SidePanelHead>
        <CustomerInitials customer={user} className="size-10 text-sm md:size-12 md:text-base" />
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-[-0.4px] text-ink [overflow-wrap:anywhere] md:text-xl">
            {user.name}
            {own && <span className="text-[15px] font-normal tracking-normal text-ink-2"> · You</span>}
          </h2>
          <p className="mt-1 text-caption break-all text-ink-2 md:text-sm">{user.email}</p>
        </div>
      </SidePanelHead>
      <SidePanelBody className="pt-0.5">
        <Section>
          <dl className="m-0 grid grid-cols-[110px_1fr] gap-y-2 text-sm">
            <dt className="text-ink-2">Status</dt>
            <dd className="m-0">
              <PersonStatus status={user.status} />
            </dd>
            <dt className="text-ink-2">Joined</dt>
            <dd className="m-0 text-ink">{format.date(user.created_at)}</dd>
          </dl>
        </Section>
        <Section title="Roles" action={mayChangeRoles && <ChangeButton label="Change roles" onClick={() => onEdit("roles")} buttonRef={rolesButton} />}>
          <div>
            {user.roles.map((role) => (
              <RoleChip key={role.id} role={role} />
            ))}
          </div>
          {onlyOwner && <p className="mt-2.5 text-caption text-ink-2">{ONLY_OWNER}</p>}
        </Section>
        <Section title="Skills" action={mayChangeSkills && <ChangeButton label="Change skills" onClick={() => onEdit("skills")} buttonRef={skillsButton} />}>
          <Skills user={user} today={today} />
          {own && <p className="mt-2.5 text-caption text-ink-2">{OWN_SKILLS}</p>}
        </Section>
      </SidePanelBody>
    </>
  );
}

/** Each skill with its last day; an owner's say why they don't matter. */
function Skills({ user, today }: { user: StaffUser; today: string }) {
  if (isOwner(user)) return <p className="text-sm text-ink-2">An owner can work every step, whatever their skills.</p>;
  if (user.skills.length === 0) return <p className="text-sm text-ink-2">None</p>;
  return (
    <ul className="flex flex-col text-sm">
      {user.skills.map((skill) => {
        const said = heldSkillText(skill, today);
        return (
          <li key={skill.id} className="flex justify-between gap-3 py-1.5">
            <span className="min-w-0 text-ink [overflow-wrap:anywhere]">{skill.name}</span>
            {skill.archived ? (
              <span className="shrink-0 text-ink-2">Archived</span>
            ) : said.tone === "plain" ? (
              <span className="shrink-0 text-ink-2">{said.text}</span>
            ) : (
              <SkillFlag text={said.text} tone={said.tone} />
            )}
          </li>
        );
      })}
    </ul>
  );
}
