import type { components, paths } from "./schema";

export type { paths };

type JsonOk<P extends keyof paths, M extends "get" | "post" | "put" | "patch"> = paths[P][M] extends {
  responses: { 200: { content: { "application/json": infer Body } } };
}
  ? Body
  : never;

type JsonCreated<P extends keyof paths, M extends "post"> = paths[P][M] extends {
  responses: { 201: { content: { "application/json": infer Body } } };
}
  ? Body
  : never;

/** `GET /me`: the signed-in user's kind, workspace, roles, permissions and memberships. */
export type MeResponse = JsonOk<"/me", "get">;

/** `GET /partner-portal/me`: a partner person and the partners they act for. */
export type PartnerMeResponse = JsonOk<"/partner-portal/me", "get">;

/** A partner's standing: setting up, approved or suspended. */
export type PartnerStatus = PartnerMeResponse["partners"][number]["status"];

/** A staff permission, as `/me` lists them. */
export type Permission = MeResponse["permissions"][number];

/** A partner person's role at one workshop. */
export type PartnerRole = PartnerMeResponse["partners"][number]["role"];

/** The routes partner pages may call: the partner portal's, and `/me`. */
export type PartnerPaths = {
  [P in keyof paths as P extends `/partner-portal/${string}` | "/me" ? P : never]: paths[P];
};

/** The notification routes: the feed both areas read. */
export type NotificationPaths = {
  [P in keyof paths as P extends "/notifications" | `/notifications/${string}` ? P : never]: paths[P];
};

type JsonBody<P extends keyof paths, M extends "post" | "put" | "patch"> = paths[P][M] extends {
  requestBody: { content: { "application/json": infer Body } };
}
  ? Body
  : never;

/** A refusal with its `code`, as the route documents it for that status, with its extension members. */
type CodedProblem<P extends keyof paths, M extends "post", S extends number, C extends string> = paths[P][M] extends {
  responses: Record<S, { content: { "application/problem+json": infer Body } }>;
}
  ? Extract<Body, { code: C }>
  : never;

/** One order as staff see it, from `GET /orders`. */
export type Order = JsonOk<"/orders", "get">["data"][number];

/** `GET /orders/counts`: how many orders each tab and needs-you reason holds. */
export type OrderCounts = JsonOk<"/orders/counts", "get">;

export type OrderState = Order["state"];
export type PaymentState = Order["payment"]["state"];
export type NeedsReason = Order["needs"][number];

/** `GET /orders`'s query: filters, search, sort and paging. */
export type OrderListQuery = NonNullable<paths["/orders"]["get"]["parameters"]["query"]>;
export type OrderSort = NonNullable<OrderListQuery["sort"]>;

/** `GET /orders/counts`'s query: the list's filters that don't pick a tab. */
export type OrderCountsQuery = NonNullable<paths["/orders/counts"]["get"]["parameters"]["query"]>;

/** `POST /orders/{id}/ship`: courier and tracking, or a label to buy. */
export type ShipBody = JsonBody<"/orders/{id}/ship", "post">;

/** `POST /orders/ship`: up to 25 orders, each with what shipping it alone takes. */
export type ShipManyBody = JsonBody<"/orders/ship", "post">;

/** One order's result from `POST /orders/ship`: the order, or what shipping it alone would have refused. */
export type BulkShipResult = JsonOk<"/orders/ship", "post">["results"][number];

/** `POST /orders/{id}/paid-by-hand`: a payment made outside the payment provider. */
export type PaidByHandBody = JsonBody<"/orders/{id}/paid-by-hand", "post">;

export type OrderLine = Order["lines"][number];
export type OrderPart = OrderLine["parts"][number];
export type LinePartner = NonNullable<OrderLine["partner"]>;

/** `POST /orders/{id}/cancel`: the reason, and the lines when not all of them. */
export type CancelOrderBody = JsonBody<"/orders/{id}/cancel", "post">;

/** `GET /workflow/groups/{id}`: a line's path, with how many pieces are at each step. */
export type Group = JsonOk<"/workflow/groups/{id}", "get">;

