"use client";

import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";

import { useMe } from "@/components/session/session-gate";
import { api } from "@/lib/api/client";
import { idempotencyHeader } from "@/lib/api/idempotency";
import { problemFrom } from "@/lib/api/problem";
import type {
  InvitationListQuery,
  InviteBody,
  Permission,
  PermissionInfo,
  Role,
  SetSkillsBody,
  Skill,
  StaffInvitation,
  StaffUser,
  UserListQuery,
  UserSkill,
} from "@/lib/api/schema-types";
import { useApiMutation } from "@/lib/query/use-api-mutation";
import { useCursorList } from "@/lib/query/use-cursor-list";

const PAGE = 50;

export type UsersStatus = "active" | "deactivated" | "all";

/** What the Users tab shows: the search text and which people. `q` is sent only when it has text. */
export interface UsersView {
  q: string;
  status: UsersStatus;
}

export const settingsKeys = {
  all: ["settings"] as const,
  users: (query: UserListQuery) => ["settings", "users", query] as const,
  invitations: (query: InvitationListQuery) => ["settings", "invitations", query] as const,
  roles: ["settings", "roles"] as const,
  permissions: ["settings", "permissions"] as const,
  skills: (includeArchived: boolean) => ["settings", "skills", includeArchived] as const,
  userSkills: (id: string) => ["settings", "user-skills", id] as const,
  user: (id: string) => ["settings", "user", id] as const,
};

/** `GET /users`'s filters for a view: no `q` while it's empty (erp-api wants 1 to 100 characters), no `status` for "all". */
export function usersQuery(view: UsersView): UserListQuery {
  const q = view.q.trim();
  return { ...(q ? { q } : {}), ...(view.status === "all" ? {} : { status: view.status }) };
}

/**
 * People, newest first, 50 at a time. Another view starts again from its first page; the rows already shown
 * stay, with `isPlaceholderData`, until it comes.
 */
