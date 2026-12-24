import { readApiError } from "@/lib/api/api-error";
import type { CheckoutBankAccount, DeliveryResolution, EligiblePaymentMethod, FulfilmentMethod, PaymentIntentResult, PaymentMethod, PickupLocation, SavedAddress } from "@/types/checkout";
import type { CheckoutAddressInput, PlaceOrderInput } from "@/validation/checkout.schema";

/**
 * Browser client for the checkout HTTP API (STORY-025). Non-2xx responses
 * throw ApiError carrying the server's message and `code`, so the wizard
 * can branch on typed failures (e.g. totals_changed → back to Payment).
 */

export async function fetchSavedAddresses(): Promise<SavedAddress[]> {
  const response = await fetch("/api/checkout/addresses", { credentials: "include" });
  if (!response.ok) throw await readApiError(response);
  const body = (await response.json()) as { addresses: SavedAddress[] };
  return body.addresses;
}

export async function validateAddress(input: {
  address: CheckoutAddressInput;
  guestEmail?: string;
  save?: boolean;
}): Promise<{ savedAddressId?: string }> {
  const response = await fetch("/api/checkout/address", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw await readApiError(response);
  return (await response.json()) as { savedAddressId?: string };
}

/** Address step's city autocomplete — typo-tolerant, deliverable cities only. Returns [] rather than throwing on a network hiccup; suggestions are a soft assist, never required to proceed. */
export async function fetchCitySuggestions(query: string): Promise<string[]> {
  const response = await fetch(`/api/checkout/cities?q=${encodeURIComponent(query)}`, { credentials: "include" });
  if (!response.ok) return [];
  const body = (await response.json()) as { cities: string[] };
  return body.cities;
}

export async function resolveDelivery(city: string): Promise<DeliveryResolution> {
  const response = await fetch("/api/checkout/delivery", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ city }),
  });
  if (!response.ok) throw await readApiError(response);
  return (await response.json()) as DeliveryResolution;
}

/** Story 4 (Payment Restriction). The Payment step's own read — eligible methods for the caller's current cart, already restriction-filtered server-side. */
export async function fetchEligiblePaymentMethods(): Promise<EligiblePaymentMethod[]> {
  const response = await fetch("/api/checkout/payment-methods", { credentials: "include" });
  if (!response.ok) throw await readApiError(response);
  return (await response.json()) as EligiblePaymentMethod[];
}

export async function createPaymentIntent(
  city: string | null,
  paymentMethod: PaymentMethod,
  fulfilmentMethod: FulfilmentMethod = "Delivery",
): Promise<PaymentIntentResult> {
  const response = await fetch("/api/checkout/payment/intent", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ city: city ?? undefined, paymentMethod, fulfilmentMethod }),
  });
  if (!response.ok) throw await readApiError(response);
  return (await response.json()) as PaymentIntentResult;
}

/** Export fulfilment flow. Null until an admin has configured a pickup location. */
export async function fetchPickupLocation(): Promise<PickupLocation | null> {
  const response = await fetch("/api/checkout/pickup-location", { credentials: "include" });
  if (!response.ok) throw await readApiError(response);
  return (await response.json()) as PickupLocation | null;
}

/** Export fulfilment flow. Every active bank account — shown once the customer chooses Bank Transfer. */
export async function fetchCheckoutBankAccounts(): Promise<CheckoutBankAccount[]> {
  const response = await fetch("/api/checkout/bank-accounts", { credentials: "include" });
  if (!response.ok) throw await readApiError(response);
  return (await response.json()) as CheckoutBankAccount[];
}

export async function confirmPayment(
  providerReference: string,
  outcome: "success" | "decline" | "timeout",
): Promise<{ status: "Succeeded" | "Failed"; failureReason: string | null }> {
  const response = await fetch("/api/payments/confirm", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ providerReference, outcome }),
  });
  if (!response.ok) throw await readApiError(response);
  return (await response.json()) as { status: "Succeeded" | "Failed"; failureReason: string | null };
}

/**
 * Polls the database's own view of a payment's status — used after a
 * provider's own onsite callback (e.g. PayHere's `onCompleted`) fires
 * client-side, which is never treated as proof of payment on its own;
 * only this (ultimately webhook-driven) status is.
 */
export async function fetchPaymentStatus(providerReference: string): Promise<{ status: "Pending" | "Succeeded" | "Failed" | "Refunded"; failureReason: string | null }> {
  const response = await fetch(`/api/payments/status?providerReference=${encodeURIComponent(providerReference)}`, { credentials: "include" });
  if (!response.ok) throw await readApiError(response);
  return (await response.json()) as { status: "Pending" | "Succeeded" | "Failed" | "Refunded"; failureReason: string | null };
}

/**
 * Diagnostic-only, fire-and-forget: forwards PayHere's onsite SDK's own
 * `onError` text so it shows up in application logs (it otherwise never
 * reaches our backend at all — see payment.schema.ts's
 * `payhereClientErrorSchema`). Never awaited by the caller and never
 * throws — a failure to report a failure must not itself surface as an
 * error to the customer.
 */
export function reportPayHereClientError(providerReference: string, message: string): void {
  const body = JSON.stringify({ providerReference, message });
  try {
    if (navigator.sendBeacon?.("/api/payments/payhere/client-error", new Blob([body], { type: "application/json" }))) return;
  } catch {
    // fall through to fetch
  }
  void fetch("/api/payments/payhere/client-error", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
}

export async function placeOrder(input: PlaceOrderInput): Promise<{ orderNumber: string; replayed: boolean }> {
  const response = await fetch("/api/checkout/place-order", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw await readApiError(response);
  return (await response.json()) as { orderNumber: string; replayed: boolean };
}
