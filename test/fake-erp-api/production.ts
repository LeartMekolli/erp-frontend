/**
 * The fake erp-api's production: one four-step workflow and the pieces of two
 * order lines, spread across its steps. It keeps the rules the order page
 * depends on (erp-api `src/modules/workflow/`): every piece of a move at
 * `at_step` or nothing moves (`moves.service.ts:249`), the QC gate listing each
 * problem (`qc-gate.ts`), and a reason for overriding a defect's outcome.
 */

import type {
  ActionPiece,
  Group,
  GroupSummary,
  HoldReason,
  LineAction,
  MoveActor,
  MoveBody,
  MoveHistory,
  MoveListItem,
  PartnerJobDetail,
  PartnerMoveHistory,
  PartnerWorkOrder,
  paths,
  PieceSort,
  StepCounts,
  StepGroup,
  Transition,
  TransitionListItem,
  WorkflowStep,
  WorkflowVersion,
  WorkOrderDetail,
  WorkOrderListItem,
} from "../../src/lib/api/schema-types";

import type { Answer, FieldError, Page } from "./orders";
import { addDays, groupIdOf, seedOrders, uuid, type StoredOrder } from "./orders-seed";

type MoveResponse = paths["/workflow/moves"]["post"]["responses"][200]["content"]["application/json"];
type PieceStatus = WorkOrderListItem["status"];

export const WORKFLOW = { id: uuid("b2b2b2b2", 1), name: "Standard production", version: 1 };
export const WORKFLOW_KEY = "standard";
/** The workflows store's second workflow, which has no version and so no steps or pieces: its counts are empty, not unknown. */
export const UNSAVED_WORKFLOW_ID = uuid("b2b2b2b2", 2);

/** Who is asking: what they may read decides what a line's summary shows (erp-api `group-summary.ts:91-92`). */
export interface Viewer {
  permissions: readonly string[];
}

/** Staff who may read orders and customers and move pieces: the fake's default caller. */
const EVERYTHING: Viewer = { permissions: ["order.read", "customer.read", "workflow.move"] };

/** A job's own date is this many days before the order's promise. */
const PARTNER_BUFFER_DAYS = 2;

const SORTS: readonly PieceSort[] = ["priority", "due_on", "-due_on", "started"];

/** The work list's filters, as erp-api reads them (`piece-filters.ts`). */
interface Filters {
  workflowId: string | null;
  q: string | null;
  workable: boolean;
  sort: PieceSort;
}

const ORDER_NUMBER = /^#?(\d{1,9})$/;
/** erp-api's refusal for an order whose production hasn't started (`orders/payment-hold.ts:7`). */
const WAITING_FOR_PAYMENT = "The order is waiting for payment";
const ACTOR = { id: uuid("55555555", 1), name: "Ana Ruiz" };
const NO_EVIDENCE = { min_photos: 0, comment_required: false };
const HOUR = 3_600_000;

function step(position: number, key: string, name: string, config: Partial<WorkflowStep> = {}): WorkflowStep {
  return {
    id: uuid("b0b0b0b0", position + 1),
    position,
    key,
    name,
    step_type: { id: uuid("b1b1b1b1", position + 1), key, name, description: null, priced: false },
    runs: { when: "always" },
    checklist: [],
    defects: [],
    rework_targets: [],
    pass: NO_EVIDENCE,
    fail: NO_EVIDENCE,
    sop_file_version_id: null,
    sop: null,
    expected_minutes: null,
    customer: { visible: false },
    done_by: "workspace",
    required_skill_id: null,
    sampling: null,
    ...config,
  };
}

/** Finish's instructions, the only step with any. */
export const SOP = { file_id: uuid("c3c3c3c3", 1), file_version_id: uuid("c4c4c4c4", 1) };
export const SOP_NAME = "Finish SOP.pdf";

const SCRATCH = { defect_id: uuid("b3b3b3b3", 1), key: "scratch", name: "Scratch", description: "A visible line or mark on a finished surface.", outcome: "rework" as const, rework_to: "finish" };
const POROSITY = { defect_id: uuid("b3b3b3b3", 2), key: "porosity", name: "Porosity", description: "Small holes or voids in a cast surface.", outcome: "rework" as const, rework_to: "finish" };

export const STEPS: WorkflowStep[] = [
  step(0, "print", "Print"),
  step(1, "finish", "Finish", {
    step_type: { id: uuid("b1b1b1b1", 2), key: "finish", name: "Finish", description: "Smooth the surface and remove casting marks before the check.", priced: false },
    checklist: [{ key: "surface_smooth", label: "Surface smooth", kind: "yes_no", required: true, passing_answer: true }],
    defects: [SCRATCH],
    rework_targets: ["finish"],
    pass: { min_photos: 1, comment_required: false },
    done_by: "partner",
    sop_file_version_id: SOP.file_version_id,
    sop: { ...SOP, name: SOP_NAME },
  }),
  step(2, "final_qc", "Final QC", {
    defects: [POROSITY],
    rework_targets: ["finish"],
    fail: { min_photos: 0, comment_required: true },
  }),
  step(3, "packing", "Packing"),
];

interface SeedGroup {
  number: number;
  position: number;
  /** How many active pieces wait at each step. */
  at: Partial<Record<string, number>>;
  /** The step whose first piece is being redone. */
  rework?: string;
  finished?: number;
  scrapped?: number;
}

const GROUPS: SeedGroup[] = [
  { number: 1048, position: 0, at: { print: 2, finish: 4, final_qc: 3, packing: 1 }, rework: "finish", finished: 1, scrapped: 1 },
  { number: 1041, position: 0, at: { print: 10, finish: 20, final_qc: 10 } },
  { number: 1045, position: 0, at: { print: 1 } },
  { number: 1049, position: 0, at: { print: 4 } },
  { number: 1049, position: 1, at: { print: 1 } },
  { number: 1049, position: 2, at: { print: 8 } },
];

interface StoredPiece {
  id: string;
  groupId: string;
  number: number;
  quantity: number;
  status: PieceStatus;
  stepKey: string | null;
  inRework: boolean;
  createdAt: string;
  history: Transition[];
}

const ref = (key: string | null) => {
  const found = STEPS.find((s) => s.key === key);
  return found ? { id: found.id, key: found.key, name: found.name } : null;
};

const nextKey = (key: string) => STEPS[STEPS.findIndex((s) => s.key === key) + 1]?.key ?? null;

function transition(fields: Pick<Transition, "kind" | "from_step" | "to_step" | "created_at"> & Partial<Transition>): Transition {
  const id = crypto.randomUUID();
  return {
    id,
    // The rows one request writes share it, as in erp-api; a row given none is an action of its own.
    move_id: id,
    outcome: null,
    defect: null,
    override_reason: null,
    comment: null,
    answers: [],
    photo_file_version_ids: [],
    photos: [],
    actor: ACTOR,
    partner: null,
    inspected: true,
    ...fields,
  };
}

function passesBefore(stepIndex: number, at: (hoursAgo: number) => string): Transition[] {
  return STEPS.slice(0, stepIndex).map((s, index) =>
    transition({ kind: "pass", from_step: ref(s.key), to_step: ref(nextKey(s.key)), created_at: at(stepIndex - index + 1) }),
  );
}

