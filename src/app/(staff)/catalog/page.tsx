import { redirect } from "next/navigation";

/** Until Products ships, Catalog opens its first built page. */
export default function CatalogRoute() {
  redirect("/catalog/materials");
}