/** One piece in a work list, from `GET /workflow/work-orders`. */
export type WorkOrderListItem = JsonOk<"/workflow/work-orders", "get">["data"][number];

/** Why an active piece can't be passed or failed onward now, by anyone: its order waits for payment, or its parts. */
export type HoldReason = NonNullable<WorkOrderListItem["held"]>;

/** `GET /workflow/workflows`: a workflow with its current version (null before one is saved), its size and what uses it. */
export type WorkflowSummary = JsonOk<"/workflow/workflows", "get">["data"][number];

/** `GET /workflow/workflows/{id}`: a workflow with the steps of its current version. */
export type WorkflowDetail = JsonOk<"/workflow/workflows/{id}", "get">;

/** A step type as a saved step carries it: no `active`, no `used_by`. */
export type StepTypeRef = WorkflowStep["step_type"];

/** `GET /workflow/step-types/{id}`: a step type with every default (and what `POST`, `PUT` and `PATCH` answer). */
export type StepTypeDetail = JsonOk<"/workflow/step-types/{id}", "get">;
export type CreateStepTypeBody = JsonBody<"/workflow/step-types", "post">;
export type ReplaceStepTypeBody = JsonBody<"/workflow/step-types/{id}", "put">;

/** One defect a step type's defaults allow, with its outcome and the step type it goes back to. */
export type StepTypeDefaultDefect = StepTypeDetail["defects"][number];

/** A step type as the 409 `name_taken` of `POST /workflow/step-types` carries it: no defaults, no usage. */
export type NameTakenStepType = Pick<StepTypeDetail, "id" | "key" | "name" | "priced" | "active">;

/** `GET /workflow/step-types`: a step type with its defaults in short, whether it's on and what uses it. */
export type StepTypeListItem = JsonOk<"/workflow/step-types", "get">["data"][number];
export type StepTypeUsage = StepTypeListItem["used_by"];

/** `PUT /workflow/workflows/{id}/steps`: the steps in order, the payout step and the version they were edited from. */
export type SetStepsBody = JsonBody<"/workflow/workflows/{id}/steps", "put">;
export type StepInput = SetStepsBody["steps"][number];

/** One defect on a step, as `PUT /workflow/workflows/{id}/steps` takes it (`rework_to` only on a rework). */
export type StepDefect = NonNullable<StepInput["defects"]>[number];

/** `GET /workflow/work-orders/counts`: the active pieces at each step of one workflow. */
export type StepCounts = JsonOk<"/workflow/work-orders/counts", "get">;
export type StepCount = StepCounts["steps"][number];

/** `GET /workflow/work-orders/groups`: one order line at a step, with how many of its pieces are there. */
export type StepGroup = JsonOk<"/workflow/work-orders/groups", "get">["data"][number];

/** Whose a line is and when it's due; `order`, `claim` and `customer` are left out without the permission to read them. */
export type GroupSummary = StepGroup["group"];

/** How a work list is sorted: due soonest, due latest, priority band, or as the pieces started. */
export type PieceSort = "due_on" | "-due_on" | "priority" | "started";

/** `GET /workflow/work-orders/{id}`: one piece, its path and every move it has made. */
export type WorkOrderDetail = JsonOk<"/workflow/work-orders/{id}", "get">;
export type Transition = WorkOrderDetail["history"][number];

/** `GET /workflow/workflows/{id}/versions/{number}`: each step's checklist, defects and evidence. */
export type WorkflowVersion = JsonOk<"/workflow/workflows/{id}/versions/{number}", "get">;
export type WorkflowStep = WorkflowVersion["steps"][number];

/** The parts of a saved step that its rules are made of. */
export type ChecklistItem = WorkflowStep["checklist"][number];
export type Evidence = WorkflowStep["pass"];
export type Sampling = NonNullable<WorkflowStep["sampling"]>;
export type CustomerView = WorkflowStep["customer"];
export type SopRef = NonNullable<WorkflowStep["sop"]>;

