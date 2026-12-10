"use client";

import { useSearch } from "./use-search";

/**
 * Finding a customer by name, for the new order page and a product's Who sees it. What `text` finds is `customers`; the three
 * states the screens word (`searching`, `noMatch`, `failed`) are worked out once here, so both say the same thing at the same
 * moment. `listing` is off while the results aren't wanted on screen (a closed list), and then none of the states is true.
 */
export function useCustomerSearch(text: string, listing = true) {
  const search = useSearch(text);
  const trimmed = text.trim();
  const active = listing && trimmed !== "";
  const customers = search.data?.customers ?? [];
  const failed = active && search.isError && search.settled;
  const searching = active && !failed && (!search.settled || !search.data);
  const noMatch = active && !failed && !searching && customers.length === 0;
  return { search, trimmed, customers, failed, searching, noMatch, active };
}