export function useUsers(view: UsersView) {
  const query = usersQuery(view);
  return useCursorList<StaffUser>({
    queryKey: settingsKeys.users(query),
    fetchPage: async (cursor) => {
      const { data, error, response } = await api.GET("/users", { params: { query: { ...query, limit: PAGE, ...(cursor ? { cursor } : {}) } } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    keepPrevious: true,
  });
}

/** Invitations waiting or expired, newest first, 50 at a time. */
export function useInvitations() {
  const query: InvitationListQuery = {};
  return useCursorList<StaffInvitation>({
    queryKey: settingsKeys.invitations(query),
    fetchPage: async (cursor) => {
      const { data, error, response } = await api.GET("/users/invitations", { params: { query: { ...query, limit: PAGE, ...(cursor ? { cursor } : {}) } } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
  });
}

/** Every role, by name. `enabled` is false for someone without `role.read`. */
export function useRoles(enabled: boolean) {
  return useQuery({
    queryKey: settingsKeys.roles,
    queryFn: async (): Promise<Role[]> => {
      const { data, error, response } = await api.GET("/roles");
      if (!data) throw problemFrom(error, response);
      return data.data;
    },
    enabled,
  });
}

/** Every permission in words, in display order. `enabled` is false for someone without `role.read`. */
export function usePermissions(enabled: boolean) {
  return useQuery({
    queryKey: settingsKeys.permissions,
    queryFn: async (): Promise<PermissionInfo[]> => {
      const { data, error, response } = await api.GET("/permissions");
      if (!data) throw problemFrom(error, response);
      return data.data;
    },
    enabled,
  });
}

/**
 * The workspace's skills by name; archived ones too only when asked (`include_archived=true`). Turning archived
 * ones on or off keeps the rows shown until the other list comes.
 */
export function useSkills(includeArchived: boolean) {
  return useQuery({
    queryKey: settingsKeys.skills(includeArchived),
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<Skill[]> => {
      const { data, error, response } = await api.GET("/skills", { params: { query: includeArchived ? { include_archived: "true" } : {} } });
      if (!data) throw problemFrom(error, response);
      return data.data;
    },
  });
}

/** The skills one person holds, each with its last day. */
export function useUserSkills(id: string) {
  return useQuery({
    queryKey: settingsKeys.userSkills(id),
    queryFn: async (): Promise<UserSkill[]> => {
      const { data, error, response } = await api.GET("/users/{id}/skills", { params: { path: { id } } });
      if (!data) throw problemFrom(error, response);
      return data.data;
    },
  });
}

/**
 * One staff member, in the list's shape (`GET /users/:id`, `user.read`), for opening someone's panel who may not be
 * on the list's first page. Off while `id` is null. 404 for someone outside the workspace or not staff.
 */
export function useUser(id: string | null) {
  return useQuery({
    queryKey: settingsKeys.user(id ?? ""),
    queryFn: async (): Promise<StaffUser> => {
      const { data, error, response } = await api.GET("/users/{id}", { params: { path: { id: id ?? "" } } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    enabled: id !== null,
  });
}

/** Whether the signed-in person is an owner: `GET /me`'s `is_owner`, staff only. False while it loads. */
export function useIsOwner(): boolean {
  const me = useMe().data;
  return me?.kind === "staff" && me.is_owner === true;
}

/**
 * Signs the person out at once and stops them signing in. A POST with no body, so a retry of the same
 * input reuses its `Idempotency-Key`. Failures: 409 `own_account`, 409 `last_owner`, 403 `owner_only`,
 * 403 `person_holds_more` (with `permissions`).
 */
export function useDeactivate() {
  const client = useQueryClient();
  return useApiMutation<{ id: string }, void>(
    async ({ id }, key) => {
      const { error, response } = await api.POST("/users/{id}/deactivate", { params: { path: { id }, header: idempotencyHeader(key) } });
      if (!response.ok) throw problemFrom(error, response);
    },
    { onSettled: () => client.invalidateQueries({ queryKey: settingsKeys.all }) },
  );
}

/** Lets a deactivated person sign in again with their roles and skills as they were. Same refusals as `useDeactivate`. */
export function useReactivate() {
  const client = useQueryClient();
  return useApiMutation<{ id: string }, void>(
    async ({ id }, key) => {
      const { error, response } = await api.POST("/users/{id}/reactivate", { params: { path: { id }, header: idempotencyHeader(key) } });
      if (!response.ok) throw problemFrom(error, response);
    },
    { onSettled: () => client.invalidateQueries({ queryKey: settingsKeys.all }) },
  );
}

/**
 * Replaces all of a person's roles (1 to 20). Failures: 403 `owner_only`, 403 `exceeds_own_permissions`
 * (with `permissions`), 409 `last_owner`. It may change the caller's own roles, so `/me` is read again too.
 * erp-api answers `{ role_ids }`; only success is read, and the lists read again show the new roles.
 */
export function useSetRoles() {
  const client = useQueryClient();
  return useApiMutation<{ id: string; role_ids: string[] }, void>(
    async ({ id, role_ids }) => {
      const { error, response } = await api.PUT("/users/{id}/roles", { params: { path: { id } }, body: { role_ids } });
      if (!response.ok) throw problemFrom(error, response);
    },
    { onSettled: () => Promise.all([client.invalidateQueries({ queryKey: settingsKeys.all }), client.invalidateQueries({ queryKey: ["me"] })]) },
  );
}

/**
 * Replaces all of a person's skills. Failures: 403 `own_skills`, 400 `expires_in_past` (on a changed day),
 * 400 for an archived or unknown skill.
 */
export function useSetUserSkills() {
  const client = useQueryClient();
  return useApiMutation<{ id: string; skills: SetSkillsBody["skills"] }, UserSkill[]>(
    async ({ id, skills }) => {
      const { data, error, response } = await api.PUT("/users/{id}/skills", { params: { path: { id } }, body: { skills } });
      if (!data) throw problemFrom(error, response);
      return data.data;
    },
    { onSettled: () => client.invalidateQueries({ queryKey: settingsKeys.all }) },
  );
}

/**
 * Invites an email with one role, or invites it again, which replaces the waiting invitation. A retry of the
 * same input reuses the `Idempotency-Key`. Failures: 403 `exceeds_own_permissions`, 403 `owner_only`,
 * 409 `email_is_staff` (with `user: { id, name, status }`), 409 `email_is_other_kind`.
 */
export function useInvite() {
  const client = useQueryClient();
  return useApiMutation<InviteBody, StaffInvitation>(
    async (body, key) => {
      const { data, error, response } = await api.POST("/users/invitations", { body, params: { header: idempotencyHeader(key) } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => client.invalidateQueries({ queryKey: settingsKeys.all }) },
  );
}

/** What a role's permissions are sent as: the catalogue's keys (`Permission`), as `Role.permissions` holds them. */
const asPermissions = (keys: readonly string[]) => keys as Permission[];

/**
 * Makes a custom role (`POST /roles`), answering it with its counts. A retry of the same input reuses the
 * `Idempotency-Key`. Failures: 409 `name_taken`, 403 `exceeds_own_permissions` (with `permissions`), 400 per field.
 */
export function useCreateRole() {
  const client = useQueryClient();
  return useApiMutation<{ name: string; permissions: string[] }, Role>(
    async ({ name, permissions }, key) => {
      const { data, error, response } = await api.POST("/roles", {
        body: { name, permissions: asPermissions(permissions) },
        params: { header: idempotencyHeader(key) },
      });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => client.invalidateQueries({ queryKey: settingsKeys.all }) },
  );
}

/**
 * Replaces a custom role's permissions as a whole. Failures: 409 `system_role`, 403 `exceeds_own_permissions`
 * (each permission added or removed must be held, unless an owner). It may change the caller's own
 * permissions, so `/me` is read again too.
 */
export function useSetRolePermissions() {
  const client = useQueryClient();
  return useApiMutation<{ id: string; permissions: string[] }, Role>(
    async ({ id, permissions }) => {
      const { data, error, response } = await api.PUT("/roles/{id}/permissions", { params: { path: { id } }, body: { permissions: asPermissions(permissions) } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => Promise.all([client.invalidateQueries({ queryKey: settingsKeys.all }), client.invalidateQueries({ queryKey: ["me"] })]) },
  );
}

/** Renames a custom role. Failures: 409 `name_taken`, 409 `system_role`, 400 on `name`. */
export function useRenameRole() {
  const client = useQueryClient();
  return useApiMutation<{ id: string; name: string }, Role>(
    async ({ id, name }) => {
      const { data, error, response } = await api.PATCH("/roles/{id}", { params: { path: { id } }, body: { name } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => Promise.all([client.invalidateQueries({ queryKey: settingsKeys.all }), client.invalidateQueries({ queryKey: ["me"] })]) },
  );
}

/**
 * Deletes a custom role with its waiting invitations. Failures: 409 `system_role`, 403 `exceeds_own_permissions`,
 * 409 `only_role` (with `people: [{ id, name, status }]`, everyone it would leave with no role).
 */
export function useDeleteRole() {
  const client = useQueryClient();
  return useApiMutation<{ id: string }, void>(
    async ({ id }) => {
      const { error, response } = await api.DELETE("/roles/{id}", { params: { path: { id } } });
      if (!response.ok) throw problemFrom(error, response);
    },
    { onSettled: () => Promise.all([client.invalidateQueries({ queryKey: settingsKeys.all }), client.invalidateQueries({ queryKey: ["me"] })]) },
  );
}

/**
 * Adds a skill (`POST /skills`, `settings.write`), answering it with zero counts. A retry of the same input
 * reuses the `Idempotency-Key`. Failures: 409 `name_taken` for a name taken in any case, 400 on `name`.
 */
export function useAddSkill() {
  const client = useQueryClient();
  return useApiMutation<{ name: string }, Skill>(
    async ({ name }, key) => {
      const { data, error, response } = await api.POST("/skills", { body: { name }, params: { header: idempotencyHeader(key) } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => client.invalidateQueries({ queryKey: settingsKeys.all }) },
  );
}

/**
 * Renames a skill, archives it or restores it (`PATCH /skills/:id`, `settings.write`); give `name`, `archived`
 * or both. Failures: 409 `name_taken` for a name taken in any case, 400 on `name`.
 */
export function useUpdateSkill() {
  const client = useQueryClient();
  return useApiMutation<{ id: string; name?: string; archived?: boolean }, Skill>(
    async ({ id, ...body }) => {
      const { data, error, response } = await api.PATCH("/skills/{id}", { params: { path: { id } }, body });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => client.invalidateQueries({ queryKey: settingsKeys.all }) },
  );
}

/** Stops an invitation's link working. Idempotent in erp-api. Failures: 403 `owner_only` / `exceeds_own_permissions`, 409 `already_accepted`. */
export function useCancelInvitation() {
  const client = useQueryClient();
  return useApiMutation<{ id: string }, void>(
    async ({ id }) => {
      const { error, response } = await api.DELETE("/users/invitations/{id}", { params: { path: { id } } });
      if (!response.ok) throw problemFrom(error, response);
    },
    { onSettled: () => client.invalidateQueries({ queryKey: settingsKeys.all }) },
  );
}
