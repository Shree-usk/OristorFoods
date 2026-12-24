import { z } from "zod";

/** Payment payloads (STORY-026). */

export const confirmPaymentSchema = z.object({
  providerReference: z.string().trim().min(1, "Payment reference is required").max(128),
  /** Mock-provider outcome selector — a real gateway confirms on its own side. */
  outcome: z.enum(["success", "decline", "timeout"]),
});

export type ConfirmPaymentInput = z.infer<typeof confirmPaymentSchema>;

/**
 * Shape of the mock provider's webhook body, validated only AFTER its
 * signature has been verified (see mock-payment.provider.ts) — never
 * trust webhook content ahead of the signature check. A real gateway's
 * webhook envelope looks nothing like this; that provider would define
 * and validate its own shape behind the same PaymentProvider.handleWebhook
 * contract.
 */
export const mockWebhookPayloadSchema = z.object({
  providerReference: z.string().trim().min(1).max(128),
  outcome: z.enum(["success", "decline"]),
});

export type MockWebhookPayload = z.infer<typeof mockWebhookPayloadSchema>;

/** `GET /api/payments/status?providerReference=...` — the storefront polls this after a provider's onsite SDK reports completion, never trusting that report alone. */
export const paymentStatusQuerySchema = z.object({
  providerReference: z.string().trim().min(1).max(128),
});

export type PaymentStatusQuery = z.infer<typeof paymentStatusQuerySchema>;

/**
 * `POST /api/payments/payhere/client-error` — diagnostic-only: PayHere's
 * onsite SDK runs entirely in the browser, so a failure it reports via
 * `onError` (e.g. "Unable to initialize the payment at the moment.") never
 * otherwise reaches server-side application logs. This lets the checkout
 * button forward that text so it's actually visible in production logs,
 * correlated by `providerReference` with the intent-creation log line in
 * payhere-payment.provider.ts. Carries no credentials and no customer PII —
 * just the provider's own error string and the order reference.
 */
export const payhereClientErrorSchema = z.object({
  providerReference: z.string().trim().min(1).max(128),
  message: z.string().trim().min(1).max(500),
});

export type PayHereClientError = z.infer<typeof payhereClientErrorSchema>;
