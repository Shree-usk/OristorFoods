import { expect, test, type Page } from "@playwright/test";

import { prisma } from "@/lib/db";
import { createProduct } from "@/repositories/product.repository";

const SKU_PREFIX = "E2E-CHK-";

async function seedProduct(n: number, name: string, price: string, stockQuantity = 20) {
  const product = await createProduct({
    sku: `${SKU_PREFIX}${n}`,
    slug: `e2e-chk-product-${n}`,
    name,
    status: "Published",
    stockQuantity,
    weightGrams: 150,
  });
  await prisma.standardPrice.create({ data: { productId: product.id, price } });
  return product;
}

async function seedZones() {
  await prisma.shippingSetting.upsert({
    where: { id: "global" },
    update: { freeShippingThreshold: "7500.00" },
    create: { id: "global", freeShippingThreshold: "7500.00" },
  });
  // A city no seeded zone covers — the seeded "Colombo Metro" zone also
  // matches "Colombo", and ambiguity resolution would deterministically
  // pick it (alphabetically first) over this fixture zone.
  await prisma.deliveryZone.create({
    data: {
      name: "E2E Western",
      cities: ["E2E Colombo"],
      rate: { create: { rateType: "Flat", flatAmount: "350.00", estimatedDaysMin: 1, estimatedDaysMax: 2 } },
    },
  });
  // A second zone, with an active campaign override beating its own base
  // rate (STORY-027: at least two zones, one with an active override).
  await prisma.deliveryZone.create({
    data: {
      name: "E2E Hill Country",
      cities: ["E2E Kandy"],
      rate: { create: { rateType: "Flat", flatAmount: "600.00", estimatedDaysMin: 2, estimatedDaysMax: 4 } },
      overrides: {
        create: {
          campaignName: "E2E Avurudu Free Delivery",
          startsAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
          endsAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          freeShipping: true,
        },
      },
    },
  });
}

async function fillAddressStep(page: Page) {
  await page.getByLabel("Email address").fill("guest@e2e-chk.test");
  await page.getByLabel("Recipient name").fill("E2E Guest");
  await page.getByLabel("Phone number").fill("+94 77 123 4567");
  await page.getByLabel("Address line 1", { exact: true }).fill("42 Test Street");
  await page.getByLabel("City", { exact: true }).fill("E2E Colombo");
  await page.getByRole("button", { name: "Continue to Delivery" }).click();
}

