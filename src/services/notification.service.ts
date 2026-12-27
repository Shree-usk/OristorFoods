import { Prisma, type NotificationChannel, type PaymentMethod, type PaymentStatus } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import * as notificationRepository from "@/repositories/notification.repository";
import type { CreateLogInput } from "@/repositories/notification.repository";
import * as orderRepository from "@/repositories/order.repository";
import type { OrderWithPayment } from "@/repositories/order.repository";
import { EmailProvider } from "@/services/notification/email.provider";
import type { NotificationProvider } from "@/services/notification/notification-provider.interface";
import { MockSmsProvider } from "@/services/notification/sms.provider";
import { MockWhatsappProvider } from "@/services/notification/whatsapp.provider";
import { NotificationProviderUnconfiguredError } from "@/services/notification.errors";
import type { OrderEventConsumer, OrderEventType } from "@/services/order-integration.service";
import { getOrderNotificationEmail } from "@/services/system-settings.service";

/**
 * Transactional (event-triggered, one-to-one) notifications only — bulk
 * marketing campaigns are STORY-050's. Two different trigger mechanisms,
 * chosen per how the underlying fact is actually observed:
 *
 * - Order-lifecycle notifications (confirmed/dispatched/delivered/
 *   cancelled) are genuinely event-driven: notificationsConsumer below
 *   subscribes to order-integration.service.ts's fan-out, exactly like
 *   STORY-030/031's rewardsConsumer/referralConsumer.
 * - Points-earned and referral-qualified are NOT: rewards.service.ts's
 *   creditPointsForConfirmedOrder and referral.service.ts's
 *   handleQualifyingCheck already run inside their OWN order-event
 *   consumers, and only they know whether a credit was a genuine new one
 *   or an idempotent no-op replay — a bare order.confirmed payload can't
 *   tell a third, independent consumer that. So sendNotification is
 *   called directly from those functions' success paths instead. See
 *   docs/architecture-decisions.md.
 */

const providers: Partial<Record<NotificationChannel, NotificationProvider>> = {};

/** Mirrors payment.service.ts::getActiveProvider exactly — the ONE place a concrete provider may be constructed. Cached per channel (Ethereal's sandbox account is expensive to re-provision). */
function getProviderForChannel(channel: NotificationChannel): NotificationProvider {
  const cached = providers[channel];
  if (cached) return cached;

  const provider = createProviderForChannel(channel);
  providers[channel] = provider;
  return provider;
}

function createProviderForChannel(channel: NotificationChannel): NotificationProvider {
  if (channel === "Email") return new EmailProvider();

  const envVar = channel === "SMS" ? "SMS_PROVIDER" : "WHATSAPP_PROVIDER";
  const configured = process.env[envVar] ?? "mock";
  if (configured !== "mock") throw new NotificationProviderUnconfiguredError(configured);
  return channel === "SMS" ? new MockSmsProvider() : new MockWhatsappProvider();
}

function isUniqueConstraintViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

/** Plain `{{key}}` substitution — no templating engine needed for this story's scope. */
export function renderTemplate(body: string, variables: Record<string, string | number>): string {
  return body.replace(/\{\{(\w+)\}\}/g, (match, key: string) => (key in variables ? String(variables[key]) : match));
}

interface ChannelTarget {
  channel: NotificationChannel;
  /** Null = no valid, opted-in contact method — the channel is skipped, never attempted. */
  recipient: string | null;
}

/**
 * STORY-034: order-lifecycle emails and reward/referral emails are gated
 * by two different toggles (`emailOptIn` vs `rewardUpdatesOptIn`) — the
 * "order." vs "rewards."/"referral." templateKey prefix is the only signal
 * available here that tells them apart, since sendNotification's callers
 * (the order-event consumer, rewards.service.ts, referral.service.ts)
 * don't otherwise pass a category. Anything else defaults to the
 * order-update toggle, the safer of the two to fail open on.
 */
function emailOptInFieldFor(templateKey: string): "emailOptIn" | "rewardUpdatesOptIn" {
  return templateKey.startsWith("rewards.") || templateKey.startsWith("referral.") ? "rewardUpdatesOptIn" : "emailOptIn";
}

/**
 * Email is default-on for a registered user (not gated by an opt-in
 * flag) and always attempted for a guest order's own email — transactional
 * receipts aren't subject to marketing opt-out, and a guest has no
 * preference row to consult. SMS/WhatsApp require both an explicit
 * opt-in AND a phone on file; a guest can never receive either — there's
 * no mechanism to collect consent/a phone number during guest checkout.
 */
