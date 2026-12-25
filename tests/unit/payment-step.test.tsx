import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchEligiblePaymentMethods = vi.fn();
const fetchCheckoutBankAccounts = vi.fn();
const confirmPayment = vi.fn();
const createPaymentIntent = vi.fn();
vi.mock("@/lib/api/checkout-client", () => ({
  fetchEligiblePaymentMethods: (...args: unknown[]) => fetchEligiblePaymentMethods(...args),
  fetchCheckoutBankAccounts: (...args: unknown[]) => fetchCheckoutBankAccounts(...args),
  confirmPayment: (...args: unknown[]) => confirmPayment(...args),
  createPaymentIntent: (...args: unknown[]) => createPaymentIntent(...args),
}));

// PayHereCheckoutButton has its own full test coverage for the real PayHere
// SDK flow (payhere-checkout-button.test.tsx) — stubbed here to a simple
// control surface so this file can test PaymentStep's own retry-intent
// logic directly, without re-simulating the SDK.
vi.mock("@/components/storefront/checkout/payhere-checkout-button", () => ({
  PayHereCheckoutButton: ({ onFailed, onSucceeded }: { onFailed: (reason: string) => void; onSucceeded: () => void }) => (
    <div>
      <button type="button" onClick={() => onFailed("Your payment was declined. Please try another method.")}>
        Simulate PayHere decline
      </button>
      <button type="button" onClick={onSucceeded}>
        Simulate PayHere success
      </button>
    </div>
  ),
}));

const { PaymentStep } = await import("@/components/storefront/checkout/payment-step");
const { useCheckoutStore } = await import("@/lib/stores/checkout-store");

const staleIntent = {
  providerReference: "payhere_stale_order",
  amount: 1000,
  currency: "LKR",
  provider: "payhere",
  clientPayload: { merchant_id: "1", hash: "stale-hash" },
};

const freshIntent = {
  providerReference: "payhere_fresh_order",
  amount: 1000,
  currency: "LKR",
  provider: "payhere",
  clientPayload: { merchant_id: "1", hash: "fresh-hash" },
};

function renderStep() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <PaymentStep />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  fetchEligiblePaymentMethods.mockReset().mockResolvedValue([{ method: "Card", label: "Card" }]);
  fetchCheckoutBankAccounts.mockReset().mockResolvedValue([]);
  confirmPayment.mockReset();
  createPaymentIntent.mockReset().mockResolvedValue(freshIntent);
  useCheckoutStore.setState({
    address: { recipientName: "Nimal Perera", phone: "+94712345678", line1: "12 Galle Rd", city: "Colombo" },
    fulfilmentMethod: "Delivery",
    paymentMethod: "Card",
    intent: staleIntent,
  });
});

afterEach(() => {
  useCheckoutStore.setState({ address: null, fulfilmentMethod: null, paymentMethod: null, intent: null });
});

describe("PaymentStep — PayHere retry", () => {
  it("discards the stale intent and requests a fresh one when PayHere reports a decline, so a retry can never reuse the failed order_id", async () => {
    renderStep();

    await userEvent.click(await screen.findByRole("button", { name: /Simulate PayHere decline/i }));

    await waitFor(() => expect(createPaymentIntent).toHaveBeenCalledWith("Colombo", "Card", "Delivery"));
    await waitFor(() => expect(useCheckoutStore.getState().intent?.providerReference).toBe("payhere_fresh_order"));
  });

  it("keeps the decline reason visible to the customer while the fresh intent is being requested", async () => {
    renderStep();

    await userEvent.click(await screen.findByRole("button", { name: /Simulate PayHere decline/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/declined/i);
  });

  it("never resends the same provider reference PayHere already declined", async () => {
    renderStep();

    await userEvent.click(await screen.findByRole("button", { name: /Simulate PayHere decline/i }));
    await waitFor(() => expect(createPaymentIntent).toHaveBeenCalledTimes(1));

    expect(useCheckoutStore.getState().intent?.providerReference).not.toBe(staleIntent.providerReference);
  });
});
