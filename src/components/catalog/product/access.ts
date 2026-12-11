import type { MeResponse } from "@/lib/api/schema-types";
import { can } from "@/lib/auth/permissions";

/** What the person may see and do on a product's page. */
export interface ProductAccess {
  /** `catalog.write`: Edit, the Published switch, the More menu. */
  write: boolean;
  /** `customer.read` with `catalog.write`: Who sees it, which needs to find a customer. */
  chooseCustomer: boolean;
  /** `workflow.read`: the Workflow section is there at all. */
  workflowRead: boolean;
  /** `workflow.write`: Change and Use the category's. */
  workflowWrite: boolean;
  /** `file.read`: the model's name, what was measured on it, and Download. */
  fileRead: boolean;
  /** `file.write` with `catalog.write`: Upload a new model and Use this file. */
  fileWrite: boolean;
  /** `quote.create`: Try it asks for a price. Without it the ticket only says whether the configuration works. */
  quoteCreate: boolean;
  /** `pricing.read`: Try it shows the price step by step, not only the summary's lines. */
  pricingRead: boolean;
  /** `file.write`: Try it takes a model of its own. It is not a catalog change, so `catalog.write` isn't needed. */
  tryUpload: boolean;
}

export function productAccessOf(me: MeResponse | undefined): ProductAccess {
  const write = can(me, "catalog.write");
  return {
    write,
    chooseCustomer: write && can(me, "customer.read"),
    workflowRead: can(me, "workflow.read"),
    workflowWrite: can(me, "workflow.read") && can(me, "workflow.write"),
    fileRead: can(me, "file.read"),
    fileWrite: write && can(me, "file.write"),
    quoteCreate: can(me, "quote.create"),
    pricingRead: can(me, "pricing.read"),
    tryUpload: can(me, "file.write"),
  };
}