/** `POST /workflow/moves`: pass, fail or correct pieces at once. */
export type MoveBody = JsonBody<"/workflow/moves", "post">;
export type MoveResponse = JsonOk<"/workflow/moves", "post">;

/** `GET /workflow/groups/{id}/moves`: a line's moves, one item per action, with counts over every page. */
export type MoveHistory = JsonOk<"/workflow/groups/{id}/moves", "get">;
export type LineAction = MoveHistory["data"][number];
export type ActionPiece = LineAction["pieces"][number];

/** `GET /workflow/moves`: every line's moves, one item per move, each with every line it touched. */
export type MoveListItem = JsonOk<"/workflow/moves", "get">["data"][number];
export type MoveListGroup = MoveListItem["groups"][number];
export type MoveListQueryParams = Omit<NonNullable<paths["/workflow/moves"]["get"]["parameters"]["query"]>, "limit" | "cursor">;

/** `GET /workflow/transitions`: one row per piece a move moved, naming the piece. */
export type TransitionListItem = JsonOk<"/workflow/transitions", "get">["data"][number];

/** `GET /workflow/defects`: every defect in the catalogue, turned-off ones too, by key; each with its defaults and what uses it. */
export type DefectListItem = JsonOk<"/workflow/defects", "get">["data"][number];
export type Defect = DefectListItem;
export type DefectUsage = DefectListItem["used_by"];

/** `GET /workflow/defects/{id}`: a defect with its defaults, without its usage (and what `POST`, `PUT` and `PATCH` answer). */
export type DefectDetail = JsonOk<"/workflow/defects/{id}", "get">;
export type CreateDefectBody = JsonBody<"/workflow/defects", "post">;
export type ReplaceDefectBody = JsonBody<"/workflow/defects/{id}", "put">;

/** A defect as the 409 `name_taken` of `POST /workflow/defects` carries it: no defaults, no usage. */
export type NameTakenDefect = Pick<DefectDetail, "id" | "key" | "name" | "active">;

/** `GET /workflow/skills`: a skill a step can require, archived ones included. */
export type WorkflowSkill = JsonOk<"/workflow/skills", "get">["data"][number];

/** `GET /workflow/moves/actors`: someone who has made a move, staff or a partner's person, with the partners they belong to now. Under `data`. */
export type MoveActor = JsonOk<"/workflow/moves/actors", "get">["data"][number];

/** `GET /partners/eligible`: who can take a job, and who can't with why. */
export type EligiblePartners = JsonOk<"/partners/eligible", "get">;

/** A job handed to a partner, as `POST /partners/jobs/{groupId}/withdraw` answers it. */
export type JobAssignment = JsonOk<"/partners/jobs/{groupId}/withdraw", "post">;

/** `POST /partners/jobs/{groupId}/offer`: who to offer a job to, and by when. */
export type OfferBody = JsonBody<"/partners/jobs/{groupId}/offer", "post">;

/** `POST /partners/jobs/{groupId}/reassign`: who takes the job, and what the last partner is owed. */
export type ReassignBody = JsonBody<"/partners/jobs/{groupId}/reassign", "post">;

/** One job as the partner sees it, from `GET /partner-portal/partners/{partnerId}/jobs`. */
export type PartnerJob = JsonOk<"/partner-portal/partners/{partnerId}/jobs", "get">["data"][number];

/** Whether a job is offered, accepted or finished. */
export type PartnerJobStatus = PartnerJob["status"];

/** One job with its pieces, from `GET /partner-portal/partners/{partnerId}/jobs/{groupId}`. */
export type PartnerJobDetail = JsonOk<"/partner-portal/partners/{partnerId}/jobs/{groupId}", "get">;

/** One piece of a partner's job and its moves, from `GET .../jobs/{groupId}/work-orders/{workOrderId}`. */
export type PartnerWorkOrder = JsonOk<"/partner-portal/partners/{partnerId}/jobs/{groupId}/work-orders/{workOrderId}", "get">;

/** A partner's job's moves, one item per action, from `GET .../jobs/{groupId}/moves`. */
export type PartnerMoveHistory = JsonOk<"/partner-portal/partners/{partnerId}/jobs/{groupId}/moves", "get">;

