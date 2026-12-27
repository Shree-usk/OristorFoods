/**
 * One-off, safe-to-rerun upgrade for the order-confirmation-emails story.
 * Run once against each already-seeded database (staging, then production)
 * after `npx prisma migrate deploy` has applied the
 * `add_order_notification_fields` migration:
 *
 *   npx tsx scripts/upgrade-order-confirmation-emails.ts
 *
 * Deliberately does NOT call seedNotificationTemplates() (the full seed) —
 * that would touch all 12 template types and could overwrite content a
 * business-team admin has since edited via the Notification Templates
 * console. This script only touches the two rows this story needs:
 *
 *   1. "order.new_internal" / Email — brand new row. Created only if a row
 *      with that templateKey+channel doesn't already exist.
 *   2. "order.confirmed" / Email — already exists in production. Its
 *      `subject`/`body` are left completely untouched (an admin may have
 *      customized them); only `bodyText` is backfilled, and only when it
 *      is still null, so the new plain-text-fallback column gets a sane
 *      default without clobbering any admin edit to the HTML body.
 */
import "dotenv/config";

import { prisma } from "../src/lib/db";
import {
  ORDER_CONFIRMED_CUSTOMER_TEXT,
  ORDER_NEW_INTERNAL_HTML,
  ORDER_NEW_INTERNAL_TEXT,
} from "../prisma/seed-notifications";

async function main() {
  const existingConfirmed = await prisma.notificationTemplate.findUnique({
    where: { templateKey_channel: { templateKey: "order.confirmed", channel: "Email" } },
  });

  if (!existingConfirmed) {
    throw new Error(
      '"order.confirmed"/Email not found — this script expects an already-seeded database. Run the full seed (prisma/seed.ts) first on a brand-new database instead.',
    );
  }

  if (existingConfirmed.bodyText === null) {
    await prisma.notificationTemplate.update({
      where: { id: existingConfirmed.id },
      data: { bodyText: ORDER_CONFIRMED_CUSTOMER_TEXT },
    });
    console.log('Backfilled bodyText on "order.confirmed"/Email.');
  } else {
    console.log('"order.confirmed"/Email already has a bodyText — left untouched.');
  }

  const existingInternal = await prisma.notificationTemplate.findUnique({
    where: { templateKey_channel: { templateKey: "order.new_internal", channel: "Email" } },
  });

  if (existingInternal) {
    console.log('"order.new_internal"/Email already exists — left untouched.');
  } else {
    await prisma.notificationTemplate.create({
      data: {
        templateKey: "order.new_internal",
        channel: "Email",
        subject: "New order {{orderNumber}} — {{currency}} {{grandTotal}}",
        body: ORDER_NEW_INTERNAL_HTML,
        bodyText: ORDER_NEW_INTERNAL_TEXT,
        isActive: true,
      },
    });
    console.log('Created "order.new_internal"/Email.');
  }
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