async function resolveChannelTargets(userId: string | null, recipientOverrideEmail: string | null | undefined, templateKey: string): Promise<ChannelTarget[]> {
  if (!userId) {
    // A guest can never receive SMS/WhatsApp (no mechanism to collect
    // consent/a phone number during guest checkout) — still returned as
    // targets (recipient: null) rather than omitted, so a SkippedNoConsent
    // row records why, matching how the AC wants that outcome visible.
    return [
      { channel: "Email", recipient: recipientOverrideEmail ?? null },
      { channel: "SMS", recipient: null },
      { channel: "WhatsApp", recipient: null },
    ];
  }

  const [user, preference] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { email: true } }),
    notificationRepository.findPreferenceByUserId(userId),
  ]);

  const emailOptIn = (preference?.[emailOptInFieldFor(templateKey)] ?? true) as boolean;
  return [
    { channel: "Email", recipient: emailOptIn ? (user?.email ?? null) : null },
    { channel: "SMS", recipient: preference?.smsOptIn && preference.phone ? preference.phone : null },
    { channel: "WhatsApp", recipient: preference?.whatsappOptIn && preference.phone ? preference.phone : null },
  ];
}

export interface SendNotificationInput {
  userId: string | null;
  /** A guest order's Order.guestEmail — ignored for a registered user (their User.email is used instead). */
  recipientOverrideEmail?: string | null;
  templateKey: string;
  variables: Record<string, string | number>;
  /** OrderIntegrationEvent.id | RewardTransaction.id | ReferralAttribution.id | Review.id | RecipeReview.id — see schema.prisma's NotificationLog doc comment. */
  triggeringEventId: string;
}

async function writeLog(input: CreateLogInput): Promise<void> {
  try {
    await notificationRepository.createLog(input);
  } catch (error) {
    // A genuine race on the same (triggeringEventId, templateKey, recipient) — already logged, fine.
    if (!isUniqueConstraintViolation(error)) throw error;
  }
}

const NO_CONTACT_PLACEHOLDER = "(none)";

/**
 * The shared "actually call a provider and log the outcome" step —
 * used by both the transactional path (sendToChannel, below) and
 * STORY-050d's bulk campaign sends (sendCampaignMessage). Does NOT
 * include the dedup check or any template/consent lookup, since the
 * two callers resolve those differently (a fixed NotificationTemplate
 * vs. a campaign's own ad-hoc, already-rendered content).
 */
async function dispatchAndLog(input: {
  userId: string | null;
  recipient: string;
  channel: NotificationChannel;
  templateKey: string;
  triggeringEventId: string;
  subject: string | null;
  body: string;
  /** Email-only plain-text counterpart to `body` — see NotificationProvider.send's own doc comment. */
  textBody?: string;
}): Promise<void> {
  const provider = getProviderForChannel(input.channel);
  const result = await provider.send(input.recipient, input.subject, input.body, input.textBody);

  await writeLog({
    userId: input.userId,
    recipient: input.recipient,
    channel: input.channel,
    templateKey: input.templateKey,
    status: result.status === "sent" ? "Sent" : "Failed",
    provider: provider.name,
    providerReference: result.providerReference ?? null,
    error: result.error ?? null,
    triggeringEventId: input.triggeringEventId,
  });
}

/**
 * The shared per-channel send: dedup check, template lookup+render,
 * dispatch+log. Two callers: sendNotification's own loop below (customer
 * notifications, consent-gated per resolveChannelTargets) and
 * handleOrderConfirmedNotifications's internal "new order" alert (not
 * customer-facing, no consent to resolve — the recipient is an
 * admin-configured mailbox, always attempted).
 */