/** One comment on a partner's job as the partner reads it, from `GET .../jobs/{groupId}/comments`. */
export type PartnerJobComment = JsonOk<"/partner-portal/partners/{partnerId}/jobs/{groupId}/comments", "get">["data"][number];

/** `GET .../owed`: what a partner is owed, with its totals across every page, newest hand-over first. */
export type PartnerOwed = JsonOk<"/partner-portal/partners/{partnerId}/owed", "get">;

/** One job on the owed list: what it's worth, what payouts have paid and what's left. */
export type OwedJob = PartnerOwed["jobs"][number];

/** One payout to the partner, with what it paid per job, from `GET .../payouts`. */
export type PartnerPayout = JsonOk<"/partner-portal/partners/{partnerId}/payouts", "get">["data"][number];

export type PayoutStatus = PartnerPayout["status"];

/** Where the partner's payout account stands, from `GET .../payout-account`. */
export type PayoutAccountState = JsonOk<"/partner-portal/partners/{partnerId}/payout-account", "get">["state"];

/** `GET .../summary`: jobs finished in a range and the period before, pieces at the steps now; the money only for admins and owners. */
export type PartnerSummary = JsonOk<"/partner-portal/partners/{partnerId}/summary", "get">;

/** `GET .../jobs/counts`: how many jobs are offered, accepted, finished, late and due soon. */
export type PartnerJobCounts = JsonOk<"/partner-portal/partners/{partnerId}/jobs/counts", "get">;

/** `GET .../score`: the score out of 5 with its parts (0 to 1, null with nothing to go on) and the 50 newest ratings. */
export type PartnerScoreResponse = JsonOk<"/partner-portal/partners/{partnerId}/score", "get">;

/** `GET .../setup`: the steps the partner can do with their capacity, closed days and the option values it offers. */
export type PartnerSetup = JsonOk<"/partner-portal/partners/{partnerId}/setup", "get">;

/** One day of one step from `GET .../capacity-history`: pieces waiting, and the capacity as the partner set it. */
export type CapacityRow = JsonOk<"/partner-portal/partners/{partnerId}/capacity-history", "get">["data"][number];

/** One partner workshop as staff see it, from `GET /partners/{id}`; `GET /partners` lists the same shape. */
export type StaffPartner = JsonOk<"/partners/{id}", "get">;

/** `GET /partners/{id}/owed`: what a partner is owed as staff read it, with the order behind each job. */
export type StaffPartnerOwed = JsonOk<"/partners/{id}/owed", "get">;

/** One job on that list: the portal's fields, plus its order, why staff set its amount and whether the customer paid. */
export type StaffOwedJob = StaffPartnerOwed["jobs"][number];

/** The order and line a job is from; for a claim remake, the claimed ones. `line_position` counts from 0. */
export type JobOrder = NonNullable<StaffOwedJob["order"]>;

/** One payout as staff read it, from `GET /partners/{id}/payouts`: the portal's fields, plus why the provider refused and each job's order. */
export type StaffPayout = JsonOk<"/partners/{id}/payouts", "get">["data"][number];

/** `POST /partners/{id}/payouts`'s 409: the payout account isn't ready, or nothing is due. */
export type PayRefusedProblem = CodedProblem<"/partners/{id}/payouts", "post", 409, "payout_account_not_ready" | "nothing_due">;

/** One comment as staff read it, from `GET /orders/{id}/comments`, with the partner that reads it too, if any. */
export type OrderComment = JsonOk<"/orders/{id}/comments", "get">["data"][number];

/** `POST /orders/{id}/comments`: the body, its line, and who the box said would read it. The line decides who does. */
export type StaffCommentBody = JsonBody<"/orders/{id}/comments", "post">;

/** That post's 409 when someone else would read the comment now: `partner`, or null for staff alone. */
export type ReadersChangedProblem = CodedProblem<"/orders/{id}/comments", "post", 409, "readers_changed">;

/** One claim, from `GET /claims`. */
export type Claim = JsonOk<"/claims", "get">["data"][number];

