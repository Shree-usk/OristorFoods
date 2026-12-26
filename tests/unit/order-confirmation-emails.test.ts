// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { prisma } from "@/lib/db";
import { createProduct } from "@/repositories/product.repository";
import { addItem } from "@/services/cart.service";
import { PaymentNotConfirmedError } from "@/services/checkout.errors";
import { createIntentForCart, placeOrder } from "@/services/checkout.service";
import { confirmPayment } from "@/services/payment.service";
import { registerOrderEventConsumer, resetOrderEventConsumerForTesting } from "@/services/order-integration.service";
import { buildOrderEmailVariables, notificationsConsumer } from "@/services/notification.service";
import { findOrderByIdWithPayment } from "@/repositories/order.repository";
import { transitionOrderStatus } from "@/services/order.service";
import { seedNotificationTemplates } from "../../prisma/seed-notifications";

const { mockEmailSend } = vi.hoisted(() => ({ mockEmailSend: vi.fn() }));

// EmailProvider genuinely dials out to Ethereal/SMTP — mocked so these
// tests never touch the network, same pattern as notification-service.test.ts.
vi.mock("@/services/notification/email.provider", () => ({
  EmailProvider: class {
    name = "mock-email-for-test";
    send = mockEmailSend;
  },
}));

let sequence = 0;

async function makeProduct(overrides: Record<string, unknown> = {}) {
  sequence += 1;
  const product = await createProduct({
    sku: `ORD-MAIL-SKU-${sequence}`,
    slug: `ord-mail-product-${sequence}`,
    name: `Order Mail Product ${sequence}`,
    status: "Published",
    stockQuantity: 10,
    weightGrams: 100,
    ...overrides,
  });
  await prisma.standardPrice.create({ data: { productId: product.id, price: "1000.00" } });
  return product;
}

async function makeZone() {
  return prisma.deliveryZone.create({
    data: {
      name: `Western ${++sequence}`,
      cities: ["Colombo"],
      rate: { create: { rateType: "Flat", flatAmount: "350.00", estimatedDaysMin: 1, estimatedDaysMax: 2 } },
    },
  });
}

async function guestCartWith(productId: string, quantity: number): Promise<string> {
  const identity = await addItem(null, undefined, productId, quantity);
  return identity.newCookieValue!;
}

async function seedPaymentMethods() {
  await prisma.paymentMethodSetting.createMany({
    data: [
      { key: `card-${sequence}`, label: "Card", enabled: true, sortOrder: 0, method: "Card", allowedForRestrictedOrders: true },
      { key: `bank-${sequence}`, label: "Bank Transfer", enabled: true, sortOrder: 1, method: "BankTransfer", allowedForRestrictedOrders: true },
      { key: `cod-${sequence}`, label: "Cash on Delivery", enabled: true, sortOrder: 2, method: "CashOnDelivery", allowedForRestrictedOrders: false },
    ],
  });
}

const address = {
  recipientName: "Test Guest",
  phone: "+94 77 123 4567",
  line1: "10 Test Lane",
  city: "Colombo",
};

/** A minimal, directly-constructed Order+OrderItem(+Payment) — for tests that exercise handleOrderConfirmedNotifications's own logic without re-driving the whole checkout pipeline (that pipeline's own gating is checkout-service.test.ts's job). */
async function makeConfirmedOrder(overrides: { paymentMethod?: "Card" | "BankTransfer" | "CashOnDelivery"; paymentStatus?: "Pending" | "Succeeded"; userId?: string | null; guestEmail?: string | null } = {}) {
  sequence += 1;
  const payment = await prisma.payment.create({
    data: { provider: "mock", providerReference: `mock_mail-${sequence}`, status: overrides.paymentStatus ?? "Succeeded", amount: "150.00", currency: "LKR" },
  });
  const order = await prisma.order.create({
    data: {
      orderNumber: `ORS-TEST-MAIL-${sequence}`,
      idempotencyKey: `idem-mail-${sequence}`,
      userId: overrides.userId ?? null,
      guestToken: overrides.userId ? null : `guest-token-${sequence}`,
      guestEmail: overrides.userId ? null : (overrides.guestEmail ?? "guest@test.com"),
      status: "Confirmed",
      subtotal: "100.00",
      deliveryCharge: "50.00",
      discount: "0.00",
      tax: "0.00",
      grandTotal: "150.00",
      paymentId: payment.id,
      paymentMethod: overrides.paymentMethod ?? "Card",
      deliveryZoneName: "Western",
      shipRecipientName: "Test Guest",
      shipPhone: "+94 77 123 4567",
      shipLine1: "10 Test Lane",
      shipCity: "Colombo",
      items: {
        create: [{ productId: null, productName: "Chilli Powder 100g", productSku: "SKU-1", unitPrice: "50.00", quantity: 2, lineTotal: "100.00" }],
      },
    },
  });
  return { order, payment };
}