export async function sendToChannel(channel: NotificationChannel, recipient: string | null, input: SendNotificationInput): Promise<void> {
  const dedupRecipient = recipient ?? NO_CONTACT_PLACEHOLDER;

  // The idempotent short-circuit — checked before ever calling a provider,
  // and before writing a SkippedNoConsent row twice for the same fact.
  const existing = await notificationRepository.findLogEntry(input.triggeringEventId, input.templateKey, channel, dedupRecipient);
  if (existing) return;

  if (!recipient) {
    await writeLog({
      userId: input.userId,
      recipient: dedupRecipient,
      channel,
      templateKey: input.templateKey,
      status: "SkippedNoConsent",
      triggeringEventId: input.triggeringEventId,
    });
    return;
  }

  const template = await notificationRepository.findTemplate(input.templateKey, channel);
  if (!template || !template.isActive) {
    await writeLog({
      userId: input.userId,
      recipient,
      channel,
      templateKey: input.templateKey,
      status: "Failed",
      error: "No active template configured.",
      triggeringEventId: input.triggeringEventId,
    });
    return;
  }

  const subject = template.subject ? renderTemplate(template.subject, input.variables) : null;
  const body = renderTemplate(template.body, input.variables);
  const textBody = template.bodyText ? renderTemplate(template.bodyText, input.variables) : undefined;
  await dispatchAndLog({ userId: input.userId, recipient, channel, templateKey: input.templateKey, triggeringEventId: input.triggeringEventId, subject, body, textBody });
}

export interface SendCampaignMessageInput {
  campaignId: string;
  userId: string | null;
  recipient: string;
  channel: NotificationChannel;
  subject: string | null;
  body: string;
}

/**
 * STORY-050d. A bulk campaign's per-recipient send — reuses the same
 * provider cache and NotificationLog ledger as the transactional path
 * above, but skips resolveChannelTargets/NotificationTemplate (a
 * campaign's content is ad-hoc per-send, already rendered by the
 * caller, not a fixed system templateKey). The dedup check reuses the
 * same NotificationLog unique constraint via a synthetic
 * templateKey — "campaign:{id}" — so re-running a send (or an
 * overlapping audience segment) can never double-send to the same
 * recipient.
 */
export async function sendCampaignMessage(input: SendCampaignMessageInput): Promise<void> {
  const templateKey = `campaign:${input.campaignId}`;
  const existing = await notificationRepository.findLogEntry(input.campaignId, templateKey, input.channel, input.recipient);
  if (existing) return;

  await dispatchAndLog({
    userId: input.userId,
    recipient: input.recipient,
    channel: input.channel,
    templateKey,
    triggeringEventId: input.campaignId,
    subject: input.subject,
    body: input.body,
  });
}

/**
 * Never throws outward — a notification failure must never affect the
 * business action it's reporting on. Each channel is isolated: one
 * channel failing doesn't stop another from being attempted.
 */
export async function sendNotification(input: SendNotificationInput): Promise<void> {
  const targets = await resolveChannelTargets(input.userId, input.recipientOverrideEmail, input.templateKey);
  for (const target of targets) {
    try {
      await sendToChannel(target.channel, target.recipient, input);
    } catch (error) {
      console.error(`[notification] failed to process ${input.templateKey} on ${target.channel}`, error);
    }
  }
}

const ORDER_EVENT_TEMPLATE_KEYS: Partial<Record<OrderEventType, string>> = {
  "order.dispatched": "order.dispatched",
  "order.delivered": "order.delivered",
  "order.cancelled": "order.cancelled",
  "order.ready_for_pickup": "order.ready_for_pickup",
  // Deliberately no "order.confirmed" entry — order.payment_confirmed
  // (handled by its own branch below) covers that template key for every
  // channel already, at the right time for every payment method.
};

// --- order.payment_confirmed: customer confirmation + internal "new order" alert ---
//
// Both emails share one variable set, built once per order.payment_confirmed
// event — the two templates just reference different subsets of it
// ({{adminOrderUrl}} only makes sense in the internal one, for example).
// This is the richer content the brief asks for (products, address,
// payment status, discounts, totals, a tracking/admin link), on top of
// order.confirmed's original orderNumber/grandTotal/currency. Both still
// use the "order.confirmed" NotificationTemplate key — that identifies
// the template content, independent of which OrderEventType triggers it.

const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  Card: "Card",
  BankTransfer: "Direct Bank Transfer",
  CashOnDelivery: "Cash on Delivery",
};