function seedPieces(now: number): StoredPiece[] {
  const at = (hoursAgo: number) => new Date(now - hoursAgo * HOUR).toISOString();
  return GROUPS.flatMap((group) => {
    const groupId = groupIdOf(group.number, group.position);
    const waiting = STEPS.map((s) => group.at[s.key] ?? 0);
    const quantity = waiting.reduce((sum, n) => sum + n, 0) + (group.finished ?? 0) + (group.scrapped ?? 0);
    const pieces: StoredPiece[] = [];
    // Seeded passes at the same step and hour were made together: one action.
    const together = new Map<string, string>();
    const passesFor = (stepIndex: number) =>
      passesBefore(stepIndex, at).map((move) => {
        const key = `${move.from_step?.key}|${move.created_at}`;
        if (!together.has(key)) together.set(key, move.move_id);
        return { ...move, move_id: together.get(key)! };
      });
    const add = (fields: Pick<StoredPiece, "status" | "stepKey" | "history"> & { inRework?: boolean }) => {
      const number = pieces.length + 1;
      pieces.push({
        // A line after an order's first gets its own range, or 1049's three lines would share ids.
        id: uuid("c0c0c0c0", group.position * 100_000_000 + group.number * 1000 + number),
        groupId,
        number,
        quantity,
        createdAt: at(72),
        inRework: false,
        ...fields,
      });
    };

    STEPS.forEach((s, index) => {
      for (let n = 0; n < waiting[index]!; n += 1) {
        if (n === 0 && group.rework === s.key) {
          const failed = transition({
            kind: "fail",
            outcome: "rework",
            from_step: ref("final_qc"),
            to_step: ref(s.key),
            defect: { id: POROSITY.defect_id, key: POROSITY.key, name: POROSITY.name },
            comment: "Pitted along one edge",
            answers: [{ item: "surface_smooth", label: "Surface smooth", value: "false", value_label: null, note: null, passing: false }],
            photo_file_version_ids: [uuid("c1c1c1c1", 1)],
            photos: [{ file_id: uuid("c2c2c2c2", 1), file_version_id: uuid("c1c1c1c1", 1) }],
            created_at: at(1),
          });
          add({ status: "active", stepKey: s.key, inRework: true, history: [...passesFor(index + 1), failed] });
        } else {
          add({ status: "active", stepKey: s.key, history: passesFor(index) });
        }
      }
    });
    for (let n = 0; n < (group.finished ?? 0); n += 1) add({ status: "finished", stepKey: null, history: passesFor(STEPS.length) });
    for (let n = 0; n < (group.scrapped ?? 0); n += 1) {
      const scrapped = transition({
        kind: "fail",
        outcome: "scrap",
        from_step: ref("finish"),
        to_step: null,
        defect: { id: SCRATCH.defect_id, key: SCRATCH.key, name: SCRATCH.name },
        override_reason: "Too deep to save",
        created_at: at(2),
      });
      add({ status: "scrapped", stepKey: null, history: [...passesFor(1), scrapped] });
    }
    return pieces;
  });
}

/**
 * A step's checks from its group's moves, as erp-api adds them up (`progress.ts` `stepTotals`): passes and
 * fails made at the step, never corrections; defects most frequent first, then by name; the latest
 * inspected pass or fail.
 */
function checksAt(
  stepKey: string,
  members: StoredPiece[],
): Pick<Group["steps"][number], "passed" | "failed" | "not_inspected" | "defects"> & { latest: Transition | null } {
  const moves = members.flatMap((piece) => piece.history).filter((move) => move.from_step?.key === stepKey && move.kind !== "correction");
  const passes = moves.filter((move) => move.kind === "pass");
  const counts = new Map<string, { key: string; name: string; count: number }>();
  for (const move of moves) {
    if (move.kind !== "fail" || !move.defect) continue;
    const seen = counts.get(move.defect.key) ?? { key: move.defect.key, name: move.defect.name, count: 0 };
    counts.set(move.defect.key, { ...seen, count: seen.count + 1 });
  }
  return {
    passed: passes.length,
    failed: moves.length - passes.length,
    not_inspected: passes.filter((move) => !move.inspected).length,
    defects: [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    latest: moves.filter((move) => move.inspected).reduce<Transition | null>((last, move) => (!last || move.created_at >= last.created_at ? move : last), null),
  };
}

/** The steps a partner holding a job does (`done_by: "partner"`); the rest are the workspace's. */
const PARTNER_STEPS = STEPS.filter((s) => s.done_by === "partner");

/** Where an active piece stands for the partner (erp-api `partner-stage.ts`): at its step, before one, or past them all. */
function stageOf(piece: StoredPiece): PartnerJobDetail["work_orders"][number]["stage"] {
  if (piece.status !== "active" || piece.stepKey === null) return null;
  const at = STEPS.findIndex((s) => s.key === piece.stepKey);
  if (STEPS[at]?.done_by === "partner") return "yours";
  return STEPS.slice(at + 1).some((s) => s.done_by === "partner") ? "not_yet" : "done";
}

/** Who made a move, by a partner's person or else the workspace's. */
interface Mover {
  actor: { id: string; name: string };
  partner: { id: string; name: string };
}

/** An answer as erp-api records it, named from the step's checklist (its key once the item is gone). */
function answerOf(step: WorkflowStep | undefined, answer: NonNullable<MoveBody["answers"]>[number]): Transition["answers"][number] {
  const item = step?.checklist.find((candidate) => candidate.key === answer.item);
  const value = String(answer.value);
  const option = item?.kind === "choice" ? item.options.find((candidate) => candidate.key === value) : undefined;
  return { item: answer.item, label: item?.label ?? answer.item, value, value_label: option?.label ?? null, note: answer.note ?? null, passing: true };
}

const invalid = (path: string, message: string): Answer<never> => ({ ok: false, status: 400, errors: [{ path, message }] });

const FILTER_KEYS = ["workflow_id", "q", "workable"];
const LIST_KEYS = ["limit", "cursor", "group_id", "step_key", "status", "sort", ...FILTER_KEYS];
const COUNTS_KEYS = FILTER_KEYS;
const GROUPS_KEYS = ["step_key", "sort", "limit", "cursor", ...FILTER_KEYS];
const MOVES_KEYS = ["limit", "cursor", "only"];
/** `GET /workflow/transitions`'s filters (erp-api `transitionQuerySchema`, `work-orders.service.ts:164`). */
const TRANSITION_KEYS = ["limit", "cursor", "work_order_id", "group_id", "step_key", "defect_key", "file_version_id", "actor_user_id", "inspected", "from", "to", "move_id"];
/** `GET /workflow/moves` adds `kind`, `workflow_id` and `q` (`moveListQuerySchema`, `work-orders.service.ts:186`). */
const MOVE_LIST_KEYS = [...TRANSITION_KEYS, "kind", "workflow_id", "q"];
const KINDS: readonly string[] = ["pass", "fail", "correction"];
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/** A defect in the catalogue on no step: erp-api lists every defect, not only those steps record. */
const CRACK = { defect_id: uuid("b3b3b3b3", 3), key: "crack", name: "Crack" };

/** A defect turned off: no step may take it, unless the step's current version already has it. */
const OLD_CRACK = { defect_id: uuid("b3b3b3b3", 4), key: "old_crack", name: "Old crack" };

/** Every defect in the catalogue: the active ones a workflow step may allow, and Old crack, which is turned off. */
export const DEFECTS = [CRACK, POROSITY, SCRATCH, OLD_CRACK].map(({ defect_id, key, name }) => ({ defect_id, key, name, active: defect_id !== OLD_CRACK.defect_id }));

/** The rows `GET /workflow/transitions` filters to, shared with the moves list as in erp-api (`transitionFilters`). */
interface RowFilters {
  workOrderId: string | null;
  groupId: string | null;
  stepKey: string | null;
  defectKey: string | null;
  fileVersionId: string | null;
  actorId: string | null;
  inspected: boolean | null;
  from: number | null;
  to: number | null;
  moveId: string | null;
}

/**
 * The row filters and the page in `params`, or erp-api's 400. A cursor is an offset made for `list`
 * (`moves@50`), so one from another list is refused, as erp-api refuses it.
 */
function readRows(params: URLSearchParams, keys: string[], list: string): { filters: RowFilters; limit: number; offset: number } | Answer<never> {
  const extra = [...params.keys()].find((key) => !keys.includes(key));
  if (extra) return invalid(extra, `Unrecognized key: "${extra}"`);
  const limit = Number(params.get("limit") ?? 50);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) return invalid("limit", "must be 1 to 200");
  const cursor = params.get("cursor");
  const [madeFor, at] = cursor?.split("@") ?? [list, "0"];
  const offset = Number(at);
  if (madeFor !== list || !Number.isInteger(offset) || offset < 0) return invalid("cursor", "Invalid cursor: made for another list");
  const inspected = params.get("inspected");
  if (inspected !== null && inspected !== "true" && inspected !== "false") return invalid("inspected", 'Invalid option: expected one of "true"|"false"');
  for (const key of ["from", "to"]) {
    const value = params.get(key);
    if (value !== null && !DATETIME.test(value)) return invalid(key, "Invalid ISO datetime");
  }
  const time = (key: string) => (params.has(key) ? Date.parse(params.get(key)!) : null);
  return {
    filters: {
      workOrderId: params.get("work_order_id"),
      groupId: params.get("group_id"),
      stepKey: params.get("step_key"),
      defectKey: params.get("defect_key"),
      fileVersionId: params.get("file_version_id"),
      actorId: params.get("actor_user_id"),
      inspected: inspected === null ? null : inspected === "true",
      from: time("from"),
      to: time("to"),
      moveId: params.get("move_id"),
    },
    limit,
    offset,
  };
}

