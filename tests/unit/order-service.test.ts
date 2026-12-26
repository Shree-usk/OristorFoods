// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { createProduct } from "@/repositories/product.repository";
import type { CreateOrderInput } from "@/repositories/order.repository";
import type { OrderIntegrationEventPayload } from "@/services/order-integration.service";
import { registerOrderEventConsumer, resetOrderEventConsumerForTesting, mockErpSyncConsumer } from "@/services/order-integration.service";
import {
  IllegalOrderTransitionError,
  InsufficientStockError,
  OrderCancellationNotAllowedError,
  OrderForbiddenError,
  OrderNotFoundError,
} from "@/services/order.errors";
import {
  cancelOrder,
  createOrder,
  generateOrderNumber,
  getOrderForConfirmation,
  isTransitionAllowed,
  transitionOrderStatus,
} from "@/services/order.service";

let sequence = 0;

async function makeProduct(stockQuantity: number) {
  sequence += 1;
  return createProduct({
    sku: `ORD-SVC-SKU-${sequence}`,
    slug: `ord-svc-product-${sequence}`,
    name: `Order Svc Product ${sequence}`,
    status: "Published",
    stockQuantity,
  });
}

async function makePayment(amount: string) {
  sequence += 1;
  return prisma.payment.create({
    data: { provider: "mock", providerReference: `mock_ord-svc-${sequence}`, status: "Succeeded", amount, currency: "LKR" },
  });
}

async function makeCart() {
  sequence += 1;
  return prisma.cart.create({ data: { guestToken: `ord-svc-token-${sequence}` } });
}

function orderInput(overrides: Partial<Omit<CreateOrderInput, "orderNumber">> & Pick<Omit<CreateOrderInput, "orderNumber">, "idempotencyKey" | "paymentId" | "cartId" | "items">): Omit<CreateOrderInput, "orderNumber"> {
  return {
    userId: null,
    guestToken: "ord-svc-guest",
    guestEmail: "guest@test.com",
    subtotal: "100.00",
    deliveryCharge: "50.00",
    discount: "0.00",
    couponCode: null,
    discountLabel: null,
    couponRedemption: null,
    pointsRedeemed: 0,
    pointsRedemptionValue: "0.00",
    pointsRedemption: null,
    grandTotal: "150.00",
    rewardPointsEarned: 10,
    deliveryZoneName: "Western",
    estimatedDaysMin: 1,
    estimatedDaysMax: 3,
    shipRecipientName: "Test Guest",
    shipPhone: "+94 77 123 4567",
    shipLine1: "10 Test Lane",
    shipLine2: null,
    shipCity: "Colombo",
    shipDistrict: null,
    shipPostalCode: null,
    ...overrides,
  };
}

function lineFor(product: { id: string; name: string; sku: string }, quantity: number) {
  return {
    productId: product.id,
    productName: product.name,
    productSku: product.sku,
    unitPrice: "50.00",
    quantity,
    lineTotal: (50 * quantity).toFixed(2),
    rewardPointsEarned: quantity,
  };
}

async function makeVariant(productId: string, stockQuantity: number) {
  sequence += 1;
  return prisma.productVariant.create({
    data: {
      productId,
      sku: `ORD-SVC-VARIANT-SKU-${sequence}`,
      name: "100g",
      netWeightGrams: 100,
      price: "50.00",
      currency: "LKR",
      stockQuantity,
      isActive: true,
      inStock: true,
    },
  });
}

function lineForVariant(product: { id: string; name: string; sku: string }, variant: { id: string; name: string; sku: string }, quantity: number) {
  return {
    productId: product.id,
    productName: product.name,
    productSku: product.sku,
    variantId: variant.id,
    variantName: variant.name,
    variantSku: variant.sku,
    unitPrice: "50.00",
    quantity,
    lineTotal: (50 * quantity).toFixed(2),
    rewardPointsEarned: quantity,
  };
}

