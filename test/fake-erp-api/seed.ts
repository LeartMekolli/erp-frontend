/**
 * The fake erp-api's data, mirroring erp-api's seed (`src/cli/seed*.ts`):
 * workspace `demo`, its owner as staff, the owner of each seeded workshop,
 * and a demo customer person. Every account shares FAKE_PASSWORD.
 */

import type { MeResponse, PartnerRole, Permission } from "../../src/lib/api/schema-types";

export const FAKE_API_URL = "http://localhost:4010";
export const WORKSPACE = "demo";
export const TENANT_ID = "8d3a6a1e-4f5b-4c2d-9a7e-1b2c3d4e5f60";
/** The demo workspace as erp-api's seed creates it (`src/cli/seed.ts:37-44`). */
export const WORKSPACE_INFO = { id: TENANT_ID, slug: WORKSPACE, name: "Demo", default_currency: "EUR", timezone: "UTC", labels_available: true };
export const FAKE_PASSWORD = "fake-password-1";

export const NORTHCAST_ID = "2f1c5d7e-0a9b-4e3c-8d2f-6a5b4c3d2e10";
export const LAYERLINE_ID = "7b6a5c4d-3e2f-4a1b-9c8d-0e1f2a3b4c20";
export const LUNA_ID = "c4d5e6f7-a8b9-4c0d-8e1f-2a3b4c5d6e30";
export const MIRA_ID = "11111111-0000-4000-8000-000000000004";
/** Not in erp-api's seed: a disabled customer. */
export const OLD_WORKS_ID = "11111111-0000-4000-8000-000000000010";

/** A role as `GET /me` lists it (`me.controller.ts:27`). */
export interface FakeRole {
  id: string;
  name: string;
  is_system: boolean;
}

export interface FakeUser {
  id: string;
  email: string;
  name: string;
  kind: "staff" | "partner" | "customer";
  permissions: MeResponse["permissions"];
  /** The workspace roles a staff person holds; partner and customer people hold none. */
  roles: FakeRole[];
  /** Whether they hold the system owner role (`me.controller.ts:29`). */
  isOwner: boolean;
  /** Partner ids for a partner person, the customer id for a customer person. */
  organisations: string[];
  /** A partner person's role at each of their workshops; owner when left out. */
  partnerRole?: PartnerRole;
}

/**
 * The workspace's roles. The three system roles are created with every workspace and named in lower case
 * (`identity/permissions.ts:88-109`); the other three are custom.
 */
export const OWNER_ROLE_ID = "5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a80";
export const MEMBER_ROLE_ID = "5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a81";
export const ACCOUNTANT_ROLE_ID = "5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a82";
export const LEAD_ROLE_ID = "5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a83";
export const SALES_ROLE_ID = "5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a84";
export const FINANCE_ROLE_ID = "5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a85";

const OWNER_ROLE: FakeRole = { id: OWNER_ROLE_ID, name: "owner", is_system: true };
const MEMBER_ROLE: FakeRole = { id: MEMBER_ROLE_ID, name: "member", is_system: true };
const LEAD_ROLE: FakeRole = { id: LEAD_ROLE_ID, name: "Production lead", is_system: false };

/** Every tenant permission, in erp-api's order (`identity/permissions.ts:5-66`). */
export const TENANT_PERMISSIONS: readonly Permission[] = [
  "settings.read",
  "settings.write",
  "user.read",
  "user.invite",
  "user.deactivate",
  "role.read",
  "role.write",
  "role.assign",
  "template.read",
  "template.write",
  "file.read",
  "file.write",
  "catalog.read",
  "catalog.write",
  "material.price.override",
  "pricing.read",
  "pricing.write",
  "quote.create",
  "customer.read",
  "customer.write",
  "workflow.read",
  "workflow.write",
  "workflow.move",
  "partner.read",
  "partner.write",
  "partner.assign",
  "order.read",
  "order.write",
  "order.ship",
  "payment.read",
  "payment.setup",
  "payment.write",
  "payment.refund",
  "payment.payout",
  "plan.write",
  "credit.grant",
  "report.read",
  "report.export",
  "ai.use",
  "knowledge.write",
  "chat.moderate",
  "chat.inbox",
];

