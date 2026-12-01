import { notFound } from "next/navigation";

/** Anything under `/workflows/:id/...` has no page. */
export default function WorkflowSubpage() {
  notFound();
}