afterEach(async () => {
  resetOrderEventConsumerForTesting();
  // OrderIntegrationEvent cascades from Order, no separate cleanup needed.
  await prisma.orderStatusHistory.deleteMany();
  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.payment.deleteMany({ where: { providerReference: { startsWith: "mock_ord-svc-" } } });
  await prisma.cartItem.deleteMany();
  await prisma.cart.deleteMany({ where: { guestToken: { startsWith: "ord-svc-token-" } } });
  await prisma.productVariant.deleteMany({ where: { sku: { startsWith: "ORD-SVC-VARIANT-SKU-" } } });
  await prisma.product.deleteMany({ where: { sku: { startsWith: "ORD-SVC-SKU-" } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: "ord-svc-user-" } } });
});

describe("generateOrderNumber", () => {
  it("produces the ORS-YYYYMMDD-XXXXXX format with an unambiguous alphabet", () => {
    const number = generateOrderNumber(new Date("2026-09-28T12:00:00Z"));
    expect(number).toMatch(/^ORS-20260928-[0-9A-HJKMNP-TV-Z]{6}$/);
  });

  it("produces distinct values across calls", () => {
    const numbers = new Set(Array.from({ length: 50 }, () => generateOrderNumber()));
    expect(numbers.size).toBe(50);
  });
});