/** What each fake role allows. The first two copy `SYSTEM_ROLES` (`identity/permissions.ts:88-109`); the others are the fake workspace's own. */
export const ROLE_PERMISSIONS: Record<string, readonly Permission[]> = {
  [OWNER_ROLE_ID]: TENANT_PERMISSIONS,
  [MEMBER_ROLE_ID]: [
    "settings.read",
    "user.read",
    "role.read",
    "template.read",
    "file.read",
    "file.write",
    "catalog.read",
    "quote.create",
    "customer.read",
    "workflow.read",
    "workflow.move",
    "partner.read",
    "order.read",
    "order.write",
    "payment.read",
  ],
  [ACCOUNTANT_ROLE_ID]: ["payment.read", "report.read", "report.export"],
  // Production lead: 16 permissions, none of them about money.
  [LEAD_ROLE_ID]: [
    "settings.read",
    "user.read",
    "role.read",
    "file.read",
    "file.write",
    "catalog.read",
    "customer.read",
    "order.read",
    "order.write",
    "order.ship",
    "workflow.read",
    "workflow.write",
    "workflow.move",
    "partner.read",
    "partner.assign",
    "report.read",
  ],
  // Sales desk: 11 permissions, quotes, orders and customers.
  [SALES_ROLE_ID]: [
    "quote.create",
    "customer.read",
    "customer.write",
    "catalog.read",
    "pricing.read",
    "order.read",
    "order.write",
    "order.ship",
    "file.read",
    "file.write",
    "partner.read",
  ],
  // Finance: 9 permissions, which nobody holds yet.
  [FINANCE_ROLE_ID]: [
    "payment.read",
    "payment.write",
    "payment.refund",
    "payment.payout",
    "plan.write",
    "credit.grant",
    "report.read",
    "report.export",
    "customer.read",
  ],
};

/** A role only one fixture holds, so `/me` has something to list; ids count up from 0x10. */
let fixtureRoles = 0x10;
const fixtureRole = (name: string): FakeRole => ({
  id: `5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a${(fixtureRoles++).toString(16).padStart(2, "0")}`,
  name,
  is_system: false,
});

/** The workspace owner: every tenant permission, through the system owner role. */
export const STAFF: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c01",
  email: "owner@demo.example.test",
  name: "Dana",
  kind: "staff",
  permissions: [...TENANT_PERMISSIONS],
  roles: [OWNER_ROLE],
  isOwner: true,
  organisations: [],
};

/** Not in erp-api's seed: staff who may only read orders. */
export const CLERK: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c07",
  email: "clerk@demo.example.test",
  name: "Kai",
  kind: "staff",
  permissions: ["order.read"],
  roles: [fixtureRole("Order clerk")],
  isOwner: false,
  organisations: [],
};

/** Reads work lists but can't move pieces. */
export const WORKFLOW_READER: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c20",
  email: "viewer@demo.example.test",
  name: "Sam",
  kind: "staff",
  permissions: ["order.read", "workflow.read"],
  roles: [fixtureRole("Work viewer")],
  isOwner: false,
  organisations: [],
};

/**
 * Not in erp-api's seed: edits workflows (which needs `catalog.read`, as erp-api's catalogue says) and reads nothing
 * about pricing, so a step's price is never theirs to see.
 */
export const WORKFLOW_EDITOR: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c35",
  email: "workflows@demo.example.test",
  name: "Wren",
  kind: "staff",
  permissions: ["workflow.read", "workflow.write", "catalog.read"],
  // Its id is written out, so adding it moves no other fixture role's id.
  roles: [{ id: "5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a71", name: "Workflow editor", is_system: false }],
  isOwner: false,
  organisations: [],
};

/** Not in erp-api's seed: reads and edits pricing, with the reads it needs for that (workflows, catalog) and nothing else. */
export const PRICING_EDITOR: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c36",
  email: "pricing@demo.example.test",
  name: "Pia",
  kind: "staff",
  permissions: ["pricing.read", "pricing.write", "workflow.read", "catalog.read"],
  // Its id is written out, so adding it moves no other fixture role's id.
  roles: [{ id: "5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a72", name: "Pricing editor", is_system: false }],
  isOwner: false,
  organisations: [],
};