beforeEach(async () => {
  mockEmailSend.mockReset();
  mockEmailSend.mockResolvedValue({ status: "sent", providerReference: "mock-email-ref" });
  await seedPaymentMethods();
  // global-setup.ts truncates every table before the suite runs — the
  // real, production-shipped order.confirmed/order.new_internal content
  // is seeded here rather than faked, so these tests also double as a
  // regression check on seed-notifications.ts itself.
  await seedNotificationTemplates();
});

afterEach(async () => {
  resetOrderEventConsumerForTesting();
  await prisma.notificationLog.deleteMany();
  await prisma.notificationTemplate.deleteMany();
  await prisma.orderStatusHistory.deleteMany();
  await prisma.orderIntegrationEvent.deleteMany();
  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.cartItem.deleteMany();
  await prisma.cart.deleteMany();
  await prisma.deliveryRateOverride.deleteMany();
  await prisma.deliveryRate.deleteMany();
  await prisma.deliveryZone.deleteMany();
  await prisma.paymentMethodSetting.deleteMany();
  await prisma.companySetting.deleteMany();
  await prisma.standardPrice.deleteMany();
  await prisma.product.deleteMany({ where: { sku: { startsWith: "ORD-MAIL-SKU-" } } });
  await prisma.user.deleteMany({ where: { email: { contains: "ord-mail-" } } });
});

describe("buildOrderEmailVariables", () => {
  it("omits the discount/tax rows entirely when the order has neither", async () => {
    const { order: created } = await makeConfirmedOrder();
    const order = await findOrderByIdWithPayment(created.id);
    const variables = buildOrderEmailVariables(order!);

    expect(variables.discountRowHtml).toBe("");
    expect(variables.discountRowText).toBe("");
    expect(variables.taxRowHtml).toBe("");
    expect(variables.taxRowText).toBe("");
  });

  it("includes a discount row when the order has one", async () => {
    const { order: created } = await makeConfirmedOrder();
    await prisma.order.update({ where: { id: created.id }, data: { discount: "10.00", discountLabel: "Coupon SAVE10" } });
    const order = await findOrderByIdWithPayment(created.id);
    const variables = buildOrderEmailVariables(order!);

    expect(variables.discountRowHtml).toContain("Coupon SAVE10");
    expect(variables.discountRowText).toContain("Coupon SAVE10");
  });

  it("labels payment status as Paid for a succeeded Card payment and Pay on delivery for COD", async () => {
    const { order: cardOrder } = await makeConfirmedOrder({ paymentMethod: "Card", paymentStatus: "Succeeded" });
    const { order: codOrder } = await makeConfirmedOrder({ paymentMethod: "CashOnDelivery", paymentStatus: "Pending" });

    expect(buildOrderEmailVariables((await findOrderByIdWithPayment(cardOrder.id))!).paymentStatus).toBe("Paid");
    expect(buildOrderEmailVariables((await findOrderByIdWithPayment(codOrder.id))!).paymentStatus).toBe("Pay on delivery");
  });

  it("points a guest's tracking link at the public confirmation page and a registered customer's at their account", async () => {
    const user = await prisma.user.create({ data: { email: `ord-mail-${++sequence}@test.com` } });
    const { order: guestOrder } = await makeConfirmedOrder();
    const { order: userOrder } = await makeConfirmedOrder({ userId: user.id });

    expect(buildOrderEmailVariables((await findOrderByIdWithPayment(guestOrder.id))!).trackingUrl).toContain("/checkout/confirmation/");
    expect(buildOrderEmailVariables((await findOrderByIdWithPayment(userOrder.id))!).trackingUrl).toContain("/account/orders/");
    await prisma.user.delete({ where: { id: user.id } });
  });
});