/** `GET /search`: ⌘K's orders, customers, partners and help articles, at most 5 of each. */
export type SearchResponse = JsonOk<"/search", "get">;

/** `GET /ai/runs/{id}`: one of your AI runs, with its answer once done. */
export type AiRun = JsonOk<"/ai/runs/{id}", "get">;
export type AiRef = NonNullable<AiRun["answer"]>["refs"][number];
export type SuggestionKind = NonNullable<NonNullable<AiRun["answer"]>["action"]>["kind"];

/** `GET /reports/dashboard`: this week against last week, what needs attention, the pieces in production and the AI briefing. */
export type DashboardResponse = JsonOk<"/reports/dashboard", "get">;

/** `GET /reports/range`: the dashboard's numbers for any dates, the period before, and a point per bucket. */
export type DashboardRange = JsonOk<"/reports/range", "get">;

/** One bucket of a range: its numbers, and the same days of the period before. */
export type RangeSeriesPoint = DashboardRange["series"][number];

/** One kind of thing that needs attention, with its total and up to 20 items. */
export type AttentionGroup = DashboardResponse["attention"][number];

/** The dashboard's AI part: the latest briefing, or why AI is off. Only for staff who may read reports, payments and partners. */
export type AiSection = NonNullable<DashboardResponse["ai"]>;

/** One in-app notification, from `GET /notifications`. */
export type FeedEntry = JsonOk<"/notifications", "get">["data"][number];

/** `GET /catalog/products/{id}`: a product with its category, material, customer, options and parts (`GET /catalog/products` lists the same shape). */
export type Product = JsonOk<"/catalog/products/{id}", "get">;

/** Kept while callers move to `Product`. */
export type CatalogProduct = Product;

/** One option group a product offers: whether it is required, its default and the values it allows. */
export type ProductOption = Product["options"][number];

/** One product an assembly is made of, with how many and at which size. */
export type ProductPart = Product["parts"][number];

/** Whether a product is made to a customer's own file (`custom`), from its own file (`ready_made`) or put together from others (`assembly`). */
export type ProductKind = Product["kind"];

/** How a product is sized: not at all, a scale in a range, or named sizes. */
export type ProductSizing = Product["sizing"];

/** `GET /catalog/categories`: a category with the measures its products need, its workflow and what uses it; retired ones only with `include_retired`. */
export type Category = JsonOk<"/catalog/categories", "get">["data"][number];

/** `GET /catalog/option-groups`: an option group with its values, what uses it and whether it's retired. */
export type OptionGroup = JsonOk<"/catalog/option-groups", "get">["data"][number];

/** One value of an option group, with what uses it. */
export type OptionValue = OptionGroup["values"][number];

/** `GET /catalog/option-rules`: choosing a value excludes, or requires one of, the target values. */
export type OptionRule = JsonOk<"/catalog/option-rules", "get">["data"][number];

/** `POST /catalog/products/{id}/check`: a configuration accepted with its measures and material price, or refused with every reason. */
export type CheckResult = JsonOk<"/catalog/products/{id}/check", "post">;

/** `POST /pricing/quotes/preview`: what a configuration would cost, without saving a quote. */
export type PricePreview = JsonOk<"/pricing/quotes/preview", "post">;

/** `GET /workflow/products/{id}/workflow`: the workflow a product goes through, its own or its category's. */
export type ProductWorkflow = JsonOk<"/workflow/products/{id}/workflow", "get">;