/** Whether a row passes the filters; the fake's lines have no design file, so `file_version_id` matches none. */
function rowPicks(filters: RowFilters, { piece, move }: { piece: { id: string; groupId: string }; move: Transition }): boolean {
  const at = Date.parse(move.created_at);
  return (
    (filters.workOrderId === null || piece.id === filters.workOrderId) &&
    (filters.groupId === null || piece.groupId === filters.groupId) &&
    (filters.stepKey === null || move.from_step?.key === filters.stepKey) &&
    (filters.defectKey === null || move.defect?.key === filters.defectKey) &&
    filters.fileVersionId === null &&
    (filters.actorId === null || move.actor.id === filters.actorId) &&
    (filters.inspected === null || move.inspected === filters.inspected) &&
    (filters.from === null || at >= filters.from) &&
    (filters.to === null || at < filters.to) &&
    (filters.moveId === null || move.move_id === filters.moveId)
  );
}

/** Newest first, as erp-api orders by its time-ordered ids. */
const newestFirst = (a: Transition, b: Transition) => b.created_at.localeCompare(a.created_at) || b.move_id.localeCompare(a.move_id) || b.id.localeCompare(a.id);

/** The filters in `params`, or the 400 erp-api answers: an unknown key, sort or `workable` value, or an empty search. */
function readFilters(params: URLSearchParams, keys: string[]): Filters | Answer<never> {
  const extra = [...params.keys()].find((key) => !keys.includes(key));
  if (extra) return invalid(extra, `Unrecognized key: "${extra}"`);
  const sort = params.get("sort") ?? "priority";
  if (!SORTS.includes(sort as PieceSort)) return invalid("sort", `Invalid option: expected one of ${SORTS.join(", ")}`);
  const workable = params.get("workable");
  if (workable !== null && workable !== "true") return invalid("workable", 'Invalid input: expected "true"');
  const q = params.get("q");
  if (q !== null && q.trim() === "") return invalid("q", "Too small: expected string to have >=1 characters");
  return { workflowId: params.get("workflow_id"), q: q?.trim() ?? null, workable: workable === "true", sort: sort as PieceSort };
}

const isAnswer = (value: Filters | Answer<never>): value is Answer<never> => "ok" in value;

const can = (viewer: Viewer, permission: string) => viewer.permissions.includes(permission);

type Row = { piece: StoredPiece; move: Transition };

/** A piece's status after its row: a correction to no step cancels it, as erp-api records a cancel. */
function statusAfter(move: Transition): ActionPiece["status"] {
  if (move.kind === "correction" && !move.to_step) return "cancelled";
  if (move.kind === "fail" && move.outcome === "scrap") return "scrapped";
  return move.to_step ? "active" : "finished";
}

/** A fail, or a correction that put a piece at a step (erp-api `move-history.ts:29`). */
const isFailRow = ({ move }: Row) => move.kind === "fail" || (move.kind === "correction" && move.to_step !== null);

/** The step every row shares by id; null when they differ. */
function shared(steps: Transition["from_step"][]): Transition["from_step"] {
  const first = steps[0] ?? null;
  return steps.every((step) => step?.id === first?.id) ? first : null;
}

/**
 * One action from its rows in this group, as erp-api builds it (`move-history.ts:95`): pieces in label
 * order, and what the rows share read from the first that didn't cancel its piece.
 */
function actionOf(rows: Row[]): LineAction {
  const sorted = [...rows].sort((a, b) => a.piece.number - b.piece.number);
  const { move } = sorted.find((row) => statusAfter(row.move) !== "cancelled") ?? sorted[0]!;
  return {
    id: move.move_id,
    kind: move.kind,
    outcome: move.outcome,
    from_step: shared(sorted.map((row) => row.move.from_step)),
    to_step: shared(sorted.map((row) => row.move.to_step)),
    defect: move.defect,
    override_reason: move.override_reason,
    comment: move.comment,
    answers: move.answers,
    photos: move.photos,
    actor: move.actor,
    partner: sorted.find((row) => row.move.partner)?.move.partner ?? null,
    inspected: move.inspected,
    created_at: move.created_at,
    pieces: sorted.map((row) => ({
      id: row.piece.id,
      label: `${row.piece.number}/${row.piece.quantity}`,
      replacement: false,
      from_step: row.move.from_step,
      to_step: row.move.to_step,
      status: statusAfter(row.move),
    })),
  };
}