describe("notificationsConsumer — order.confirmed sends both the customer confirmation and the internal alert", () => {
  it("sends a customer email to the guest address and an internal alert to the default order@oristor.com", async () => {
    const { order } = await makeConfirmedOrder({ paymentMethod: "CashOnDelivery", paymentStatus: "Pending", guestEmail: "cod-guest@test.com" });

    await notificationsConsumer.onOrderEvent("evt-cod-1", "order.payment_confirmed", order.id, { orderNumber: order.orderNumber, userId: null });

    expect(mockEmailSend).toHaveBeenCalledWith("cod-guest@test.com", expect.any(String), expect.any(String), expect.any(String));
    expect(mockEmailSend).toHaveBeenCalledWith("order@oristor.com", expect.any(String), expect.any(String), expect.any(String));

    const customerLog = await prisma.notificationLog.findFirstOrThrow({ where: { templateKey: "order.confirmed", recipient: "cod-guest@test.com" } });
    expect(customerLog.status).toBe("Sent");
    const internalLog = await prisma.notificationLog.findFirstOrThrow({ where: { templateKey: "order.new_internal", recipient: "order@oristor.com" } });
    expect(internalLog.status).toBe("Sent");
  });

  it("sends the internal alert to the admin-configured address instead of the default when one is set", async () => {
    await prisma.companySetting.upsert({ where: { id: "global" }, create: { id: "global", orderNotificationEmail: "ops@oristor.com" }, update: { orderNotificationEmail: "ops@oristor.com" } });
    const { order } = await makeConfirmedOrder();

    await notificationsConsumer.onOrderEvent("evt-custom-recipient", "order.payment_confirmed", order.id, { orderNumber: order.orderNumber, userId: null });

    expect(mockEmailSend).toHaveBeenCalledWith("ops@oristor.com", expect.any(String), expect.any(String), expect.any(String));
    expect(mockEmailSend).not.toHaveBeenCalledWith("order@oristor.com", expect.anything(), expect.anything(), expect.anything());
  });

  it("never sends either email twice for the same order.confirmed event replayed (a duplicate/retried callback)", async () => {
    const { order } = await makeConfirmedOrder();

    await notificationsConsumer.onOrderEvent("evt-dup-1", "order.payment_confirmed", order.id, { orderNumber: order.orderNumber, userId: null });
    await notificationsConsumer.onOrderEvent("evt-dup-1", "order.payment_confirmed", order.id, { orderNumber: order.orderNumber, userId: null });

    // One customer send + one internal send = 2 provider calls total, not 4.
    expect(mockEmailSend).toHaveBeenCalledTimes(2);
  });

  it("isolates a provider failure on one email from the other — the internal alert still sends when the customer email fails, and neither throws", async () => {
    const { order } = await makeConfirmedOrder({ guestEmail: "fails@test.com" });
    mockEmailSend.mockImplementation(async (recipient: string) => {
      if (recipient === "fails@test.com") return { status: "failed", error: "SMTP connection refused" };
      return { status: "sent", providerReference: "mock-email-ref" };
    });

    await expect(notificationsConsumer.onOrderEvent("evt-fail-1", "order.payment_confirmed", order.id, { orderNumber: order.orderNumber, userId: null })).resolves.toBeUndefined();

    const customerLog = await prisma.notificationLog.findFirstOrThrow({ where: { templateKey: "order.confirmed", recipient: "fails@test.com" } });
    expect(customerLog.status).toBe("Failed");
    const internalLog = await prisma.notificationLog.findFirstOrThrow({ where: { templateKey: "order.new_internal", recipient: "order@oristor.com" } });
    expect(internalLog.status).toBe("Sent");
  });
});