export type CreateProductBody = JsonBody<"/catalog/products", "post">;
export type UpdateProductBody = JsonBody<"/catalog/products/{id}", "patch">;
export type ProductOptionsBody = JsonBody<"/catalog/products/{id}/options", "put">;
export type ProductPartsBody = JsonBody<"/catalog/products/{id}/parts", "put">;
export type CreateCategoryBody = JsonBody<"/catalog/categories", "post">;
export type UpdateCategoryBody = JsonBody<"/catalog/categories/{id}", "patch">;
export type CreateGroupBody = JsonBody<"/catalog/option-groups", "post">;
export type UpdateGroupBody = JsonBody<"/catalog/option-groups/{id}", "patch">;
export type CreateValueBody = JsonBody<"/catalog/option-groups/{id}/values", "post">;
export type UpdateValueBody = JsonBody<"/catalog/option-values/{id}", "patch">;
export type CreateRuleBody = JsonBody<"/catalog/option-rules", "post">;
export type CreateMaterialBody = JsonBody<"/catalog/materials", "post">;
export type UpdateMaterialBody = JsonBody<"/catalog/materials/{id}", "patch">;
export type PriceOverrideBody = JsonBody<"/catalog/materials/{id}/price-override", "put">;
export type CreateUnitBody = JsonBody<"/catalog/units", "post">;
export type UpdateUnitBody = JsonBody<"/catalog/units/{key}", "patch">;
export type CheckBody = JsonBody<"/catalog/products/{id}/check", "post">;
export type PreviewBody = JsonBody<"/pricing/quotes/preview", "post">;

/** `GET /pricing/step-types`: a step type with whether it is priced, has a default price and how many materials have their own. */
export type PricingStep = JsonOk<"/pricing/step-types", "get">["data"][number];

/** Where a priced step's cost shows in the customer's summary. */
export type QuoteGroup = NonNullable<PricingStep["summary_group"]>;

/** What `PATCH /pricing/step-types/{id}` answers: the step type without its counts. */
export type StepTypeResponse = JsonOk<"/pricing/step-types/{id}", "patch">;

/** `GET /pricing/step-types/{id}/prices`: a step's default price first, then each material's own. */
export type StepPrice = JsonOk<"/pricing/step-types/{id}/prices", "get">["data"][number];

/** `PUT /pricing/step-types/{id}/prices`: the material (left out for the default), the failure allowance and the blocks. */
export type StepPriceBody = JsonBody<"/pricing/step-types/{id}/prices", "put">;
export type PriceBlock = StepPriceBody["blocks"][number];

/** `GET /pricing/profile`: the workspace's margin, overhead per piece and how long quotes hold. */
export type PricingProfile = JsonOk<"/pricing/profile", "get">;

/** `GET /catalog/materials/{id}`: a material with its price, any price set by hand, and what uses it (`GET /catalog/materials` lists the same shape). */
export type Material = JsonOk<"/catalog/materials/{id}", "get">;

/** What uses a material: products, option values, step types and partners, retired ones included. */
export type MaterialUsage = Material["used_by"];

/** `GET /catalog/feed-metals`: a metal whose live price a material can follow. */
export type FeedMetal = JsonOk<"/catalog/feed-metals", "get">["data"][number];

/** `GET /catalog/feed-metals/{metal}/history`: a metal's recent prices. */
export type FeedMetalHistory = JsonOk<"/catalog/feed-metals/{metal}/history", "get">;

/** One unit from `GET /catalog/units`: seeded or the workspace's own, with what uses it (null for a seeded one). */
export type Unit = JsonOk<"/catalog/units", "get">["data"][number];
export type UnitUsage = NonNullable<Unit["used_by"]>;

/** What a unit measures: mass, volume, area, length or a count. */
export type Dimension = Unit["dimension"];

/** What uses an option value: products that offer it, how many rules name it, partners and workflows. */
export type OptionValueUsage = OptionValue["used_by"];

/** What uses an option group: the products that offer it. */
export type OptionGroupUsage = OptionGroup["used_by"];

/** A measure of a design file that a category can require: volume, surface area, a bounding-box side and so on. */
export type MeasureType = Category["required_measures"][number];

/** When a workflow step runs: always, or only when or unless one of some option values is picked. */
export type WorkflowRuns = WorkflowStep["runs"];

/** `GET /customers/{id}`: a customer with its group, payment terms and plan. */
export type Customer = JsonOk<"/customers/{id}", "get">;

/** `POST /customers`: a customer made in one go, with its addresses and a first person to invite. */
export type CustomerCreate = JsonBody<"/customers", "post">;

