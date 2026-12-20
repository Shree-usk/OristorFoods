// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as postClientError } from "@/app/api/payments/payhere/client-error/route";

function errorRequest(body: unknown) {
  return new Request("http://localhost/api/payments/payhere/client-error", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * PayHere's onsite SDK fails entirely client-side (see
 * payhere-checkout-button.tsx's `onError`) — this route is the only way
 * that failure ever reaches server-side application logs. Diagnostic only:
 * no DB write, so it's asserted purely against console output and the
 * response shape.
 */
describe("POST /api/payments/payhere/client-error", () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it("logs the providerReference and message, and never a secret", async () => {
    const response = await postClientError(errorRequest({ providerReference: "payhere_abc123", message: "Unable to initialize the payment at the moment." }));

    expect(response.status).toBe(200);
    expect(consoleError).toHaveBeenCalledWith(
      "[payhere.client-error]",
      { providerReference: "payhere_abc123", message: "Unable to initialize the payment at the moment." },
    );
  });

  it("400s when providerReference is missing", async () => {
    const response = await postClientError(errorRequest({ message: "Unable to initialize the payment at the moment." }));
    expect(response.status).toBe(400);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("400s when message is missing", async () => {
    const response = await postClientError(errorRequest({ providerReference: "payhere_abc123" }));
    expect(response.status).toBe(400);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("400s on an oversized message rather than logging an unbounded body", async () => {
    const response = await postClientError(errorRequest({ providerReference: "payhere_abc123", message: "x".repeat(501) }));
    expect(response.status).toBe(400);
    expect(consoleError).not.toHaveBeenCalled();
  });
});