describe("createOrder", () => {
  it("creates the order, decrements stock, snapshots items, and clears the cart atomically", async () => {
    const product = await makeProduct(10);
    const payment = await makePayment("150.00");
    const cart = await makeCart();
    await prisma.cartItem.create({ data: { cartId: cart.id, productId: product.id, quantity: 2, unitPriceSnapshot: "50.00" } });

    const { order, replayed } = await createOrder(
      orderInput({ idempotencyKey: crypto.randomUUID(), paymentId: payment.id, cartId: cart.id, items: [lineFor(product, 2)] }),
    );

    expect(replayed).toBe(false);
    expect(order.orderNumber).toMatch(/^ORS-/);
    expect(order.items).toHaveLength(1);
    expect(order.items[0].productName).toBe(product.name);

    const liveProduct = await prisma.product.findUnique({ where: { id: product.id } });
    expect(liveProduct?.stockQuantity).toBe(8);

    const cartItems = await prisma.cartItem.findMany({ where: { cartId: cart.id } });
    expect(cartItems).toHaveLength(0);

    const history = await prisma.orderStatusHistory.findMany({ where: { orderId: order.id } });
    expect(history).toEqual([expect.objectContaining({ status: "Confirmed", actor: "system:checkout" })]);
  });

  it("rolls the whole transaction back on insufficient stock — no ghost order, no partial decrement, cart intact", async () => {
    const plenty = await makeProduct(10);
    const scarce = await makeProduct(1);
    const payment = await makePayment("150.00");
    const cart = await makeCart();

    await expect(
      createOrder(
        orderInput({
          idempotencyKey: crypto.randomUUID(),
          paymentId: payment.id,
          cartId: cart.id,
          items: [lineFor(plenty, 2), lineFor(scarce, 2)],
        }),
      ),
    ).rejects.toBeInstanceOf(InsufficientStockError);

    expect(await prisma.order.count()).toBe(0);
    const untouched = await prisma.product.findUnique({ where: { id: plenty.id } });
    expect(untouched?.stockQuantity).toBe(10); // the first line's decrement rolled back too
  });

  it("decrements a variant line's own stock, leaving the parent product's stock untouched", async () => {
    const product = await makeProduct(0); // parent has no stock of its own — irrelevant once variants exist
    const variant = await makeVariant(product.id, 5);
    const payment = await makePayment("150.00");
    const cart = await makeCart();

    const { order } = await createOrder(
      orderInput({ idempotencyKey: crypto.randomUUID(), paymentId: payment.id, cartId: cart.id, items: [lineForVariant(product, variant, 2)] }),
    );

    expect(order.items[0].variantId).toBe(variant.id);
    expect(order.items[0].variantName).toBe("100g");

    const liveVariant = await prisma.productVariant.findUnique({ where: { id: variant.id } });
    expect(liveVariant?.stockQuantity).toBe(3);
    const liveProduct = await prisma.product.findUnique({ where: { id: product.id } });
    expect(liveProduct?.stockQuantity).toBe(0);
  });

  it("rejects a variant line whose own stock is insufficient, even though the parent product's stock would cover it", async () => {
    const product = await makeProduct(100);
    const variant = await makeVariant(product.id, 1);
    const payment = await makePayment("150.00");
    const cart = await makeCart();

    await expect(
      createOrder(orderInput({ idempotencyKey: crypto.randomUUID(), paymentId: payment.id, cartId: cart.id, items: [lineForVariant(product, variant, 2)] })),
    ).rejects.toBeInstanceOf(InsufficientStockError);

    expect(await prisma.order.count()).toBe(0);
    const untouched = await prisma.productVariant.findUnique({ where: { id: variant.id } });
    expect(untouched?.stockQuantity).toBe(1);
  });

  it("replays idempotently: the same key returns the existing order and never decrements twice", async () => {
    const product = await makeProduct(10);
    const payment = await makePayment("150.00");
    const cart = await makeCart();
    const idempotencyKey = crypto.randomUUID();
    const input = orderInput({ idempotencyKey, paymentId: payment.id, cartId: cart.id, items: [lineFor(product, 2)] });

    const first = await createOrder(input);
    const second = await createOrder(input);

    expect(second.replayed).toBe(true);
    expect(second.order.id).toBe(first.order.id);

    const liveProduct = await prisma.product.findUnique({ where: { id: product.id } });
    expect(liveProduct?.stockQuantity).toBe(8);
    expect(await prisma.order.count()).toBe(1);
  });

  it("survives concurrent same-key requests: exactly one order, one decrement", async () => {
    const product = await makeProduct(10);
    const payment = await makePayment("150.00");
    const cart = await makeCart();
    const idempotencyKey = crypto.randomUUID();
    const input = orderInput({ idempotencyKey, paymentId: payment.id, cartId: cart.id, items: [lineFor(product, 2)] });

    // PGlite serializes connections, so this is sequential at the wire but
    // still exercises the P2002-on-idempotencyKey recovery path.
    const results = await Promise.allSettled([createOrder(input), createOrder(input)]);
    const fulfilled = results.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof createOrder>>> => r.status === "fulfilled");

    expect(fulfilled.length).toBeGreaterThanOrEqual(1);
    const orderIds = new Set(fulfilled.map((r) => r.value.order.id));
    expect(orderIds.size).toBe(1);
    expect(await prisma.order.count()).toBe(1);

    const liveProduct = await prisma.product.findUnique({ where: { id: product.id } });
    expect(liveProduct?.stockQuantity).toBe(8);
  });

  it("refuses an idempotent replay for a different owner", async () => {
    const product = await makeProduct(10);
    const payment = await makePayment("150.00");
    const cart = await makeCart();
    const idempotencyKey = crypto.randomUUID();
    await createOrder(orderInput({ idempotencyKey, paymentId: payment.id, cartId: cart.id, items: [lineFor(product, 2)] }));

    await expect(
      createOrder(orderInput({ idempotencyKey, guestToken: "someone-else", paymentId: payment.id, cartId: cart.id, items: [lineFor(product, 2)] })),
    ).rejects.toBeInstanceOf(OrderForbiddenError);
  });
});

describe("getOrderForConfirmation", () => {
  it("authorizes by guest token and rejects strangers", async () => {
    const product = await makeProduct(10);
    const payment = await makePayment("150.00");
    const cart = await makeCart();
    const { order } = await createOrder(
      orderInput({ idempotencyKey: crypto.randomUUID(), paymentId: payment.id, cartId: cart.id, items: [lineFor(product, 2)] }),
    );

    const found = await getOrderForConfirmation(order.orderNumber, null, "ord-svc-guest");
    expect(found.id).toBe(order.id);

    await expect(getOrderForConfirmation(order.orderNumber, null, "wrong-token")).rejects.toBeInstanceOf(OrderForbiddenError);
    await expect(getOrderForConfirmation(order.orderNumber, null, null)).rejects.toBeInstanceOf(OrderForbiddenError);
    await expect(getOrderForConfirmation("ORS-00000000-000000", null, "ord-svc-guest")).rejects.toBeInstanceOf(OrderNotFoundError);
  });
});

