"use client";

import { Lock } from "lucide-react";
import { useRef, type ReactNode } from "react";

import { LoadFailure } from "@/components/data/load-failure";
import { useMe } from "@/components/session/session-gate";
import type { PermissionInfo } from "@/lib/api/schema-types";
import { permissionGrantable } from "@/lib/settings/grants";
import { useIsOwner, usePermissions } from "@/lib/settings/queries";
import { useMediaQuery } from "@/lib/use-media-query";

import { SidePanelBody } from "../side-panel";

import { AreaJump, useAreaInView } from "./area-jump";
import { areasOf, PermissionChecklist } from "./permission-checklist";

/** "Built in" with a lock, after a built-in role's name. */
export function BuiltIn() {
  return (
    <span className="ml-2 inline-flex items-center gap-1 align-middle text-caption font-normal tracking-normal whitespace-nowrap text-ink-2">
      <Lock aria-hidden className="size-3.5" />
      Built in
    </span>
  );
}

/** The panel's heading and the line under it: a role's name and how much it allows, or "New role". */
export function RoleHeading({ children, meta }: { children: ReactNode; meta: ReactNode }) {
  return (
    <div className="min-w-0 flex-1">
      <h2 className="text-lg font-semibold tracking-[-0.4px] text-ink [overflow-wrap:anywhere] md:text-xl">{children}</h2>
      <p className="mt-1 text-caption text-ink-2 md:text-sm">{meta}</p>
    </div>
  );
}

/** Whether the signed-in person may tick a permission: an owner any, anyone else only what they hold. */
export function useGrantablePermission(): (key: string) => boolean {
  const me = useMe().data;
  const owner = useIsOwner();
  return (key) => (me ? permissionGrantable(key, me, owner) : false);
}

interface ChecklistBodyProps {
  catalogue: PermissionInfo[];
  ticked: ReadonlySet<string>;
  /** Absent, the list is read only. */
  onToggle?: (key: string) => void;
  /** While saving: nothing can be ticked. */
  disabled?: boolean;
}

/**
 * The permissions in the panel's scrolling body, once `GET /permissions` is read: grey rows while it loads, its
 * own failure with Try again, then `children` with the catalogue (a `PermissionsBody`).
 */
export function WithCatalogue({ children }: { children: (catalogue: PermissionInfo[]) => ReactNode }) {
  const catalogue = usePermissions(true);
  if (catalogue.isPending) {
    return (
      <SidePanelBody className="pt-4">
        <div role="status" aria-label="Loading permissions" className="flex flex-col gap-2">
          {[0, 1, 2, 3, 4].map((n) => (
            <div key={n} aria-hidden className="h-12 animate-pulse rounded-xl bg-ground motion-reduce:animate-none" />
          ))}
        </div>
      </SidePanelBody>
    );
  }
  if (!catalogue.data) {
    return (
      <SidePanelBody className="pt-4">
        <LoadFailure error={catalogue.error} fallback="Permissions couldn't be loaded." onRetry={() => void catalogue.refetch()} />
      </SidePanelBody>
    );
  }
  return <>{children(catalogue.data)}</>;
}

/**
 * The checklist in the panel's body: every area open with the area row from 768px, folded on a phone. The two
 * are separate components, so crossing 768px starts the area row afresh on the list now shown. Editable when
 * `onToggle` is given: a permission the signed-in person can't give is greyed with the reason.
 */
export function PermissionsBody(props: ChecklistBodyProps) {
  const wide = useMediaQuery("(min-width: 768px)");
  const grantable = useGrantablePermission();
  const all = { ...props, grantable };
  return wide ? <OpenChecklist {...all} /> : <FoldedChecklist {...all} />;
}

type BodyProps = ChecklistBodyProps & { grantable: (key: string) => boolean };

function OpenChecklist(props: BodyProps) {
  const list = useRef<HTMLDivElement>(null);
  const areas = areasOf(props.catalogue);
  const jump = useAreaInView(
    list,
    areas.map((area) => area.key),
  );
  return (
    <>
      <AreaJump areas={areas} current={jump.current} onPick={jump.pick} />
      <SidePanelBody className="pt-0.5">
        <div ref={list}>
          <PermissionChecklist {...props} layout="open" />
        </div>
      </SidePanelBody>
    </>
  );
}

function FoldedChecklist(props: BodyProps) {
  return (
    <SidePanelBody className="pt-1">
      <PermissionChecklist {...props} layout="fold" />
    </SidePanelBody>
  );
}