/** That post's 201: the customer, with the first person's invitation when the body asked for one (else null). */
export type CreatedCustomer = JsonCreated<"/customers", "post">;

/** An invitation staff just made, from `POST /customers` or `POST /customers/{id}/invitations`, with what became of its email. */
export type SentInvitation = NonNullable<CreatedCustomer["invitation"]>;

/** What became of an invitation's email: queued for sending, not sent for want of a customer site, or not sent. */
export type InvitationEmailStatus = SentInvitation["email_status"];

/** `GET /customers/{id}/addresses`: the saved shipping and billing addresses. */
export type CustomerAddresses = JsonOk<"/customers/{id}/addresses", "get">;

/** Where an order goes, as erp-api checks it. */
export type Address = NonNullable<CustomerAddresses["shipping_address"]>;

/** `GET /customers`'s query: search, status, group, band and paging. */
export type CustomerListQuery = NonNullable<paths["/customers"]["get"]["parameters"]["query"]>;

/** `PATCH /customers/{id}`: the name, status, group or workshop pick; only what's sent changes. */
export type CustomerUpdate = JsonBody<"/customers/{id}", "patch">;

/** `PUT /customers/{id}/addresses`: the addresses and VAT number; only what's sent changes, and null clears one. */
export type AddressesUpdate = JsonBody<"/customers/{id}/addresses", "put">;

/** `PUT /customers/{id}/payment-terms`: the terms as a whole; days default to 30 and the limit to none. */
export type PaymentTermsBody = JsonBody<"/customers/{id}/payment-terms", "put">;

/** `GET /payments/customers/{id}`: the terms, what the customer owes, and its open and overdue invoices. */
export type CustomerMoney = JsonOk<"/payments/customers/{id}", "get">;
export type CustomerInvoice = CustomerMoney["open_invoices"][number];

/** `GET /customers/groups`: a customer group to file a customer under, by name. */
export type CustomerGroupChoice = JsonOk<"/customers/groups", "get">["data"][number];

/** `GET /customers/bands`: a priority band, the default first. */
export type BandChoice = JsonOk<"/customers/bands", "get">["data"][number];

/** A delivery speed a quote can name, from `GET /pricing/quotes/delivery-speeds`; no surcharge, that comes with the quote. */
export type SpeedChoice = JsonOk<"/pricing/quotes/delivery-speeds", "get">["data"][number];

/** `POST /pricing/quotes`: a configuration of a product, for a customer. */
export type QuoteBody = JsonBody<"/pricing/quotes", "post">;

/** That post's answer: a saved quote (201) or why it can't be priced (200); openapi-fetch reads either as data. */
export type QuoteResult = JsonOk<"/pricing/quotes", "post"> | JsonCreated<"/pricing/quotes", "post">;

/** A saved quote as the customer would see it: summary lines, unit price, total and until when it holds. */
export type QuoteSummary = Extract<QuoteResult, { accepted: true }>["quote"];

/** One reason a configuration can't be priced. */
export type QuoteRefusal = Extract<QuoteResult, { accepted: false }>["reasons"][number];

export type SummaryLabel = QuoteSummary["lines"][number]["label"];

/** One shipping method's price for an order to an address, from `POST /orders/shipping-rates`. */
export type ShippingRate = JsonOk<"/orders/shipping-rates", "post">["data"][number];

/** `POST /orders`: a customer's quotes, the shipping method, and an address when not the saved one. */
export type PlaceOrderBody = JsonBody<"/orders", "post">;

/** The order `POST /orders` answers once placed. */
export type PlacedOrder = JsonCreated<"/orders", "post">;

/** That post's 409 when a quote's hold ran out and its price changed: each line's new quote, or why it can't be priced. */
export type PriceChangedProblem = CodedProblem<"/orders", "post", 409, "price_changed">;

/** `POST /auth/invitations/preview`: what an invitation link is, before the page shows a form. */
export type InvitationPreview = JsonOk<"/auth/invitations/preview", "post">;

/** One staff member from `GET /users`, with their roles and the skills they hold. */
export type StaffUser = JsonOk<"/users", "get">["data"][number];