async function placeTestOrder(stockQuantity = 10, quantity = 2) {
  const product = await makeProduct(stockQuantity);
  const payment = await makePayment("150.00");
  const cart = await makeCart();
  const { order } = await createOrder(
    orderInput({ idempotencyKey: crypto.randomUUID(), paymentId: payment.id, cartId: cart.id, items: [lineFor(product, quantity)] }),
  );
  return { order, product, payment };
}

describe("isTransitionAllowed", () => {
  it("allows the happy-path pipeline in order", () => {
    expect(isTransitionAllowed("PendingConfirmation", "Confirmed")).toBe(true);
    expect(isTransitionAllowed("Confirmed", "Processing")).toBe(true);
    expect(isTransitionAllowed("Processing", "Dispatched")).toBe(true);
    expect(isTransitionAllowed("Dispatched", "Delivered")).toBe(true);
  });

  it("allows cancellation up through Processing, but not from Dispatched onward", () => {
    expect(isTransitionAllowed("PendingConfirmation", "Cancelled")).toBe(true);
    expect(isTransitionAllowed("Confirmed", "Cancelled")).toBe(true);
    expect(isTransitionAllowed("Processing", "Cancelled")).toBe(true);
    expect(isTransitionAllowed("Dispatched", "Cancelled")).toBe(false);
    expect(isTransitionAllowed("Delivered", "Cancelled")).toBe(false);
  });

  it("allows Returned only from Dispatched or Delivered", () => {
    expect(isTransitionAllowed("Dispatched", "Returned")).toBe(true);
    expect(isTransitionAllowed("Delivered", "Returned")).toBe(true);
    expect(isTransitionAllowed("Processing", "Returned")).toBe(false);
  });

  it("rejects the AC's named illegal jump and every terminal-state exit", () => {
    expect(isTransitionAllowed("Delivered", "PendingConfirmation")).toBe(false);
    expect(isTransitionAllowed("Cancelled", "Confirmed")).toBe(false);
    expect(isTransitionAllowed("Returned", "Delivered")).toBe(false);
  });

  it("rejects every self-transition", () => {
    const statuses = ["PendingConfirmation", "Confirmed", "Processing", "Dispatched", "Delivered", "Cancelled", "Returned"] as const;
    for (const status of statuses) expect(isTransitionAllowed(status, status)).toBe(false);
  });
});