function paymentStatusLabel(paymentMethod: PaymentMethod, paymentStatus: PaymentStatus | undefined): string {
  if (paymentStatus === "Succeeded") return "Paid";
  if (paymentStatus === "Refunded") return "Refunded";
  if (paymentMethod === "CashOnDelivery") return "Pay on delivery";
  if (paymentMethod === "BankTransfer") return "Awaiting bank transfer confirmation";
  return paymentStatus ?? "Pending";
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

function formatOrderItemsHtml(items: OrderWithPayment["items"]): string {
  return items
    .map((item) => {
      const name = escapeHtml(item.variantName ? `${item.productName} (${item.variantName})` : item.productName);
      const lineTotal = (item.unitPrice.toNumber() * item.quantity).toFixed(2);
      return `<tr>
        <td style="padding:8px 0;border-bottom:1px solid #E5DED5;">${name}</td>
        <td style="padding:8px 0;border-bottom:1px solid #E5DED5;text-align:center;">${item.quantity}</td>
        <td style="padding:8px 0;border-bottom:1px solid #E5DED5;text-align:right;">${lineTotal}</td>
      </tr>`;
    })
    .join("\n");
}

function formatOrderItemsText(items: OrderWithPayment["items"]): string {
  return items
    .map((item) => {
      const name = item.variantName ? `${item.productName} (${item.variantName})` : item.productName;
      const lineTotal = (item.unitPrice.toNumber() * item.quantity).toFixed(2);
      return `  ${item.quantity} x ${name} — ${lineTotal}`;
    })
    .join("\n");
}

function formatAddressHtml(order: OrderWithPayment): string {
  const lines = [order.shipRecipientName, order.shipLine1, order.shipLine2, [order.shipCity, order.shipDistrict].filter(Boolean).join(", "), order.shipPostalCode, order.shipPhone].filter(
    (line): line is string => Boolean(line && line.trim()),
  );
  return lines.map((line) => escapeHtml(line)).join("<br />\n");
}

function formatAddressText(order: OrderWithPayment): string {
  const lines = [order.shipRecipientName, order.shipLine1, order.shipLine2, [order.shipCity, order.shipDistrict].filter(Boolean).join(", "), order.shipPostalCode, order.shipPhone].filter(
    (line): line is string => Boolean(line && line.trim()),
  );
  return lines.join("\n");
}

/** A discount/tax row is omitted entirely (both HTML and text) when the order has none — no "LKR 0.00" clutter. */
function moneyRowHtml(label: string, amount: string | null): string {
  if (!amount || Number(amount) === 0) return "";
  return `<tr><td style="padding:2px 0;">${escapeHtml(label)}</td><td style="padding:2px 0;text-align:right;">${amount}</td></tr>`;
}

function moneyRowText(label: string, amount: string | null): string {
  if (!amount || Number(amount) === 0) return "";
  return `${label}: ${amount}\n`;
}

function siteUrl(): string {
  return process.env.NEXT_PUBLIC_SITE_URL ?? "https://oristor.com";
}

/** Pure and exported for testability — every value both templates ({{...}}) draw from. */
export function buildOrderEmailVariables(order: OrderWithPayment): Record<string, string | number> {
  // Order carries no currency column of its own — every amount on it is
  // LKR by storewide convention, same hardcoded constant the pre-existing
  // order.confirmed/dispatched/etc. variables already used.
  const currency = "LKR";
  const paymentMethod = order.paymentMethod;
  const discountLabel = order.discountLabel ? `${order.discountLabel} (-${order.discount.toFixed(2)})` : null;
  const customerEmail = order.guestEmail ?? order.user?.email ?? "";
  const trackingUrl = order.userId ? `${siteUrl()}/account/orders/${order.orderNumber}` : `${siteUrl()}/checkout/confirmation/${order.orderNumber}`;

  return {
    orderNumber: order.orderNumber,
    orderDate: order.createdAt.toISOString().slice(0, 10),
    customerName: order.shipRecipientName,
    customerEmail,
    customerPhone: order.shipPhone,
    itemsHtml: formatOrderItemsHtml(order.items),
    itemsText: formatOrderItemsText(order.items),
    shippingAddressHtml: formatAddressHtml(order),
    shippingAddressText: formatAddressText(order),
    subtotal: order.subtotal.toFixed(2),
    deliveryCharge: order.deliveryCharge.toFixed(2),
    discountRowHtml: moneyRowHtml(discountLabel ?? "Discount", order.discount.toFixed(2)),
    discountRowText: moneyRowText(discountLabel ?? "Discount", order.discount.toFixed(2)),
    taxRowHtml: moneyRowHtml("Tax", order.tax.toFixed(2)),
    taxRowText: moneyRowText("Tax", order.tax.toFixed(2)),
    grandTotal: order.grandTotal.toFixed(2),
    currency,
    paymentMethod: PAYMENT_METHOD_LABELS[paymentMethod],
    paymentStatus: paymentStatusLabel(paymentMethod, order.payment?.status),
    trackingUrl,
    adminOrderUrl: `${siteUrl()}/admin/orders/${order.id}`,
  };
}

/**
 * The internal "new order" alert — not customer-facing, so it skips
 * sendNotification's consent/opt-in resolution entirely (an admin
 * mailbox has no NotificationPreference row and needs none) and calls
 * sendToChannel directly. Recipient is admin-configurable
 * (system-settings.service.ts::getOrderNotificationEmail), defaulting to
 * order@oristor.com. Shares the customer email's own NotificationLog
 * dedup key shape (triggeringEventId + templateKey + channel + recipient)
 * — keyed on the SAME eventId (the order.payment_confirmed event) but a
 * different templateKey, so the two dedup independently and a
 * retried/replayed event can never double-send either one.
 */
async function sendInternalNewOrderAlert(eventId: string, variables: Record<string, string | number>): Promise<void> {
  const recipient = await getOrderNotificationEmail();
  await sendToChannel("Email", recipient, {
    userId: null,
    templateKey: "order.new_internal",
    variables,
    triggeringEventId: eventId,
  });
}

async function handleOrderConfirmedNotifications(eventId: string, orderId: string): Promise<void> {
  const order = await orderRepository.findOrderByIdWithPayment(orderId);
  if (!order) return;

  const variables = buildOrderEmailVariables(order);

  // Each email is isolated — one failing (provider error, missing
  // template, bad admin-configured address) must never block the other,
  // and neither may ever throw back to emitOrderEvent's caller (the
  // order/payment flow that already succeeded by the time this runs).
  try {
    await sendNotification({
      userId: order.userId,
      recipientOverrideEmail: order.guestEmail,
      templateKey: "order.confirmed",
      variables,
      triggeringEventId: eventId,
    });
  } catch (error) {
    console.error(`[notification] failed to send customer order-confirmation email for order ${order.orderNumber}`, error);
  }

  try {
    await sendInternalNewOrderAlert(eventId, variables);
  } catch (error) {
    console.error(`[notification] failed to send internal new-order alert for order ${order.orderNumber}`, error);
  }
}

/** Order-lifecycle notifications — see this file's header comment for why this is event-driven while points-earned/referral-qualified aren't. */
export const notificationsConsumer: OrderEventConsumer = {
  async onOrderEvent(eventId, type, orderId, payload) {
    if (type === "order.payment_confirmed") {
      await handleOrderConfirmedNotifications(eventId, orderId);
      return;
    }

    const templateKey = ORDER_EVENT_TEMPLATE_KEYS[type];
    if (!templateKey) return;

    const order = await orderRepository.findOrderById(orderId);
    if (!order) return;

    const userId = typeof payload.userId === "string" ? payload.userId : null;
    await sendNotification({
      userId,
      recipientOverrideEmail: order.guestEmail,
      templateKey,
      variables: {
        orderNumber: order.orderNumber,
        grandTotal: order.grandTotal.toFixed(2),
        currency: "LKR",
      },
      triggeringEventId: eventId,
    });
  },
};

/**
 * STORY-033. A security-critical, always-send email (password reset)
 * doesn't fit sendNotification's model: it isn't gated by marketing
 * opt-in (emailOptIn is default-on for that too, but a reset must never
 * be skippable), and it has no OrderIntegrationEvent/RewardTransaction/
 * ReferralAttribution id to key triggeringEventId's dedup on — each
 * reset token is already unique, so no dedup is needed. Reuses this
 * file's own provider cache (getProviderForChannel) rather than
 * constructing a second EmailProvider/Ethereal sandbox account.
 */
export async function sendTransactionalEmail(recipient: string, subject: string, body: string): Promise<void> {
  const provider = getProviderForChannel("Email");
  const result = await provider.send(recipient, subject, body);
  // This path bypasses NotificationLog (see the doc comment above), so a
  // failed send would otherwise be completely invisible — the caller
  // (e.g. password reset) still returns success to the client either way.
  if (result.status === "failed") {
    console.error(`[notification:email] transactional send to ${recipient} failed: ${result.error}`);
  }
}

export function getPreferenceForUser(userId: string) {
  return notificationRepository.findPreferenceByUserId(userId);
}

export function updatePreferenceForUser(userId: string, input: notificationRepository.UpsertPreferenceInput) {
  return notificationRepository.upsertPreference(userId, input);
}
