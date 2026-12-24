import { NextResponse } from "next/server";

import { validationErrorResponse } from "@/lib/api/responses";
import { suggestCities } from "@/services/shipping.service";
import { citySuggestionsQuerySchema } from "@/validation/checkout.schema";

/**
 * The Address step's city-field autocomplete: typo-tolerant suggestions,
 * restricted to cities checkout can actually deliver to (see
 * shipping.repository.ts::findSuggestedCities). Deliberately returns
 * suggestions only — never a hard error for an unmatched city — the field
 * stays free text so a customer outside current coverage can still submit
 * it (and the existing delivery-zone coverage-gap report picks it up).
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const parsed = citySuggestionsQuerySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) return validationErrorResponse(parsed.error);

  const cities = await suggestCities(parsed.data.q);
  return NextResponse.json({ cities });
}