describe("transitionOrderStatus", () => {
  it("moves a legal transition and records history with the given actor", async () => {
    const { order } = await placeTestOrder();
    const updated = await transitionOrderStatus(order.id, "Processing", "admin:test-admin");
    expect(updated.status).toBe("Processing");

    const history = await prisma.orderStatusHistory.findMany({ where: { orderId: order.id }, orderBy: { createdAt: "asc" } });
    expect(history.map((h) => h.status)).toEqual(["Confirmed", "Processing"]);
    expect(history[1].actor).toBe("admin:test-admin");
  });

  it("rejects an illegal transition and leaves the order untouched", async () => {
    const { order } = await placeTestOrder();
    await expect(transitionOrderStatus(order.id, "Delivered", "system:test")).rejects.toBeInstanceOf(IllegalOrderTransitionError);

    const untouched = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(untouched.status).toBe("Confirmed");
  });

  it("throws OrderNotFoundError for an unknown order id", async () => {
    await expect(transitionOrderStatus("does-not-exist", "Processing", "system:test")).rejects.toBeInstanceOf(OrderNotFoundError);
  });

  it("emits order.dispatched and order.delivered exactly once each (STORY-032) — previously no event fired for these at all", async () => {
    const { order } = await placeTestOrder();
    await transitionOrderStatus(order.id, "Processing", "system:test");
    await transitionOrderStatus(order.id, "Dispatched", "system:test");
    await transitionOrderStatus(order.id, "Delivered", "system:test");

    const events = await prisma.orderIntegrationEvent.findMany({ where: { orderId: order.id }, orderBy: { createdAt: "asc" } });
    expect(events.map((e) => e.eventType)).toEqual(["order.confirmed", "order.payment_confirmed", "order.dispatched", "order.delivered"]);
  });

  describe("Story 4 (Payment Restriction) — confirming a bank-transfer order", () => {
    async function makePendingPayment(amount: string) {
      sequence += 1;
      return prisma.payment.create({
        data: { provider: "bank_transfer", providerReference: `mock_ord-svc-${sequence}`, status: "Pending", amount, currency: "LKR" },
      });
    }

    it("flips the linked Payment from Pending to Succeeded — this IS the brief's own payment-verification workflow", async () => {
      const product = await makeProduct(10);
      const payment = await makePendingPayment("150.00");
      const cart = await makeCart();
      const { order } = await createOrder(
        orderInput({ idempotencyKey: crypto.randomUUID(), paymentId: payment.id, cartId: cart.id, items: [lineFor(product, 2)], paymentMethod: "BankTransfer", requiresManualReview: true }),
      );
      expect(order.status).toBe("PendingConfirmation");

      await transitionOrderStatus(order.id, "Confirmed", "admin:test-admin");

      const updatedPayment = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
      expect(updatedPayment.status).toBe("Succeeded");
    });

    it("never flips a Card payment's status — only BankTransfer orders get this treatment", async () => {
      // A manual-review PACKAGING selection (Story 3) can also land an
      // order in PendingConfirmation even when paid by Card — that
      // Payment is already Succeeded from the real (mock) confirm step
      // and must stay untouched here.
      const product = await makeProduct(10);
      const payment = await makePayment("150.00"); // provider "mock", status "Succeeded" by this file's own helper
      const cart = await makeCart();
      const { order } = await createOrder(
        orderInput({ idempotencyKey: crypto.randomUUID(), paymentId: payment.id, cartId: cart.id, items: [lineFor(product, 2)], paymentMethod: "Card", requiresManualReview: true }),
      );
      expect(order.status).toBe("PendingConfirmation");

      await transitionOrderStatus(order.id, "Confirmed", "admin:test-admin");

      const updatedPayment = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
      expect(updatedPayment.status).toBe("Succeeded"); // unchanged — it already was
    });

    it("leaves a CashOnDelivery order's Payment Pending — settlement happens outside this codebase's flow entirely", async () => {
      const product = await makeProduct(10);
      const payment = await makePendingPayment("150.00");
      const cart = await makeCart();
      const { order } = await createOrder(
        orderInput({ idempotencyKey: crypto.randomUUID(), paymentId: payment.id, cartId: cart.id, items: [lineFor(product, 2)], paymentMethod: "CashOnDelivery", requiresManualReview: true }),
      );
      expect(order.status).toBe("PendingConfirmation");

      await transitionOrderStatus(order.id, "Confirmed", "admin:test-admin");

      const updatedPayment = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
      expect(updatedPayment.status).toBe("Pending");
    });
  });
});