test.describe("Checkout", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeEach(async () => {
    await prisma.orderStatusHistory.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.payment.deleteMany();
    await prisma.cartItem.deleteMany();
    await prisma.cart.deleteMany();
    // Scoped to fixture zones only — deleting the zone cascades its rate
    // and overrides. Never wipe the seeded zone configuration.
    await prisma.deliveryZone.deleteMany({ where: { name: { startsWith: "E2E " } } });
    await prisma.standardPrice.deleteMany({ where: { product: { sku: { startsWith: SKU_PREFIX } } } });
    await prisma.product.deleteMany({ where: { sku: { startsWith: SKU_PREFIX } } });
  });

  test("an empty cart redirects to the cart page", async ({ page }) => {
    await page.goto("/checkout");
    await page.waitForURL("**/cart");
    await expect(page.getByRole("heading", { name: "Your Cart" })).toBeVisible();
  });

  test("a guest completes the full checkout with a mock success payment", async ({ page }) => {
    await seedZones();
    const product = await seedProduct(1, "E2E Checkout Curry Powder", "1000.00");
    await page.request.post("/api/cart/items", { data: { productId: product.id, quantity: 2 } });

    await page.goto("/checkout");

    // Step 1: Address
    await fillAddressStep(page);

    // Step 2: Delivery — zone and charge visible before payment
    await expect(page.getByText("E2E Western")).toBeVisible();
    await expect(page.getByText("LKR 350.00")).toBeVisible();
    await expect(page.getByText(/Add LKR .* more for free shipping/)).toBeVisible();
    await page.getByRole("button", { name: "Continue to Payment" }).click();

    // Step 3: Payment — select Card (the only method the mock/success flow
    // below applies to), then mock success.
    await page.getByRole("radio", { name: "Credit / Debit Card" }).check();
    await page.getByRole("radio", { name: /Mock payment — Success/ }).check();
    await page.getByRole("button", { name: "Pay now" }).click();

    // Step 4: Review — server-derived totals, then place
    await expect(page.getByRole("heading", { name: "Review & Place Order" })).toBeVisible();
    await expect(page.getByText("LKR 2350.00")).toBeVisible();
    await page.getByRole("button", { name: "Place Order" }).click();

    // Confirmation
    await page.waitForURL("**/checkout/confirmation/**");
    await expect(page.getByRole("heading", { name: "Thank you for your order!" })).toBeVisible();
    await expect(page.getByText(/ORS-\d{8}-[0-9A-Z]{6}/)).toBeVisible();

    // The cart was cleared.
    const cartResponse = await page.request.get("/api/cart");
    const cart = (await cartResponse.json()) as { items: unknown[] };
    expect(cart.items).toHaveLength(0);

    // The order is in the database with the right totals.
    const order = await prisma.order.findFirst({ include: { items: true } });
    expect(order?.grandTotal.toFixed(2)).toBe("2350.00");
    expect(order?.items).toHaveLength(1);
    expect(order?.guestEmail).toBe("guest@e2e-chk.test");
  });

  test("a declined payment returns to the payment step with state preserved, and a retry succeeds", async ({ page }) => {
    await seedZones();
    const product = await seedProduct(2, "E2E Checkout Chilli Powder", "1000.00");
    await page.request.post("/api/cart/items", { data: { productId: product.id, quantity: 1 } });

    await page.goto("/checkout");
    await fillAddressStep(page);
    await page.getByRole("button", { name: "Continue to Payment" }).click();
    await page.getByRole("radio", { name: "Credit / Debit Card" }).check();

    // Decline first.
    await page.getByRole("radio", { name: /Mock payment — Decline/ }).check();
    await page.getByRole("button", { name: "Pay now" }).click();
    await expect(page.getByText(/declined/i)).toBeVisible();
    // Still on the payment step — address/delivery state preserved.
    await expect(page.getByRole("heading", { name: "Payment" })).toBeVisible();

    // A declined intent's Payment row can't be resurrected (see
    // payment-step.tsx's comment on handleSelectMethod) — re-selecting
    // Card creates a fresh intent to retry against.
    await page.getByRole("radio", { name: "Bank Transfer" }).check();
    await page.getByRole("radio", { name: "Credit / Debit Card" }).check();

    // Retry with success.
    await page.getByRole("radio", { name: /Mock payment — Success/ }).check();
    await page.getByRole("button", { name: "Pay now" }).click();
    await expect(page.getByRole("heading", { name: "Review & Place Order" })).toBeVisible();
    await page.getByRole("button", { name: "Place Order" }).click();
    await page.waitForURL("**/checkout/confirmation/**");
    await expect(page.getByRole("heading", { name: "Thank you for your order!" })).toBeVisible();
  });

  test("crossing the free-shipping threshold shows Free delivery", async ({ page }) => {
    await seedZones();
    const product = await seedProduct(3, "E2E Checkout Gift Set", "4000.00");
    await page.request.post("/api/cart/items", { data: { productId: product.id, quantity: 2 } }); // 8000 > 7500 threshold

    await page.goto("/checkout");
    await fillAddressStep(page);

    await expect(page.getByText("You qualify for free shipping!")).toBeVisible();
    await expect(page.getByText("Free", { exact: true })).toBeVisible();
  });

  test("a second zone with an active campaign override shows the overridden charge, beating its own base rate", async ({ page }) => {
    await seedZones();
    const product = await seedProduct(6, "E2E Checkout Tea Pack", "1000.00");
    await page.request.post("/api/cart/items", { data: { productId: product.id, quantity: 1 } });

    await page.goto("/checkout");
    await page.getByLabel("Email address").fill("guest@e2e-chk.test");
    await page.getByLabel("Recipient name").fill("E2E Guest");
    await page.getByLabel("Phone number").fill("+94 77 123 4567");
    await page.getByLabel("Address line 1", { exact: true }).fill("42 Test Street");
    await page.getByLabel("City", { exact: true }).fill("E2E Kandy");
    await page.getByRole("button", { name: "Continue to Delivery" }).click();

    // Zone's own base rate is 600 — the active campaign override (free
    // delivery) applies instead, distinct from the Western zone's plain
    // 350 flat rate exercised by the other tests.
    await expect(page.getByText("E2E Hill Country")).toBeVisible();
    await expect(page.getByText("Free", { exact: true })).toBeVisible();
    await expect(page.getByText("Campaign applied: E2E Avurudu Free Delivery")).toBeVisible();
  });

  test("the City field suggests a deliverable city as the guest types, and selecting it fills the field", async ({ page }) => {
    await seedZones();
    const product = await seedProduct(7, "E2E Checkout Autocomplete Item", "1000.00");
    await page.request.post("/api/cart/items", { data: { productId: product.id, quantity: 1 } });

    await page.goto("/checkout");
    await page.getByLabel("Email address").fill("guest@e2e-chk.test");
    await page.getByLabel("Recipient name").fill("E2E Guest");
    await page.getByLabel("Phone number").fill("+94 77 123 4567");
    await page.getByLabel("Address line 1", { exact: true }).fill("42 Test Street");

    // A deterministic prefix of the seeded "E2E Colombo" zone city —
    // avoids relying on a hand-picked trigram similarity score (see
    // city-suggestions-repository.test.ts's identical note).
    const cityField = page.getByLabel("City", { exact: true });
    await cityField.fill("E2E Colo");
    const suggestion = page.getByRole("option", { name: "E2E Colombo" });
    await expect(suggestion).toBeVisible();
    await suggestion.click();
    await expect(cityField).toHaveValue("E2E Colombo");

    // The field stays free text — the suggestion is a convenience, never a
    // constraint (the Delivery step still resolves normally after it).
    await page.getByRole("button", { name: "Continue to Delivery" }).click();
    await expect(page.getByText("E2E Western")).toBeVisible();
  });

  test("a city with no zone shows the fail-safe message and blocks progress", async ({ page }) => {
    await seedZones();
    const product = await seedProduct(4, "E2E Checkout No Zone Item", "1000.00");
    await page.request.post("/api/cart/items", { data: { productId: product.id, quantity: 1 } });

    await page.goto("/checkout");
    await page.getByLabel("Email address").fill("guest@e2e-chk.test");
    await page.getByLabel("Recipient name").fill("E2E Guest");
    await page.getByLabel("Phone number").fill("+94 77 123 4567");
    await page.getByLabel("Address line 1", { exact: true }).fill("42 Test Street");
    await page.getByLabel("City", { exact: true }).fill("Jaffna");
    await page.getByRole("button", { name: "Continue to Delivery" }).click();

    await expect(page.getByText(/We don't deliver to this city yet/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue to Payment" })).toBeDisabled();
  });

  test("the checkout steps and confirmation page have no detectable accessibility violations", async ({ page }) => {
    // The storefront's page-transition fade (STORY-008) leaves text at
    // partial opacity while animating, which axe reads as a contrast
    // failure. The framework honours prefers-reduced-motion, so emulate
    // it to audit the settled colors.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await seedZones();
    const product = await seedProduct(5, "E2E Checkout A11y Item", "1000.00");
    await page.request.post("/api/cart/items", { data: { productId: product.id, quantity: 1 } });
    const { default: AxeBuilder } = await import("@axe-core/playwright");

    await page.goto("/checkout");
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]); // Address step

    await fillAddressStep(page);
    await expect(page.getByText("E2E Western")).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]); // Delivery step

    await page.getByRole("button", { name: "Continue to Payment" }).click();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]); // Payment step

    await page.getByRole("radio", { name: "Credit / Debit Card" }).check();
    await page.getByRole("radio", { name: /Mock payment — Success/ }).check();
    await page.getByRole("button", { name: "Pay now" }).click();
    await expect(page.getByRole("heading", { name: "Review & Place Order" })).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]); // Review step

    await page.getByRole("button", { name: "Place Order" }).click();
    await page.waitForURL("**/checkout/confirmation/**");
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]); // Confirmation
  });
});
