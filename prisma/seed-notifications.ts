import { prisma } from "../src/lib/db";

/**
 * Notification template seed (STORY-032). Real, working (if plain) copy
 * for all 6 notification types × 3 channels — this is exactly the
 * content STORY-054's future admin authoring UI will edit, per
 * CLAUDE.md's Admin Console Principle. Seeded now so the feature works
 * end to end today, rather than shipping trigger/delivery plumbing with
 * nowhere for message copy to live.
 *
 * Order confirmation emails. Upsert (not create) so this function is
 * safe to re-run against an already-seeded database — needed the moment
 * this story added two brand-new rows (order.confirmed's Email row
 * upgraded to branded HTML, plus the new order.new_internal row) without
 * being able to touch production data directly (see
 * docs/architecture-decisions.md's order-confirmation-emails entry for
 * the exact one-off command to run against an existing database).
 */

export const ORDER_CONFIRMED_CUSTOMER_HTML = `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Order Confirmed</title>
  </head>
  <body style="margin:0;padding:0;background-color:#FAF7F2;font-family:Georgia,'Times New Roman',serif;color:#2F2B2A;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#FAF7F2;">
      <tr>
        <td align="center" style="padding:32px 16px;">
          <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;background-color:#FFFDF9;border-radius:8px;overflow:hidden;">
            <tr>
              <td align="center" style="background-color:#B22222;padding:28px 24px;">
                <span style="font-size:24px;letter-spacing:2px;color:#FFFDF9;font-weight:bold;">ORISTOR</span>
              </td>
            </tr>
            <tr>
              <td style="padding:32px 32px 8px 32px;">
                <h1 style="margin:0 0 8px 0;font-size:22px;color:#2F2B2A;">Thank you, {{customerName}}!</h1>
                <p style="margin:0;font-size:15px;line-height:1.6;color:#2F2B2A;">
                  Your order <strong>{{orderNumber}}</strong> placed on {{orderDate}} has been confirmed and is being prepared.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:24px 32px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px;">
                  <thead>
                    <tr>
                      <th align="left" style="border-bottom:2px solid #2F2B2A;padding-bottom:8px;">Item</th>
                      <th align="center" style="border-bottom:2px solid #2F2B2A;padding-bottom:8px;">Qty</th>
                      <th align="right" style="border-bottom:2px solid #2F2B2A;padding-bottom:8px;">LKR</th>
                    </tr>
                  </thead>
                  <tbody>
                    {{itemsHtml}}
                  </tbody>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:0 32px 24px 32px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;">
                  <tr><td style="padding:2px 0;">Subtotal</td><td style="padding:2px 0;text-align:right;">{{subtotal}}</td></tr>
                  {{discountRowHtml}}
                  <tr><td style="padding:2px 0;">Delivery</td><td style="padding:2px 0;text-align:right;">{{deliveryCharge}}</td></tr>
                  {{taxRowHtml}}
                  <tr><td style="padding:8px 0;border-top:1px solid #2F2B2A;font-weight:bold;">Total</td><td style="padding:8px 0;border-top:1px solid #2F2B2A;text-align:right;font-weight:bold;">{{currency}} {{grandTotal}}</td></tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:0 32px 24px 32px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                  <tr>
                    <td width="50%" valign="top" style="padding-right:12px;font-size:13px;">
                      <p style="margin:0 0 4px 0;font-weight:bold;color:#B22222;">Delivery address</p>
                      <p style="margin:0;line-height:1.5;">{{shippingAddressHtml}}</p>
                    </td>
                    <td width="50%" valign="top" style="font-size:13px;">
                      <p style="margin:0 0 4px 0;font-weight:bold;color:#B22222;">Payment</p>
                      <p style="margin:0;line-height:1.5;">{{paymentMethod}}<br />Status: {{paymentStatus}}</p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:0 32px 32px 32px;">
                <a href="{{trackingUrl}}" style="display:inline-block;background-color:#B22222;color:#FFFDF9;text-decoration:none;padding:12px 28px;border-radius:4px;font-size:14px;font-weight:bold;">Track your order</a>
              </td>
            </tr>
            <tr>
              <td align="center" style="background-color:#F2ECE4;padding:20px 24px;font-size:12px;color:#8A817C;">
                Oristor Food Products (Pvt) Ltd — thank you for shopping with us.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

export const ORDER_CONFIRMED_CUSTOMER_TEXT = `Thank you, {{customerName}}!

Your order {{orderNumber}} placed on {{orderDate}} has been confirmed and is being prepared.

ITEMS
{{itemsText}}

Subtotal: {{subtotal}}
{{discountRowText}}Delivery: {{deliveryCharge}}
{{taxRowText}}Total: {{currency}} {{grandTotal}}

Delivery address:
{{shippingAddressText}}

Payment: {{paymentMethod}} — Status: {{paymentStatus}}

Track your order: {{trackingUrl}}

