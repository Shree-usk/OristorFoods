import type { Metadata } from "next";
import { connection } from "next/server";

import { CheckoutWizard } from "@/components/storefront/checkout/checkout-wizard";
import { Section } from "@/components/storefront/layout/section";
import { getPaymentSupportPhone } from "@/services/system-settings.service";

export const metadata: Metadata = {
  title: "Checkout",
  description: "Complete your Oristor order — delivery address, delivery method, payment, and review.",
  robots: { index: false },
};

export default async function CheckoutPage() {
  // Forces this route dynamic, same as contact-us/page.tsx's own STORY-074
  // precedent — paymentSupportPhone is admin-editable; a statically
  // prerendered page would keep serving its build-time snapshot until the
  // next redeploy.
  await connection();

  const paymentSupportPhone = await getPaymentSupportPhone();

  return (
    <Section>
      <h1 className="text-h1 font-heading text-charcoal">Checkout</h1>
      <CheckoutWizard paymentSupportPhone={paymentSupportPhone} />
    </Section>
  );
}