/** A skill a person holds: its last day, and whether that has passed or the skill was archived. */
export type HeldSkill = StaffUser["skills"][number];

/** `GET /users`'s query: paging, status and search. */
export type UserListQuery = NonNullable<paths["/users"]["get"]["parameters"]["query"]>;

/** One staff invitation from `GET /users/invitations`, waiting or expired. */
export type StaffInvitation = JsonOk<"/users/invitations", "get">["data"][number];

/** `GET /users/invitations`'s query: paging and status. */
export type InvitationListQuery = NonNullable<paths["/users/invitations"]["get"]["parameters"]["query"]>;

/** `POST /users/invitations`: an email and the one role they get on accepting. */
export type InviteBody = JsonBody<"/users/invitations", "post">;

/** One role from `GET /roles`, with its permissions and how many people and invitations hold it. */
export type Role = JsonOk<"/roles", "get">["data"][number];

/** One permission from `GET /permissions`, described in words. */
export type PermissionInfo = JsonOk<"/permissions", "get">["data"][number];

/** One skill from `GET /skills`, with its counts and the steps that require it. */
export type Skill = JsonOk<"/skills", "get">["data"][number];

/** A skill one person holds, from `GET /users/{id}/skills`. */
export type UserSkill = JsonOk<"/users/{id}/skills", "get">["data"][number];

/** `PUT /users/{id}/skills`: every skill the person should hold, each with an optional last day. */
export type SetSkillsBody = JsonBody<"/users/{id}/skills", "put">;

// Chat. The staff routes and the partner routes (`/partner-portal/partners/{partnerId}/chat/...`) answer with the
// same shapes (erp-api `chat-response.ts`), so every type below is read from the staff route.

/** One conversation from `GET /chat/conversations`: kind, title, last message, unread counts and read-only state. */
export type ChatConversation = JsonOk<"/chat/conversations", "get">["data"][number];

/** A person in a conversation: staff, partner or customer, with their presence. */
export type ChatPerson = JsonOk<"/chat/people", "get">["data"][number];

/** `GET /chat/unread`: the unread totals the badge, the tiles and `unread.changed` carry. */
export type ChatUnreadTotals = JsonOk<"/chat/unread", "get">;

/** `GET /chat/conversations/{id}/messages`: a page of messages, with the first unread one. */
export type ChatHistoryPage = JsonOk<"/chat/conversations/{id}/messages", "get">;

/** One message, in the timeline, a thread or an event. */
export type ChatMessage = ChatHistoryPage["data"][number];

/** One followed thread from `GET /chat/threads`: its root, conversation, latest replies and unread count. */
export type ChatThreadItem = JsonOk<"/chat/threads", "get">["data"][number];

/** One message that mentions the caller, from `GET /chat/mentions`. */
export type ChatMentionItem = JsonOk<"/chat/mentions", "get">["data"][number];

/** One hit from `GET /chat/search`: the message, its conversation and a snippet marked with `<<` and `>>`. */
export type ChatSearchHit = JsonOk<"/chat/search", "get">["data"][number];

/** One emoji and the people who used it, from `GET /chat/messages/{id}/reactions`. */
export type ChatReactionPeople = JsonOk<"/chat/messages/{id}/reactions", "get">[number];

/** `POST /chat/conversations/{id}/messages`: the text, attachments, reply or thread, and the client's own id. */
export type ChatSendBody = JsonBody<"/chat/conversations/{id}/messages", "post">;

/** One live event on the chat socket's `event` channel. */
export type ChatEvent = components["schemas"]["ChatEvent"];

// The socket's handshake messages: the body of `ready`, of `error`, and the answer to a client message.
export type ChatReady = components["schemas"]["ChatReady"];
export type ChatRefusal = components["schemas"]["ChatRefusal"];
export type ChatAck = components["schemas"]["ChatAck"];

/** The 409 a write gets in a conversation the caller may read but no longer write in. */
export type ChatReadOnlyProblem = CodedProblem<"/chat/conversations/{id}/messages", "post", 409, "conversation_read_only">;