/**
 * Not in erp-api's seed: reads pricing (which needs `catalog.read`) and changes nothing. `SALES_LEAD` holds no pricing permission,
 * so this is the person for "may read, may not write".
 */
export const PRICING_READER: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c37",
  email: "pricing-viewer@demo.example.test",
  name: "Pim",
  kind: "staff",
  permissions: ["pricing.read", "catalog.read"],
  // Its id is written out, so adding it moves no other fixture role's id.
  roles: [{ id: "5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a73", name: "Pricing viewer", is_system: false }],
  isOwner: false,
  organisations: [],
};

/** Not in erp-api's seed: reads and edits the catalog but may not set a material's price by hand (`material.price.override`). */
export const CATALOG_EDITOR: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c38",
  email: "catalog@demo.example.test",
  name: "Cleo",
  kind: "staff",
  permissions: ["catalog.read", "catalog.write"],
  // Its id is written out, so adding it moves no other fixture role's id.
  roles: [{ id: "5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a74", name: "Catalog editor", is_system: false }],
  isOwner: false,
  organisations: [],
};

/** Can change orders but can't refund them. */
export const ORDER_WRITER: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c21",
  email: "writer@demo.example.test",
  name: "Noor",
  kind: "staff",
  permissions: ["order.read", "order.write"],
  roles: [fixtureRole("Order writer")],
  isOwner: false,
  organisations: [],
};

/** Not in erp-api's seed: places orders but can't upload a model. */
export const ORDER_TAKER: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c24",
  email: "taker@demo.example.test",
  name: "Omar",
  kind: "staff",
  permissions: ["order.read", "order.write", "quote.create", "customer.read", "catalog.read"],
  roles: [fixtureRole("Order taker")],
  isOwner: false,
  organisations: [],
};

/** Not in erp-api's seed: reads the dashboard's production numbers, with no money and no partners. */
export const PRODUCTION_LEAD: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c25",
  email: "production@demo.example.test",
  name: "Tess",
  kind: "staff",
  permissions: ["report.read", "order.read", "workflow.read"],
  roles: [fixtureRole("Production overview")],
  isOwner: false,
  organisations: [],
};

/** Not in erp-api's seed: works pieces on the floor, with no orders and no customers to read. */
export const FLOOR_WORKER: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c27",
  email: "floor@demo.example.test",
  name: "Remy",
  kind: "staff",
  permissions: ["workflow.read", "workflow.move"],
  roles: [fixtureRole("Floor")],
  isOwner: false,
  organisations: [],
};

/** Not in erp-api's seed: reads the dashboard's money, with no partners and no production. */
export const SALES_LEAD: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c26",
  email: "sales@demo.example.test",
  name: "Jonas",
  kind: "staff",
  permissions: ["report.read", "order.read", "payment.read", "customer.read"],
  roles: [fixtureRole("Sales overview")],
  isOwner: false,
  organisations: [],
};

/** Not in erp-api's seed: reads customers and nothing else, so a customer's page has no Orders or Money. */
export const CUSTOMER_READER: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c28",
  email: "customers@demo.example.test",
  name: "Lea",
  kind: "staff",
  permissions: ["customer.read"],
  roles: [fixtureRole("Customer reader")],
  isOwner: false,
  organisations: [],
};

/** Not in erp-api's seed: changes customers and reads their money, but can't set payment terms. */
export const CUSTOMER_EDITOR: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c29",
  email: "accounts@demo.example.test",
  name: "Ivo",
  kind: "staff",
  permissions: ["customer.read", "customer.write", "payment.read", "order.read"],
  roles: [fixtureRole("Customer editor")],
  isOwner: false,
  organisations: [],
};

/**
 * Not in erp-api's seed: runs the people settings without being an owner. Holds every people permission
 * and the Production lead and Sales desk permissions, with `report.export` and `settings.write`, and nothing
 * about payments, so Accountant, Member and Finance are roles they can't give.
 */
export const PEOPLE_ADMIN: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c32",
  email: "people@demo.example.test",
  name: "Petra",
  kind: "staff",
  permissions: [
    ...new Set<Permission>([
      ...ROLE_PERMISSIONS[LEAD_ROLE_ID]!,
      ...ROLE_PERMISSIONS[SALES_ROLE_ID]!,
      "user.invite",
      "user.deactivate",
      "role.write",
      "role.assign",
      "settings.write",
      "report.export",
    ]),
  ],
  roles: [LEAD_ROLE],
  isOwner: false,
  organisations: [],
};