Oristor Food Products (Pvt) Ltd — thank you for shopping with us.`;

export const ORDER_NEW_INTERNAL_HTML = `<!DOCTYPE html>
<html>
  <head><meta charset="utf-8" /></head>
  <body style="margin:0;padding:0;background-color:#FAF7F2;font-family:Arial,Helvetica,sans-serif;color:#2F2B2A;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#FAF7F2;">
      <tr>
        <td align="center" style="padding:24px 16px;">
          <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;background-color:#FFFDF9;border-radius:8px;overflow:hidden;">
            <tr>
              <td style="background-color:#2F2B2A;padding:18px 24px;">
                <span style="font-size:16px;letter-spacing:1px;color:#FFFDF9;font-weight:bold;">ORISTOR — New Order</span>
              </td>
            </tr>
            <tr>
              <td style="padding:24px;">
                <p style="margin:0 0 12px 0;font-size:15px;">
                  Order <strong>{{orderNumber}}</strong> placed {{orderDate}} — <strong>{{currency}} {{grandTotal}}</strong> ({{paymentMethod}}, {{paymentStatus}}).
                </p>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;margin-bottom:16px;">
                  <tr><td style="padding:2px 0;color:#8A817C;">Customer</td><td style="padding:2px 0;text-align:right;">{{customerName}}</td></tr>
                  <tr><td style="padding:2px 0;color:#8A817C;">Email</td><td style="padding:2px 0;text-align:right;">{{customerEmail}}</td></tr>
                  <tr><td style="padding:2px 0;color:#8A817C;">Phone</td><td style="padding:2px 0;text-align:right;">{{customerPhone}}</td></tr>
                </table>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:13px;margin-bottom:16px;">
                  <thead>
                    <tr><th align="left" style="border-bottom:1px solid #E5DED5;padding-bottom:6px;">Item</th><th align="center" style="border-bottom:1px solid #E5DED5;padding-bottom:6px;">Qty</th><th align="right" style="border-bottom:1px solid #E5DED5;padding-bottom:6px;">LKR</th></tr>
                  </thead>
                  <tbody>{{itemsHtml}}</tbody>
                </table>
                <p style="margin:0 0 4px 0;font-size:13px;font-weight:bold;">Delivery address</p>
                <p style="margin:0 0 16px 0;font-size:13px;line-height:1.5;">{{shippingAddressHtml}}</p>
                <a href="{{adminOrderUrl}}" style="display:inline-block;background-color:#B22222;color:#FFFDF9;text-decoration:none;padding:10px 20px;border-radius:4px;font-size:13px;font-weight:bold;">Open in admin console</a>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

export const ORDER_NEW_INTERNAL_TEXT = `New order {{orderNumber}} — {{currency}} {{grandTotal}} ({{paymentMethod}}, {{paymentStatus}})
Placed: {{orderDate}}

Customer: {{customerName}}
Email: {{customerEmail}}
Phone: {{customerPhone}}

ITEMS
{{itemsText}}

Delivery address:
{{shippingAddressText}}

Open in admin console: {{adminOrderUrl}}`;

