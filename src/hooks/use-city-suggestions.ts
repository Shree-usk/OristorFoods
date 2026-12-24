"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { fetchCitySuggestions } from "@/lib/api/checkout-client";
import { useDebouncedValue } from "@/hooks/use-debounced-value";

const MIN_QUERY_LENGTH = 2;
const DEBOUNCE_MS = 250;

/** Checkout Address step's city-field autocomplete — typo-tolerant, deliverable cities only (see shipping.repository.ts::findSuggestedCities). */
export function useCitySuggestions(rawQuery: string) {
  const query = useDebouncedValue(rawQuery.trim(), DEBOUNCE_MS);

  return useQuery({
    queryKey: ["city-suggestions", query],
    queryFn: () => fetchCitySuggestions(query),
    enabled: query.length >= MIN_QUERY_LENGTH,
    // Keep the previous keystroke's suggestions visible while the new
    // debounced query is in flight, rather than flashing an empty list.
    placeholderData: keepPreviousData,
  });
}