/** Not in erp-api's seed: may see the people list and invitations, and can't change anything or read the roles. */
export const PEOPLE_READER: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c33",
  email: "people-reader@demo.example.test",
  name: "Rina",
  kind: "staff",
  permissions: ["user.read"],
  roles: [fixtureRole("People reader")],
  isOwner: false,
  organisations: [],
};

/** Not in erp-api's seed: may read the roles and nothing else, so they see Settings with only its Roles tab. */
export const ROLE_READER: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c34",
  email: "role-reader@demo.example.test",
  name: "Rhea",
  kind: "staff",
  permissions: ["role.read"],
  // Its id is written out, so adding it moves no other fixture role's id.
  roles: [{ id: "5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a70", name: "Role reader", is_system: false }],
  isOwner: false,
  organisations: [],
};

export const PARTNER: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c02",
  email: "owner@northcast.example.test",
  name: "Nora",
  kind: "partner",
  permissions: [],
  roles: [],
  isOwner: false,
  organisations: [NORTHCAST_ID],
};

export const LAYERLINE_OWNER: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c03",
  email: "owner@layerline.example.test",
  name: "Leo",
  kind: "partner",
  permissions: [],
  roles: [],
  isOwner: false,
  organisations: [LAYERLINE_ID],
};

/** Not in erp-api's seed: Northcast's admin, who sees earnings but can't set up payouts. */
export const NORTHCAST_ADMIN: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c30",
  email: "admin@northcast.example.test",
  name: "Ines",
  kind: "partner",
  permissions: [],
  roles: [],
  isOwner: false,
  organisations: [NORTHCAST_ID],
  partnerRole: "admin",
};

/** Not in erp-api's seed: a Northcast member, who works on jobs but doesn't see earnings. */
export const NORTHCAST_MEMBER: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c31",
  email: "member@northcast.example.test",
  name: "Milo",
  kind: "partner",
  permissions: [],
  roles: [],
  isOwner: false,
  organisations: [NORTHCAST_ID],
  partnerRole: "member",
};

/** Not in erp-api's seed: a partner person acting for both workshops. */
export const PARTNER_TWO_SHOPS: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c04",
  email: "both@partners.example.test",
  name: "Sam",
  kind: "partner",
  permissions: [],
  roles: [],
  isOwner: false,
  organisations: [NORTHCAST_ID, LAYERLINE_ID],
};

export const CUSTOMER: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c05",
  email: "anna@luna.example.test",
  name: "Anna",
  kind: "customer",
  permissions: [],
  roles: [],
  isOwner: false,
  organisations: [LUNA_ID],
};

/** Not in erp-api's seed: a staff user with no roles yet. */
export const NO_ACCESS: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c06",
  email: "new@demo.example.test",
  name: "Noa",
  kind: "staff",
  permissions: [],
  roles: [],
  isOwner: false,
  organisations: [],
};

/** Like erp-api's seeded member: reads orders, partners and payments, and can't pay anyone. */
export const STAFF_MEMBER: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c22",
  email: "member@demo.example.test",
  name: "Ravi",
  kind: "staff",
  permissions: ["order.read", "partner.read", "payment.read"],
  roles: [MEMBER_ROLE],
  isOwner: false,
  organisations: [],
};

/** Not in erp-api's seed: may pay a partner but can't read payments, so sees no Pay and no Payouts. */
export const PAYER: FakeUser = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c23",
  email: "payer@demo.example.test",
  name: "Pia",
  kind: "staff",
  permissions: ["partner.read", "payment.payout"],
  roles: [fixtureRole("Partner payer")],
  isOwner: false,
  organisations: [],
};