describe("cancelOrder", () => {
  it("restocks, refunds, and records history for an eligible order", async () => {
    const { order, product, payment } = await placeTestOrder(10, 3);
    const before = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(before.stockQuantity).toBe(7); // 10 - 3 decremented at order placement

    const result = await cancelOrder(order.orderNumber, null, "ord-svc-guest", "Changed my mind");
    expect(result.order.status).toBe("Cancelled");
    expect(result.refundOutcome).toBe("refunded");

    const restocked = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(restocked.stockQuantity).toBe(10);

    const updatedOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(updatedOrder.cancelledAt).not.toBeNull();
    expect(updatedOrder.cancellationReason).toBe("Changed my mind");

    const updatedPayment = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(updatedPayment.status).toBe("Refunded");

    const history = await prisma.orderStatusHistory.findMany({ where: { orderId: order.id }, orderBy: { createdAt: "asc" } });
    expect(history.map((h) => h.status)).toEqual(["Confirmed", "Cancelled"]);
    expect(history[1].actor).toBe("customer:guest");
  });

  it("rejects cancellation past Dispatched and leaves stock/payment untouched", async () => {
    const { order, product, payment } = await placeTestOrder(10, 2);
    await transitionOrderStatus(order.id, "Processing", "system:test");
    await transitionOrderStatus(order.id, "Dispatched", "system:test");

    await expect(cancelOrder(order.orderNumber, null, "ord-svc-guest", undefined)).rejects.toBeInstanceOf(OrderCancellationNotAllowedError);

    const untouchedProduct = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(untouchedProduct.stockQuantity).toBe(8);
    const untouchedPayment = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(untouchedPayment.status).toBe("Succeeded");
  });

  it("rejects a stranger's cancellation attempt", async () => {
    const { order } = await placeTestOrder();
    await expect(cancelOrder(order.orderNumber, null, "wrong-token", undefined)).rejects.toBeInstanceOf(OrderForbiddenError);
  });

  it("still cancels and restocks when the refund fails, reporting refund_failed", async () => {
    const { order, product, payment } = await placeTestOrder(10, 2);
    // Force refundPayment to fail deterministically: an already-Refunded
    // payment is rejected by payment.service.ts's own guard, without
    // needing to mock the payment provider.
    await prisma.payment.update({ where: { id: payment.id }, data: { status: "Refunded" } });

    const result = await cancelOrder(order.orderNumber, null, "ord-svc-guest", undefined);
    expect(result.order.status).toBe("Cancelled");
    expect(result.refundOutcome).toBe("refund_failed");

    // Stock release still happened — cancellation is not rolled back by a refund failure.
    const restocked = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(restocked.stockQuantity).toBe(10);
  });

  it("throws OrderNotFoundError for an unknown order number", async () => {
    await expect(cancelOrder("ORS-00000000-000000", null, "ord-svc-guest", undefined)).rejects.toBeInstanceOf(OrderNotFoundError);
  });
});

describe("order-integration events", () => {
  it("emits order.confirmed and order.payment_confirmed on creation, processed by the default logging consumer", async () => {
    const { order } = await placeTestOrder();
    const events = await prisma.orderIntegrationEvent.findMany({ where: { orderId: order.id }, orderBy: { createdAt: "asc" } });
    expect(events.map((e) => e.eventType)).toEqual(["order.confirmed", "order.payment_confirmed"]);
    expect(events[0].status).toBe("Processed");
    expect(events[1].status).toBe("Processed");
  });

  it("emits one order.cancelled event on cancellation", async () => {
    const { order } = await placeTestOrder();
    await cancelOrder(order.orderNumber, null, "ord-svc-guest", undefined);

    const events = await prisma.orderIntegrationEvent.findMany({ where: { orderId: order.id }, orderBy: { createdAt: "asc" } });
    expect(events.map((e) => e.eventType)).toEqual(["order.confirmed", "order.payment_confirmed", "order.cancelled"]);
  });

  it("includes the order's userId in every event's payload — STORY-030's rewards consumer keys off this", async () => {
    const user = await prisma.user.create({ data: { email: `ord-svc-user-${sequence + 1}@test.com` } });
    const payloads: OrderIntegrationEventPayload[] = [];
    registerOrderEventConsumer({
      async onOrderEvent(_eventId, _type, _orderId, payload) {
        payloads.push(payload);
      },
    });

    const product = await makeProduct(10);
    const payment = await makePayment("150.00");
    const cart = await makeCart();
    const { order } = await createOrder(
      orderInput({ userId: user.id, idempotencyKey: crypto.randomUUID(), paymentId: payment.id, cartId: cart.id, items: [lineFor(product, 2)] }),
    );
    await cancelOrder(order.orderNumber, user.id, null, undefined);

    expect(payloads).toHaveLength(3);
    expect(payloads[0].userId).toBe(user.id);
    expect(payloads[1].userId).toBe(user.id);
    expect(payloads[2].userId).toBe(user.id);
  });

  it("proves the mock ERP-sync consumer flips erpSyncStatus end to end", async () => {
    registerOrderEventConsumer(mockErpSyncConsumer);
    const { order } = await placeTestOrder();

    const synced = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(synced.erpSyncStatus).toBe("synced");

    await cancelOrder(order.orderNumber, null, "ord-svc-guest", undefined);
    const syncCancelled = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(syncCancelled.erpSyncStatus).toBe("sync_cancelled");
  });
});