describe("end-to-end via the real checkout pipeline", () => {
  beforeEach(() => {
    registerOrderEventConsumer(notificationsConsumer);
  });

  it("a real Cash on Delivery checkout triggers both order-confirmation emails", async () => {
    await makeZone();
    const product = await makeProduct();
    const cookie = await guestCartWith(product.id, 1);
    const intent = await createIntentForCart(null, cookie, "Colombo", "CashOnDelivery");

    const result = await placeOrder(null, cookie, {
      idempotencyKey: crypto.randomUUID(),
      address,
      guestEmail: "cod-e2e@test.com",
      providerReference: intent.providerReference,
      paymentMethod: "CashOnDelivery",
    });

    expect(mockEmailSend).toHaveBeenCalledWith("cod-e2e@test.com", expect.any(String), expect.any(String), expect.any(String));
    const internalLog = await prisma.notificationLog.findFirstOrThrow({ where: { templateKey: "order.new_internal" } });
    expect(internalLog.status).toBe("Sent");
    const order = await prisma.order.findUnique({ where: { orderNumber: result.orderNumber } });
    expect(order?.paymentMethod).toBe("CashOnDelivery");
  });

  it("a real successfully-confirmed Card (PayHere-equivalent) checkout triggers both emails with a Paid status", async () => {
    await makeZone();
    const product = await makeProduct();
    const cookie = await guestCartWith(product.id, 1);
    const intent = await createIntentForCart(null, cookie, "Colombo", "Card");
    await confirmPayment(intent.providerReference, { outcome: "success" });

    await placeOrder(null, cookie, {
      idempotencyKey: crypto.randomUUID(),
      address,
      guestEmail: "card-e2e@test.com",
      providerReference: intent.providerReference,
      paymentMethod: "Card",
    });

    expect(mockEmailSend).toHaveBeenCalledWith("card-e2e@test.com", expect.any(String), expect.any(String), expect.any(String));
  });

  it("a declined Card payment never places an order, so neither email is ever sent", async () => {
    await makeZone();
    const product = await makeProduct();
    const cookie = await guestCartWith(product.id, 1);
    const intent = await createIntentForCart(null, cookie, "Colombo", "Card");
    await confirmPayment(intent.providerReference, { outcome: "failure" });

    await expect(
      placeOrder(null, cookie, {
        idempotencyKey: crypto.randomUUID(),
        address,
        guestEmail: "declined-e2e@test.com",
        providerReference: intent.providerReference,
        paymentMethod: "Card",
      }),
    ).rejects.toBeInstanceOf(PaymentNotConfirmedError);

    expect(mockEmailSend).not.toHaveBeenCalled();
    expect(await prisma.notificationLog.count()).toBe(0);
  });

  it("a retried placeOrder call with the same idempotency key never double-sends either email", async () => {
    await makeZone();
    const product = await makeProduct();
    const cookie = await guestCartWith(product.id, 1);
    const intent = await createIntentForCart(null, cookie, "Colombo", "CashOnDelivery");
    const idempotencyKey = crypto.randomUUID();
    const input = { idempotencyKey, address, guestEmail: "retry-e2e@test.com", providerReference: intent.providerReference, paymentMethod: "CashOnDelivery" as const };

    const first = await placeOrder(null, cookie, input);
    const second = await placeOrder(null, cookie, input); // same key — the cart's already cleared, this is a client/webhook retry

    expect(second.orderNumber).toBe(first.orderNumber);
    expect(second.replayed).toBe(true);
    // One customer send + one internal send, not two of each.
    expect(mockEmailSend).toHaveBeenCalledTimes(2);
  });

  it("a real Bank Transfer checkout sends neither email until an admin confirms the order after reconciling the deposit off-system", async () => {
    await makeZone();
    const product = await makeProduct();
    const cookie = await guestCartWith(product.id, 1);
    const intent = await createIntentForCart(null, cookie, "Colombo", "BankTransfer");

    const placed = await placeOrder(null, cookie, {
      idempotencyKey: crypto.randomUUID(),
      address,
      guestEmail: "bank-e2e@test.com",
      providerReference: intent.providerReference,
      paymentMethod: "BankTransfer",
    });

    const pendingOrder = await prisma.order.findUniqueOrThrow({ where: { orderNumber: placed.orderNumber } });
    expect(pendingOrder.status).toBe("PendingConfirmation");
    // Placing the order fires order.confirmed (rewards/referral crediting,
    // unaffected by this story) but must NOT fire order.payment_confirmed
    // yet — the bank deposit hasn't been reconciled.
    expect(mockEmailSend).not.toHaveBeenCalled();

    await transitionOrderStatus(pendingOrder.id, "Confirmed", "admin:test");

    expect(mockEmailSend).toHaveBeenCalledWith("bank-e2e@test.com", expect.any(String), expect.any(String), expect.any(String));
    expect(mockEmailSend).toHaveBeenCalledWith("order@oristor.com", expect.any(String), expect.any(String), expect.any(String));

    const confirmedOrder = await findOrderByIdWithPayment(pendingOrder.id);
    expect(confirmedOrder!.payment!.status).toBe("Succeeded"); // applyStatusTransition's own BankTransfer side-effect
    expect(buildOrderEmailVariables(confirmedOrder!).paymentStatus).toBe("Paid");
  });
});