export function createProductionStore(now: () => number) {
  const pieces = new Map(seedPieces(now()).map((piece) => [piece.id, piece]));
  const keys = new Map<string, { input: string; body: MoveResponse }>();
  const skilled = new Set<string>();
  /** The lines whose parts aren't ready. The fake has no assemblies of its own, so a test puts a line here. */
  const waitingParts = new Set<string>();
  /** The partner whose person made each move, by move id; staff's moves aren't here. */
  const movers = new Map<string, string>();
  const createdAt = () => new Date(now()).toISOString();

  /**
   * Who made a move as a partner reads it (erp-api `partner-view.ts` `actorOf`): its own people by name,
   * another partner's and the workspace's by kind alone.
   */
  const actorFor = (moveId: string, name: string, partnerId: string): PartnerWorkOrder["history"][number]["actor"] => {
    const by = movers.get(moveId);
    if (by === undefined) return { kind: "workspace", name: null };
    return by === partnerId ? { kind: "own", name } : { kind: "other_partner", name: null };
  };

  /** A piece's move as a partner reads it: what was written only on its own people's moves. */
  const partnerTransition = (move: Transition, partnerId: string): PartnerWorkOrder["history"][number] => {
    const actor = actorFor(move.move_id, move.actor.name, partnerId);
    const own = actor.kind === "own";
    return {
      id: move.id,
      move_id: move.move_id,
      kind: move.kind,
      outcome: move.outcome,
      from_step: move.from_step,
      to_step: move.to_step,
      defect: move.defect,
      override_reason: own ? move.override_reason : null,
      comment: own ? move.comment : null,
      answers: move.answers.map((answer) => ({ ...answer, note: own ? answer.note : null })),
      photo_file_version_ids: move.photo_file_version_ids,
      photos: move.photos,
      inspected: move.inspected,
      created_at: move.created_at,
      actor,
    };
  };

  const members = (groupId: string) => [...pieces.values()].filter((piece) => piece.groupId === groupId);

  /** Every row of every piece's history, line by line in the seed's order. */
  const allRows = (): Row[] => [...pieces.values()].flatMap((piece) => piece.history.map((move) => ({ piece, move })));

  const base = (piece: StoredPiece) => ({
    id: piece.id,
    group_id: piece.groupId,
    number: piece.number,
    label: `${piece.number}/${piece.quantity}`,
    status: piece.status,
    step: ref(piece.stepKey),
    replaces_id: null,
    created_at: piece.createdAt,
  });

  const today = () => new Date(now()).toISOString().slice(0, 10);

  /** Each grouped line's order, from the same seed as the orders store, promised relative to the day it was made. */
  const lineOf = new Map<string, { order: StoredOrder; line: StoredOrder["lines"][number] }>();
  for (const order of seedOrders(today(), now())) {
    for (const line of order.lines) if (line.group_id) lineOf.set(line.group_id, { order, line });
  }

  /** The pieces of the line still on its path. */
  const live = (groupId: string) => members(groupId).filter((piece) => piece.status === "active");

  /** A line's summary as `viewer` may read it (erp-api `group-summary.ts:87-98`): the order and customer only with their reads. */
  const summary = (groupId: string, viewer: Viewer): GroupSummary => {
    const { order, line } = lineOf.get(groupId)!;
    const active = live(groupId);
    const accepted = line.partner?.status === "accepted" ? line.partner : null;
    const jobDue = addDays(order.promised_on, -PARTNER_BUFFER_DAYS);
    const atPartner = active.some((piece) => PARTNER_STEPS.some((s) => s.key === piece.stepKey));
    return {
      id: groupId,
      workflow: WORKFLOW,
      product: { id: line.product.id, name: line.product.name, options: [], size: null },
      source: "order_line",
      ...(can(viewer, "order.read") ? { order: { id: order.id, number: order.number, line_id: line.id }, claim: null } : {}),
      ...(can(viewer, "customer.read") ? { customer: { id: order.customer.id, name: order.customer.name } } : {}),
      due_on: order.promised_on,
      late: order.promised_on < today() && active.length > 0,
      priority: null,
      partner: accepted ? { id: accepted.id, name: accepted.name, due_on: jobDue, late: jobDue < today() && atPartner } : null,
    };
  };

  /**
   * One move across every line, as erp-api builds it (`work-orders.service.ts:725-754`): what the rows share read
   * from the first that didn't cancel its piece, and each line with its count and the partner it counts for there.
   */
  const moveItem = (rows: Row[], viewer: Viewer): MoveListItem => {
    const { move } = rows.find((row) => statusAfter(row.move) !== "cancelled") ?? rows[0]!;
    const lines = new Map<string, { count: number; partner: Transition["partner"] }>();
    for (const row of rows) {
      const line = lines.get(row.piece.groupId) ?? { count: 0, partner: null };
      lines.set(row.piece.groupId, { count: line.count + 1, partner: line.partner ?? row.move.partner });
    }
    return {
      id: move.move_id,
      kind: move.kind,
      outcome: move.outcome,
      from_step: shared(rows.map((row) => row.move.from_step)),
      to_step: shared(rows.map((row) => row.move.to_step)),
      defect: move.defect,
      override_reason: move.override_reason,
      comment: move.comment,
      answers: move.answers,
      photos: move.photos,
      actor: move.actor,
      inspected: move.inspected,
      created_at: move.created_at,
      groups: [...lines.entries()].map(([groupId, line]) => ({ group: summary(groupId, viewer), count: line.count, partner: line.partner })),
    };
  };

  /**
   * Why an active piece can't be passed or failed onward by anyone (erp-api `holds.ts`): its order waits for
   * payment, or its line is an assembly whose parts aren't ready. Payment first. Null for a piece not active.
   */
  const heldFor = (piece: StoredPiece): HoldReason | null => {
    if (piece.status !== "active") return null;
    if (lineOf.get(piece.groupId)?.order.state === "awaiting_payment") return "waiting_for_payment";
    return waitingParts.has(piece.groupId) ? "waiting_for_parts" : null;
  };

  /** Whether the caller may pass or fail the piece where it is (`may_work`): active, at a step it has the skill for, not held. */
  const mayWork = (piece: StoredPiece) => piece.status === "active" && !skilled.has(piece.stepKey ?? "") && heldFor(piece) === null;

  /**
   * The skill an active piece's step requires that the caller lacks (erp-api `work-orders.service.ts:547`), named
   * after its step; null without `workflow.move`, held or not.
   */
  const missingSkill = (piece: StoredPiece, viewer: Viewer): { id: string; name: string } | null => {
    if (piece.status !== "active" || !can(viewer, "workflow.move") || !skilled.has(piece.stepKey ?? "")) return null;
    const index = STEPS.findIndex((step) => step.key === piece.stepKey);
    return { id: uuid("c3c3c3c3", index + 1), name: STEPS[index]!.name };
  };

  /** What `q` finds (erp-api `searchGroups`): the product, an order number with `order.read`, the customer with `customer.read`. */
  const finds = (groupId: string, q: string, viewer: Viewer) => {
    const { order, line } = lineOf.get(groupId)!;
    const needle = q.toLowerCase();
    const digits = ORDER_NUMBER.exec(q)?.[1];
    return (
      line.product.name.toLowerCase().includes(needle) ||
      (digits !== undefined && can(viewer, "order.read") && order.number === Number(digits)) ||
      (can(viewer, "customer.read") && order.customer.name.toLowerCase().includes(needle))
    );
  };

  /** The pieces `filters` pick (erp-api `pieceWhere`); `workable` needs `workflow.move` and the step's skill. */
  const picks = (piece: StoredPiece, filters: Filters, viewer: Viewer) =>
    (filters.workflowId === null || filters.workflowId === WORKFLOW.id) &&
    (filters.q === null || finds(piece.groupId, filters.q, viewer)) &&
    (!filters.workable || (can(viewer, "workflow.move") && mayWork(piece)));

  /** Lines in `sort`'s order: by due day with undated ones last, then by id (every line has the same priority band). */
  const lineOrder = (sort: PieceSort) => (a: string, b: string) => {
    if (sort === "due_on" || sort === "-due_on") {
      const [dueA, dueB] = [lineOf.get(a)!.order.promised_on, lineOf.get(b)!.order.promised_on];
      if (dueA !== dueB) return (sort === "due_on" ? 1 : -1) * dueA.localeCompare(dueB);
    }
    return a.localeCompare(b);
  };

  const listItem = (piece: StoredPiece, viewer: Viewer): WorkOrderListItem => {
    const last = piece.history.at(-1);
    return {
      ...base(piece),
      group: summary(piece.groupId, viewer),
      to_inspect: null,
      // erp-api: `mayMove && …` (`work-orders.service.ts:542`).
      may_work: can(viewer, "workflow.move") && mayWork(piece),
      held: heldFor(piece),
      missing_skill: missingSkill(piece, viewer),
      in_rework: piece.status === "active" && piece.inRework,
      last_move: last
        ? { kind: last.kind, outcome: last.outcome, from_step: last.from_step, defect: last.defect, actor: last.actor, partner: last.partner, created_at: last.created_at }
        : null,
    };
  };

  function advance(piece: StoredPiece, from: string) {
    const next = nextKey(from);
    piece.stepKey = next;
    piece.status = next ? "active" : "finished";
    piece.inRework = false;
  }

  /** What the step asks of a pass or a fail, each problem under its own path (`qc-gate.ts:82-115`). */
  function gate(body: MoveBody, step: WorkflowStep): FieldError[] {
    const problems: FieldError[] = [];
    if (body.kind === "pass") {
      for (const item of step.checklist.filter((i) => i.required)) {
        const answer = body.answers?.find((a) => a.item === item.key);
        if (answer === undefined) problems.push({ path: item.key, message: `${item.label} must be answered to pass` });
        else if (item.kind === "yes_no" && answer.value !== item.passing_answer) problems.push({ path: item.key, message: `${item.label} does not pass its check` });
      }
    }
    if (body.kind === "fail" && !step.defects.some((d) => d.defect_id === body.defect_id)) {
      problems.push({ path: "defect_id", message: body.defect_id ? "This defect is not one this step records" : "A fail names the defect found" });
    }
    const evidence = body.kind === "pass" ? step.pass : step.fail;
    if ((body.photo_file_version_ids?.length ?? 0) < evidence.min_photos) {
      problems.push({ path: "photos", message: `A ${body.kind} here needs at least ${evidence.min_photos} photo(s)` });
    }
    if (evidence.comment_required && !body.comment?.trim()) problems.push({ path: "comment", message: `A ${body.kind} here needs a comment` });
    return problems;
  }

  /** A move by staff, or with `by` by a partner's person, credited to that partner. */
  function run(body: MoveBody, by?: Mover): Answer<MoveResponse> {
    const moved: StoredPiece[] = [];
    for (const id of body.work_order_ids) {
      const piece = pieces.get(id);
      if (!piece) return { ok: false, status: 404, detail: "Work order not found" };
      moved.push(piece);
    }
    // Nothing of an order waiting for payment is made, whatever the move (erp-api `moves.service.ts:216-224`). The
    // order's state is the seed's: recording a payment in the orders fake doesn't lift it here.
    const unpaid = moved.flatMap((piece, index) =>
      lineOf.get(piece.groupId)?.order.state === "awaiting_payment"
        ? [{ path: `work_order_ids.${index}`, message: `${piece.number}/${piece.quantity}: ${WAITING_FOR_PAYMENT}` }]
        : [],
    );
    if (unpaid.length > 0) return { ok: false, status: 409, detail: WAITING_FOR_PAYMENT, errors: unpaid };
    // An assembly's pieces may only go back to the path's first step until its parts are ready (erp-api
    // `moves.service.ts` `holdForParts`). Rework here never lands on the first step, so only a correction can.
    const toFirst = body.kind === "correction" && body.to_step === STEPS[0]!.key;
    const forParts = toFirst
      ? []
      : moved.flatMap((piece, index) =>
          waitingParts.has(piece.groupId) ? [{ path: `work_order_ids.${index}`, message: `${piece.number}/${piece.quantity} waits for its parts` }] : [],
        );
    if (forParts.length > 0) return { ok: false, status: 409, detail: "The parts are not ready yet", errors: forParts };
    const respond = (): Answer<MoveResponse> => ({ ok: true, body: { data: moved.map(base) } });
    const atStep = STEPS.find((s) => s.key === body.at_step);
    const moveId = crypto.randomUUID();
    if (by) movers.set(moveId, by.partner.id);
    const common = {
      ...(by ? { actor: by.actor, partner: by.partner } : {}),
      move_id: moveId,
      answers: (body.answers ?? []).map((a) => answerOf(atStep, a)),
      comment: body.comment ?? null,
      photo_file_version_ids: body.photo_file_version_ids ?? [],
      photos: (body.photo_file_version_ids ?? []).map((id) => ({ file_id: id, file_version_id: id })),
      created_at: createdAt(),
    };

    if (body.kind === "correction") {
      const target = ref(body.to_step ?? null);
      if (!target) return invalid("to_step", `${body.to_step} is not on the path of the piece at work_order_ids.0`);
      if (!body.comment?.trim()) return invalid("comment", "A correction needs a comment saying why");
      for (const piece of moved) {
        piece.history.push(transition({ ...common, kind: "correction", from_step: ref(piece.stepKey), to_step: target }));
        piece.stepKey = target.key;
        piece.status = "active";
        piece.inRework = false;
      }
      return respond();
    }

    const step = STEPS.find((s) => s.key === body.at_step);
    if (!step) return { ok: false, status: 409, detail: "Some pieces cannot make this move" };
    // Each piece that can't make the move, named under its place in the body (erp-api `moves.service.ts:236-259`).
    const mismatched = moved.flatMap((piece, index) => {
      const reason = piece.status !== "active" ? `is ${piece.status}` : piece.stepKey !== step.key ? `is at ${piece.stepKey}, not ${step.key}` : null;
      return reason ? [{ path: `work_order_ids.${index}`, message: `${piece.number}/${piece.quantity} ${reason}` }] : [];
    });
    if (mismatched.length > 0) return { ok: false, status: 409, detail: "Some pieces cannot make this move", errors: mismatched };

    if (body.kind === "pass" && body.inspected === false) {
      if (!step.sampling) return { ok: false, status: 409, detail: "This step doesn't sample, so every piece is inspected" };
    } else {
      const problems = gate(body, step);
      if (problems.length) return { ok: false, status: 400, errors: problems };
    }

    if (body.kind === "pass") {
      for (const piece of moved) {
        piece.history.push(transition({ ...common, kind: "pass", from_step: ref(step.key), to_step: ref(nextKey(step.key)), inspected: body.inspected ?? true }));
        advance(piece, step.key);
      }
      return respond();
    }

    const defect = step.defects.find((d) => d.defect_id === body.defect_id)!;
    const outcome = body.outcome ?? defect.outcome;
    const reworkTo = outcome === "rework" ? (body.rework_to ?? defect.rework_to) : null;
    const overridden = outcome !== defect.outcome || (outcome === "rework" && reworkTo !== defect.rework_to);
    if (overridden && !body.override_reason) return invalid("override_reason", "required when the outcome or rework target is overridden");

    for (const piece of moved) {
      if (outcome === "rework") {
        piece.stepKey = reworkTo;
        piece.inRework = true;
      } else if (outcome === "scrap") {
        piece.stepKey = null;
        piece.status = "scrapped";
        piece.inRework = false;
      } else {
        advance(piece, step.key);
      }
      piece.history.push(
        transition({
          ...common,
          kind: "fail",
          outcome,
          from_step: ref(step.key),
          to_step: ref(piece.stepKey),
          defect: { id: defect.defect_id, key: defect.key, name: defect.name },
          override_reason: body.override_reason ?? null,
        }),
      );
    }
    return respond();
  }

  const store = {
    group(id: string): Answer<Group> {
      const members = [...pieces.values()].filter((piece) => piece.groupId === id);
      if (members.length === 0) return { ok: false, status: 404, detail: "Group not found" };
      const count = (status: PieceStatus) => members.filter((piece) => piece.status === status).length;
      return {
        ok: true,
        body: {
          id,
          workflow: WORKFLOW,
          source: { type: "order_line", id: uuid("33333333", 1) },
          product_id: null,
          customer_id: null,
          quantity: members.length,
          pieces: { active: count("active"), finished: count("finished"), scrapped: count("scrapped") },
          steps: STEPS.map((s) => {
            const here = members.filter((piece) => piece.status === "active" && piece.stepKey === s.key);
            const { latest, ...checks } = checksAt(s.key, members);
            return {
              key: s.key,
              name: s.name,
              count: here.length,
              in_rework: here.filter((piece) => piece.inRework).length,
              ...checks,
              latest_check: latest ? { actor: latest.actor, partner: latest.partner, created_at: latest.created_at, photos: latest.photos } : null,
            };
          }),
        },
      };
    },

    pieces(params: URLSearchParams, viewer: Viewer = EVERYTHING): Answer<Page<WorkOrderListItem>> {
      const filters = readFilters(params, LIST_KEYS);
      if (isAnswer(filters)) return filters;
      const limit = Number(params.get("limit") ?? 50);
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) return invalid("limit", "must be 1 to 200");
      const offset = Number(params.get("cursor") ?? 0);
      if (!Number.isInteger(offset) || offset < 0) return invalid("cursor", "Invalid cursor");
      const groupId = params.get("group_id");
      const stepKey = params.get("step_key");
      const status = params.get("status");
      const order = lineOrder(filters.sort);
      const all = [...pieces.values()]
        .filter(
          (piece) =>
            (!groupId || piece.groupId === groupId) &&
            (!stepKey || piece.stepKey === stepKey) &&
            (!status || piece.status === status) &&
            picks(piece, filters, viewer),
        )
        .sort((a, b) => order(a.groupId, b.groupId) || a.number - b.number);
      const data = all.slice(offset, offset + limit).map((piece) => listItem(piece, viewer));
      return { ok: true, body: { data, next_cursor: offset + limit < all.length ? String(offset + limit) : null } };
    },

    /**
     * `GET /workflow/work-orders/counts` (erp-api `work-orders.service.ts:555-605`): every step in path order, zeros
     * included, counting the active pieces the filters pick; `workable` is 0 without `workflow.move`.
     */
    counts(params: URLSearchParams, viewer: Viewer = EVERYTHING): Answer<StepCounts> {
      const filters = readFilters(params, COUNTS_KEYS);
      if (isAnswer(filters)) return filters;
      if (filters.workflowId === null) return invalid("workflow_id", "Invalid input: expected string, received undefined");
      if (filters.workflowId === UNSAVED_WORKFLOW_ID) return { ok: true, body: { steps: [] } };
      if (filters.workflowId !== WORKFLOW.id) return { ok: false, status: 404, detail: "Workflow not found" };
      const active = [...pieces.values()].filter((piece) => piece.status === "active" && picks(piece, filters, viewer));
      const mayMove = can(viewer, "workflow.move");
      return {
        ok: true,
        body: {
          steps: STEPS.map(({ key, name }) => {
            const here = active.filter((piece) => piece.stepKey === key);
            return {
              key,
              name,
              active: here.length,
              in_rework: here.filter((piece) => piece.inRework).length,
              workable: mayMove ? here.filter(mayWork).length : 0,
              held: here.filter((piece) => heldFor(piece) !== null).length,
            };
          }),
        },
      };
    },

    /**
     * `GET /workflow/work-orders/groups` (erp-api `work-orders.service.ts:612`): one row per line with active pieces the
     * filters pick at the step, paged by line. A cursor is kept to the sort it was made for.
     */
    stepGroups(params: URLSearchParams, viewer: Viewer = EVERYTHING): Answer<Page<StepGroup>> {
      const filters = readFilters(params, GROUPS_KEYS);
      if (isAnswer(filters)) return filters;
      if (filters.workflowId === null) return invalid("workflow_id", "Invalid input: expected string, received undefined");
      const stepKey = params.get("step_key");
      if (stepKey === null) return invalid("step_key", "Invalid input: expected string, received undefined");
      const limit = Number(params.get("limit") ?? 50);
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) return invalid("limit", "must be 1 to 200");
      const cursor = params.get("cursor");
      const [madeFor, at] = cursor?.split("@") ?? [filters.sort, "0"];
      const offset = Number(at);
      if (madeFor !== filters.sort || !Number.isInteger(offset) || offset < 0) return invalid("cursor", "Invalid cursor: made for another sort or list");
      const here = [...pieces.values()].filter((piece) => piece.status === "active" && piece.stepKey === stepKey && picks(piece, filters, viewer));
      const ids = [...new Set(here.map((piece) => piece.groupId))].sort(lineOrder(filters.sort));
      const mayMove = can(viewer, "workflow.move");
      const data = ids.slice(offset, offset + limit).map((id) => {
        const mine = here.filter((piece) => piece.groupId === id);
        const reasons = mine.map(heldFor).filter((reason) => reason !== null);
        return {
          group: summary(id, viewer),
          count: mine.length,
          in_rework: mine.filter((piece) => piece.inRework).length,
          workable: mayMove ? mine.filter(mayWork).length : 0,
          to_inspect: 0,
          held: reasons.length,
          held_reason: reasons.includes("waiting_for_payment") ? "waiting_for_payment" : (reasons[0] ?? null),
          // A line is on one version, so its pieces at the step share one skill (erp-api `work-orders.service.ts:665`).
          missing_skill: mine.map((piece) => missingSkill(piece, viewer)).find((skill) => skill !== null) ?? null,
        };
      });
      return { ok: true, body: { data, next_cursor: offset + limit < ids.length ? `${filters.sort}@${offset + limit}` : null } };
    },

    /** `GET /workflow/groups/{id}/moves`: one item per action, newest first, counts over every page. */
    moves(groupId: string, params: URLSearchParams): Answer<MoveHistory> {
      const extra = [...params.keys()].find((key) => !MOVES_KEYS.includes(key));
      if (extra) return invalid(extra, `Unrecognized key: "${extra}"`);
      const only = params.get("only");
      if (only !== null && only !== "fails") return invalid("only", 'Invalid option: expected "fails"');
      const limit = Number(params.get("limit") ?? 50);
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) return invalid("limit", "must be 1 to 200");
      const offset = Number(params.get("cursor") ?? 0);
      if (!Number.isInteger(offset) || offset < 0) return invalid("cursor", "Invalid cursor");
      const members = [...pieces.values()].filter((piece) => piece.groupId === groupId);
      if (members.length === 0) return { ok: false, status: 404, detail: "Group not found" };

      const byMove = new Map<string, Row[]>();
      for (const piece of members) {
        for (const move of piece.history) byMove.set(move.move_id, [...(byMove.get(move.move_id) ?? []), { piece, move }]);
      }
      const all = [...byMove.values()]
        .map((rows) => ({ action: actionOf(rows), fail: rows.some(isFailRow) }))
        .sort((a, b) => b.action.created_at.localeCompare(a.action.created_at) || b.action.id.localeCompare(a.action.id));
      const kept = only === "fails" ? all.filter((one) => one.fail) : all;
      return {
        ok: true,
        body: {
          data: kept.slice(offset, offset + limit).map((one) => one.action),
          next_cursor: offset + limit < kept.length ? String(offset + limit) : null,
          counts: { all: all.length, fails: all.filter((one) => one.fail).length },
        },
      };
    },

    /**
     * `GET /workflow/moves` (erp-api `move-history.ts` `listMoves`, `work-orders.service.ts:725`): the filters pick
     * the moves, each listed whole, with every line it touched in the order it moved them, its count of pieces
     * there and the partner it counts for there. Newest first, paged by move.
     */
    moveList(params: URLSearchParams, viewer: Viewer = EVERYTHING): Answer<Page<MoveListItem>> {
      const lines = readFilters(params, MOVE_LIST_KEYS);
      if (isAnswer(lines)) return lines;
      const read = readRows(params, MOVE_LIST_KEYS, "moves");
      if ("ok" in read) return read;
      const kind = params.get("kind");
      if (kind !== null && !KINDS.includes(kind)) return invalid("kind", `Invalid option: expected one of ${KINDS.join(", ")}`);
      const rows = allRows();
      const picked = new Set(
        rows
          .filter(
            (row) =>
              rowPicks(read.filters, row) &&
              (kind === null || row.move.kind === kind) &&
              (lines.workflowId === null || lines.workflowId === WORKFLOW.id) &&
              (lines.q === null || finds(row.piece.groupId, lines.q, viewer)),
          )
          .map((row) => row.move.move_id),
      );
      const byMove = new Map<string, Row[]>();
      for (const row of rows) if (picked.has(row.move.move_id)) byMove.set(row.move.move_id, [...(byMove.get(row.move.move_id) ?? []), row]);
      const all = [...byMove.values()].map((moveRows) => moveItem(moveRows, viewer)).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
      const { limit, offset } = read;
      return { ok: true, body: { data: all.slice(offset, offset + limit), next_cursor: offset + limit < all.length ? `moves@${offset + limit}` : null } };
    },

    /**
     * `GET /workflow/transitions` (`work-orders.service.ts`): one row per piece moved, naming the piece. Newest first,
     * except one move's rows (`move_id`), which come in piece number order.
     */
    transitions(params: URLSearchParams): Answer<Page<TransitionListItem>> {
      const read = readRows(params, TRANSITION_KEYS, "transitions");
      if ("ok" in read) return read;
      const byPiece = (a: Row, b: Row) => a.piece.number - b.piece.number || a.move.id.localeCompare(b.move.id);
      const all = allRows()
        .filter((row) => rowPicks(read.filters, row))
        .sort(read.filters.moveId === null ? (a, b) => newestFirst(a.move, b.move) : byPiece);
      const { limit, offset } = read;
      return {
        ok: true,
        body: {
          data: all.slice(offset, offset + limit).map(({ piece, move }) => ({
            ...structuredClone(move),
            work_order: { id: piece.id, label: `${piece.number}/${piece.quantity}` },
          })),
          next_cursor: offset + limit < all.length ? `transitions@${offset + limit}` : null,
        },
      };
    },

    /**
     * `GET /workflow/moves/actors` (erp-api `move-history.ts` `listActors`): everyone who has made a move, by name
     * then id, each with the partners they moved for (the fake's stand-in for the partners they belong to now).
     * `kind` is `partner` for anyone who moved for a partner, the fake's stand-in for the person's own kind.
     */
    actors(params: URLSearchParams): Answer<{ data: MoveActor[] }> {
      const extra = [...params.keys()].find((key) => key !== "workflow_id");
      if (extra) return invalid(extra, `Unrecognized key: "${extra}"`);
      const workflowId = params.get("workflow_id");
      if (workflowId !== null && workflowId !== WORKFLOW.id) return { ok: true, body: { data: [] } };
      const people = new Map<string, { name: string; partner: boolean; partners: Map<string, string> }>();
      for (const { move } of allRows()) {
        const person = people.get(move.actor.id) ?? { name: move.actor.name, partner: false, partners: new Map<string, string>() };
        if (movers.has(move.move_id) && move.partner) {
          person.partner = true;
          person.partners.set(move.partner.id, move.partner.name);
        }
        people.set(move.actor.id, person);
      }
      const data = [...people.entries()]
        .map(([id, person]) => ({
          id,
          name: person.name,
          kind: person.partner ? ("partner" as const) : ("staff" as const),
          partners: [...person.partners.entries()].map(([partnerId, name]) => ({ id: partnerId, name })).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
        }))
        .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
      return { ok: true, body: { data } };
    },

    version(id: string, number: number): Answer<WorkflowVersion> {
      if (id !== WORKFLOW.id || number !== WORKFLOW.version) return { ok: false, status: 404, detail: "Workflow version not found" };
      return { ok: true, body: { workflow_id: id, number, created_at: createdAt(), steps: structuredClone(STEPS), payout_step: "finish" } };
    },

    piece(id: string): Answer<WorkOrderDetail> {
      const piece = pieces.get(id);
      if (!piece) return { ok: false, status: 404, detail: "Work order not found" };
      return {
        ok: true,
        body: {
          ...base(piece),
          to_inspect: null,
          path: STEPS.map(({ key, name }) => ({ key, name })),
          sop: STEPS.find((s) => s.key === piece.stepKey)?.sop_file_version_id ? SOP : null,
          history: structuredClone(piece.history),
        },
      };
    },

    /** This step now needs a skill the caller doesn't hold, so its pieces can't be worked. */
    requireSkill(stepKey: string): void {
      skilled.add(stepKey);
    },

    /** This line is now an assembly whose parts aren't ready, so its active pieces are held. */
    waitForParts(groupId: string): void {
      waitingParts.add(groupId);
    },

    /** `POST /workflow/moves`, with erp-api's one-time `Idempotency-Key`. */
    move(body: MoveBody, key: string | null): Answer<MoveResponse> {
      const input = JSON.stringify(body);
      const seen = key ? keys.get(key) : undefined;
      if (seen) {
        return seen.input === input ? { ok: true, body: seen.body } : { ok: false, status: 409, code: "idempotency_key_reused", detail: "Idempotency key reused with a different request" };
      }
      const answer = run(body);
      if (answer.ok && key) keys.set(key, { input, body: answer.body });
      return answer;
    },

    /**
     * A partner's view of a job's pieces (erp-api `partner-jobs.service.ts` `detail`): its own steps with their
     * rules and what was checked there since `since` (the hand-over), and every piece but cancelled ones with
     * its stage. Null `since` is an offer: nothing counted, no last moves. Null for a group with no pieces.
     */
    partnerView(groupId: string, partnerId: string, since: string | null): Pick<PartnerJobDetail, "steps" | "work_orders"> | null {
      const all = members(groupId);
      if (all.length === 0) return null;
      const counted = since === null ? [] : all.map((piece) => ({ ...piece, history: piece.history.filter((move) => move.created_at >= since) }));
      return {
        steps: PARTNER_STEPS.map((s) => {
          const here = all.filter((piece) => piece.status === "active" && piece.stepKey === s.key);
          const { latest, defects, ...checks } = checksAt(s.key, counted);
          return {
            key: s.key,
            name: s.name,
            // erp-api reads the step type's description live (`partner-response.ts` `partnerStepRulesSchema`).
            description: s.step_type.description,
            sop_file_version_id: s.sop_file_version_id,
            checklist: s.checklist,
            defects: s.defects.map((d) => ({ id: d.defect_id, key: d.key, name: d.name, description: d.description, outcome: d.outcome, rework_to: d.rework_to })),
            rework_targets: s.rework_targets.map((key) => ({ key, name: ref(key)?.name ?? key })),
            pass: s.pass,
            fail: s.fail,
            sampling: s.sampling,
            count: here.length,
            in_rework: here.filter((piece) => piece.inRework).length,
            ...checks,
            defect_counts: defects,
            latest_check: latest
              ? { move_id: latest.move_id, actor: actorFor(latest.move_id, latest.actor.name, partnerId), created_at: latest.created_at, photos: latest.photos }
              : null,
          };
        }),
        work_orders: all
          .sort((a, b) => a.number - b.number)
          .flatMap((piece) => {
            if (piece.status === "cancelled") return [];
            const last = since === null ? undefined : piece.history.at(-1);
            return [
              {
                id: piece.id,
                label: `${piece.number}/${piece.quantity}`,
                status: piece.status,
                step_key: piece.stepKey,
                to_inspect: null,
                in_rework: piece.status === "active" && piece.inRework,
                stage: stageOf(piece),
                last_move: last
                  ? {
                      kind: last.kind,
                      outcome: last.outcome,
                      from_step: last.from_step,
                      defect: last.defect,
                      created_at: last.created_at,
                      actor: actorFor(last.move_id, last.actor.name, partnerId),
                    }
                  : null,
              },
            ];
          }),
      };
    },

    /** `GET .../jobs/{groupId}/work-orders/{workOrderId}`: one piece of the job and every move it has had. */
    partnerPiece(groupId: string, id: string, partnerId: string): Answer<PartnerWorkOrder> {
      const piece = pieces.get(id);
      if (!piece || piece.groupId !== groupId) return { ok: false, status: 404, detail: "Work order not found" };
      const step = ref(piece.stepKey);
      return {
        ok: true,
        body: {
          id: piece.id,
          label: `${piece.number}/${piece.quantity}`,
          status: piece.status,
          step: step ? { key: step.key, name: step.name } : null,
          to_inspect: null,
          in_rework: piece.status === "active" && piece.inRework,
          path: STEPS.map(({ key, name }) => ({ key, name })),
          history: piece.history.map((move) => partnerTransition(move, partnerId)),
        },
      };
    },

    /** `GET .../jobs/{groupId}/moves` (erp-api `job-moves.service.ts`): staff's list, read as the partner reads it. */
    partnerMoves(groupId: string, params: URLSearchParams, partnerId: string, handedOverAt: string): Answer<PartnerMoveHistory> {
      const answer = store.moves(groupId, params);
      if (!answer.ok) return answer;
      return {
        ok: true,
        body: {
          data: answer.body.data.map((action) => {
            const actor = actorFor(action.id, action.actor.name, partnerId);
            const own = actor.kind === "own";
            return {
              id: action.id,
              kind: action.kind,
              outcome: action.outcome,
              from_step: action.from_step,
              to_step: action.to_step,
              defect: action.defect,
              override_reason: own ? action.override_reason : null,
              comment: own ? action.comment : null,
              answers: action.answers.map((one) => ({ ...one, note: own ? one.note : null })),
              photos: action.photos,
              inspected: action.inspected,
              created_at: action.created_at,
              pieces: action.pieces,
              actor,
            };
          }),
          next_cursor: answer.body.next_cursor,
          counts: answer.body.counts,
          handed_over_at: handedOverAt,
        },
      };
    },

    /** A photo of a move on a piece of the group; any other is not found (erp-api `job-moves.service.ts` `photoUrl`). */
    partnerPhoto(groupId: string, moveId: string, fileVersionId: string): Answer<{ url: string; expires_at: string }> {
      const found = members(groupId).some((piece) =>
        piece.history.some((move) => move.move_id === moveId && move.photos.some((photo) => photo.file_version_id === fileVersionId)),
      );
      if (!found) return { ok: false, status: 404, detail: "Photo not found" };
      return { ok: true, body: { url: `https://storage.example.test/${fileVersionId}`, expires_at: new Date(now() + 5 * 60_000).toISOString() } };
    },

    /**
     * `POST /partner-portal/partners/{partnerId}/moves` (erp-api `moves.service.ts:211`, `:268-282`): a piece not on
     * a job the partner holds is not found, and a move at a workspace step is a 409. The move counts for the partner.
     */
    partnerMove(body: MoveBody, key: string | null, by: Mover, holds: (groupId: string) => boolean): Answer<MoveResponse> {
      const input = JSON.stringify({ partner: by.partner.id, body });
      const seen = key ? keys.get(key) : undefined;
      if (seen) {
        return seen.input === input ? { ok: true, body: seen.body } : { ok: false, status: 409, code: "idempotency_key_reused", detail: "Idempotency key reused with a different request" };
      }
      const moving = body.work_order_ids.map((id) => pieces.get(id));
      if (moving.some((piece) => !piece || !holds(piece.groupId))) return { ok: false, status: 404, detail: "Work order not found" };
      const partnerStep = (stepKey: string | null | undefined) => STEPS.find((s) => s.key === stepKey)?.done_by === "partner";
      const touched = body.kind === "correction" ? moving.flatMap((piece) => [piece!.stepKey, body.to_step]) : [body.at_step];
      if (touched.some((stepKey) => !partnerStep(stepKey))) return { ok: false, status: 409, detail: "Some pieces would move at the workspace's own steps" };
      const answer = run(body, by);
      if (answer.ok && key) keys.set(key, { input, body: answer.body });
      return answer;
    },
  };
  return store;
}

export type ProductionStore = ReturnType<typeof createProductionStore>;