export const USERS: readonly FakeUser[] = [STAFF, CLERK, STAFF_MEMBER, PAYER, WORKFLOW_READER, WORKFLOW_EDITOR, PRICING_EDITOR, PRICING_READER, CATALOG_EDITOR, ORDER_WRITER, ORDER_TAKER, PRODUCTION_LEAD, FLOOR_WORKER, SALES_LEAD, CUSTOMER_READER, CUSTOMER_EDITOR, PEOPLE_ADMIN, PEOPLE_READER, ROLE_READER, PARTNER, LAYERLINE_OWNER, NORTHCAST_ADMIN, NORTHCAST_MEMBER, PARTNER_TWO_SHOPS, CUSTOMER, NO_ACCESS];

/** The people the settings list, besides the fake accounts above: ids the people tests and screens name. */
export const DREN_ID = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c41";
export const BEKIM_ID = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c42";
export const ERA_ID = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c43";
export const ARTA_ID = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c44";
export const LIRA_ID = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c45";
export const GRANIT_ID = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c46";

/** The workspace's skills. */
export const CASTING_SKILL_ID = "5b111111-0000-4000-8000-000000000001";
export const FINAL_QC_SKILL_ID = "5b111111-0000-4000-8000-000000000002";
export const POLISHING_SKILL_ID = "5b111111-0000-4000-8000-000000000003";
export const PLATING_SKILL_ID = "5b111111-0000-4000-8000-000000000004";
export const PRINTING_SKILL_ID = "5b111111-0000-4000-8000-000000000005";
export const ASSEMBLY_SKILL_ID = "5b111111-0000-4000-8000-000000000006";
export const RESIN_SKILL_ID = "5b111111-0000-4000-8000-000000000007";
/** Archived: nobody can be given it, and it needs no step. */
export const ENGRAVING_SKILL_ID = "5b111111-0000-4000-8000-000000000008";

export const PARTNER_NAMES: Record<string, string> = {
  [NORTHCAST_ID]: "Northcast Foundry",
  [LAYERLINE_ID]: "Layerline Prints",
};

/** Partners and customers by id, as an invitation names what it joins. */
export const ORGANISATION_NAMES: Record<string, string> = { ...PARTNER_NAMES, [LUNA_ID]: "Luna" };

// Email-link tokens have erp-api's shape: `<tenantId>.<43 base64url characters>`.
const token = (fill: string) => `${TENANT_ID}.${fill.repeat(43).slice(0, 43)}`;

export const STAFF_INVITE_TOKEN = token("s");
/** A staff invitation to an email that already has an account: accepting answers 409. */
export const STAFF_EXISTING_INVITE_TOKEN = token("a");
export const PARTNER_INVITE_TOKEN = token("p");
/** Invites Layerline's owner to Northcast too: they accept with the token only. */
export const PARTNER_EXISTING_INVITE_TOKEN = token("e");
export const CUSTOMER_INVITE_TOKEN = token("c");
export const EXPIRED_INVITE_TOKEN = token("x");
export const RESET_TOKEN = token("r");
/** Already spent: an accepted invitation, and a used reset link. */
export const USED_TOKEN = token("u");

export interface FakeInvitation {
  kind: "staff" | "partner" | "customer";
  email: string;
  /** The staff role's name, or the partner or customer role. */
  role: string;
  /** The partner or customer it joins; none for staff. */
  organisationId?: string;
  expired?: boolean;
}

/** Who each invitation is for, and what it joins. */
export const INVITATIONS: Record<string, FakeInvitation> = {
  [STAFF_INVITE_TOKEN]: { kind: "staff", email: "invited@demo.example.test", role: "Sales" },
  [STAFF_EXISTING_INVITE_TOKEN]: { kind: "staff", email: STAFF.email, role: "Sales" },
  [PARTNER_INVITE_TOKEN]: { kind: "partner", email: "invited@northcast.example.test", role: "member", organisationId: NORTHCAST_ID },
  [PARTNER_EXISTING_INVITE_TOKEN]: { kind: "partner", email: LAYERLINE_OWNER.email, role: "admin", organisationId: NORTHCAST_ID },
  [CUSTOMER_INVITE_TOKEN]: { kind: "customer", email: "buyer@luna.example.test", role: "member", organisationId: LUNA_ID },
  [EXPIRED_INVITE_TOKEN]: { kind: "staff", email: "late@demo.example.test", role: "Sales", expired: true },
  [USED_TOKEN]: { kind: "staff", email: "joined@demo.example.test", role: "Sales" },
};
