import { notFound } from "next/navigation";

/** Anything under `/catalog/...` that has no page of its own. */
export default function CatalogSubpage() {
  notFound();
}