export async function seedNotificationTemplates() {
  const templates = [
    {
      templateKey: "order.confirmed",
      email: {
        subject: "Your Oristor order {{orderNumber}} is confirmed",
        body: ORDER_CONFIRMED_CUSTOMER_HTML,
        bodyText: ORDER_CONFIRMED_CUSTOMER_TEXT,
      },
      sms: "Oristor: Order {{orderNumber}} confirmed. Total {{currency}} {{grandTotal}}. Thank you for shopping with us!",
      whatsapp: "Your Oristor order *{{orderNumber}}* is confirmed. Total: {{currency}} {{grandTotal}}. We'll let you know when it ships.",
    },
    {
      templateKey: "order.dispatched",
      email: {
        subject: "Your Oristor order {{orderNumber}} has shipped",
        body: "Good news — order {{orderNumber}} is on its way to you.",
      },
      sms: "Oristor: Order {{orderNumber}} has shipped and is on its way.",
      whatsapp: "Your Oristor order *{{orderNumber}}* has shipped and is on its way to you.",
    },
    {
      templateKey: "order.delivered",
      email: {
        subject: "Your Oristor order {{orderNumber}} has been delivered",
        body: "Order {{orderNumber}} has been delivered. We hope you enjoy it — thank you for choosing Oristor.",
      },
      sms: "Oristor: Order {{orderNumber}} has been delivered. Enjoy!",
      whatsapp: "Your Oristor order *{{orderNumber}}* has been delivered. Enjoy, and thank you for shopping with us!",
    },
    {
      templateKey: "order.cancelled",
      email: {
        subject: "Your Oristor order {{orderNumber}} was cancelled",
        body: "Order {{orderNumber}} has been cancelled. If you paid for this order, a refund is being processed.",
      },
      sms: "Oristor: Order {{orderNumber}} was cancelled. Any payment will be refunded.",
      whatsapp: "Your Oristor order *{{orderNumber}}* was cancelled. Any payment made will be refunded.",
    },
    // Export fulfilment flow.
    {
      templateKey: "order.ready_for_pickup",
      email: {
        subject: "Your Oristor order {{orderNumber}} is ready for pickup",
        body: "Order {{orderNumber}} is ready for you to collect. Please bring a copy of your order confirmation.",
      },
      sms: "Oristor: Order {{orderNumber}} is ready for pickup.",
      whatsapp: "Your Oristor order *{{orderNumber}}* is ready for pickup. Please bring a copy of your order confirmation.",
    },
    {
      templateKey: "rewards.points_earned",
      email: {
        subject: "You earned {{points}} Oristor reward points",
        body: "You just earned {{points}} reward points. Check your balance and redeem them on your next order.",
      },
      sms: "Oristor: You earned {{points}} reward points!",
      whatsapp: "You just earned *{{points}}* Oristor reward points! Redeem them on your next order.",
    },
    {
      templateKey: "referral.qualified",
      email: {
        subject: "Your Oristor referral just earned you {{points}} points",
        body: "A friend you referred just completed a qualifying order — you've been credited {{points}} reward points. Thanks for spreading the word!",
      },
      sms: "Oristor: Your referral qualified! You earned {{points}} reward points.",
      whatsapp: "Your referral just qualified — you earned *{{points}}* Oristor reward points! Thanks for sharing.",
    },
    // STORY-045.
    {
      templateKey: "review.approved",
      email: {
        subject: "Your Oristor product review is now live",
        body: "Thanks for your review of {{productName}} — it's now published and visible to other customers.",
      },
      sms: "Oristor: Your review of {{productName}} is now live. Thanks for sharing!",
      whatsapp: "Your Oristor review of *{{productName}}* is now live. Thanks for sharing your feedback!",
    },
    {
      templateKey: "recipe_review.approved",
      email: {
        subject: "Your Oristor recipe review is now live",
        body: "Thanks for your review of {{recipeTitle}} — it's now approved and visible to other customers.",
      },
      sms: "Oristor: Your review of {{recipeTitle}} is now live. Thanks for sharing!",
      whatsapp: "Your Oristor review of *{{recipeTitle}}* is now live. Thanks for sharing your feedback!",
    },
    // STORY-046.
    {
      templateKey: "qa.question_answered",
      email: {
        subject: "Your question about {{productName}} has been answered",
        body: "Your question about {{productName}} has been answered by our team and is now published on the product page.",
      },
      sms: "Oristor: Your question about {{productName}} has been answered. Check the product page for details.",
      whatsapp: "Your question about *{{productName}}* has been answered — check the product page for details.",
    },
    // STORY-046.1.
    {
      templateKey: "recipe_qa.question_answered",
      email: {
        subject: "Your question about {{recipeTitle}} has been answered",
        body: "Your question about {{recipeTitle}} has been answered by our team and is now published on the recipe page.",
      },
      sms: "Oristor: Your question about {{recipeTitle}} has been answered. Check the recipe page for details.",
      whatsapp: "Your question about *{{recipeTitle}}* has been answered — check the recipe page for details.",
    },
  ];

  // Order confirmation emails. Email-only — an internal "new order" alert
  // has no SMS/WhatsApp counterpart (not in the brief's scope), so it
  // sits outside the uniform 3-channel `templates` array above rather
  // than forcing empty SMS/WhatsApp rows into existence.
  const emailOnlyTemplates = [
    {
      templateKey: "order.new_internal",
      subject: "New order {{orderNumber}} — {{currency}} {{grandTotal}}",
      body: ORDER_NEW_INTERNAL_HTML,
      bodyText: ORDER_NEW_INTERNAL_TEXT,
    },
  ];

  for (const template of templates) {
    await prisma.notificationTemplate.upsert({
      where: { templateKey_channel: { templateKey: template.templateKey, channel: "Email" } },
      create: { templateKey: template.templateKey, channel: "Email", subject: template.email.subject, body: template.email.body, bodyText: template.email.bodyText ?? null },
      update: { subject: template.email.subject, body: template.email.body, bodyText: template.email.bodyText ?? null },
    });
    await prisma.notificationTemplate.upsert({
      where: { templateKey_channel: { templateKey: template.templateKey, channel: "SMS" } },
      create: { templateKey: template.templateKey, channel: "SMS", body: template.sms },
      update: { body: template.sms },
    });
    await prisma.notificationTemplate.upsert({
      where: { templateKey_channel: { templateKey: template.templateKey, channel: "WhatsApp" } },
      create: { templateKey: template.templateKey, channel: "WhatsApp", body: template.whatsapp },
      update: { body: template.whatsapp },
    });
  }

  for (const template of emailOnlyTemplates) {
    await prisma.notificationTemplate.upsert({
      where: { templateKey_channel: { templateKey: template.templateKey, channel: "Email" } },
      create: { templateKey: template.templateKey, channel: "Email", subject: template.subject, body: template.body, bodyText: template.bodyText },
      update: { subject: template.subject, body: template.body, bodyText: template.bodyText },
    });
  }

  return { templateTypes: templates.length + emailOnlyTemplates.length, rows: templates.length * 3 + emailOnlyTemplates.length };
}
