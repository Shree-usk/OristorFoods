import { NextResponse } from "next/server";

import { validationErrorResponse } from "@/lib/api/responses";
import { payhereClientErrorSchema } from "@/validation/payment.schema";

/**
 * Diagnostic-only sink for PayHere onsite-SDK failures (see
 * payhere-checkout-button.tsx's `onError` handler and payment.schema.ts's
 * comment on `payhereClientErrorSchema`). Writes one structured console
 * line server-side so the error PayHere's own JS reports — currently
 * invisible to application logs, since it never touches our backend — is
 * actually captured, correlated by `providerReference` with the intent
 * creation log line in payhere-payment.provider.ts. No DB write, no auth
 * required (fires during guest checkout too); nothing beyond the order
 * reference and the provider's own error text is ever logged.
 */
export async function POST(request: Request) {
  const body: unknown = await request.json();
  const parsed = payhereClientErrorSchema.safeParse(body);
  if (!parsed.success) return validationErrorResponse(parsed.error);

  console.error("[payhere.client-error]", { providerReference: parsed.data.providerReference, message: parsed.data.message });

  return NextResponse.json({ ok: true });
}
