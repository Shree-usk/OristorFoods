import { Prisma, type PaymentMethod, type TaxPricingDisplayMode } from "@/generated/prisma/client";
import { contactInfo as staticContactInfo } from "@/lib/footer-config";
import * as systemSettingsRepository from "@/repositories/system-settings.repository";
import * as shippingRepository from "@/repositories/shipping.repository";
import { writeAuditLog } from "@/services/audit-log.service";
import { FeatureFlagKeyConflictError, PaymentMethodKeyConflictError, PaymentMethodTagConflictError } from "@/services/system-settings.errors";
import { requirePermission } from "@/services/permission.service";

/**
 * STORY-054. One permission-gated (SystemSettings, View/Edit), audit-
 * logged function per category — mirrors rewards.service.ts's
 * updateRewardSetting shape exactly. AdminModule.SystemSettings was a
 * pre-reserved, zero-usage enum value until this story (same situation
 * CMSWorkflow was in before STORY-053).
 */

// --- Company ---

export interface CompanySettingInput {
  legalName?: string | null;
  brandName?: string | null;
  logoUrl?: string | null;
  logoAlt?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  businessRegistrationId?: string | null;
  taxId?: string | null;
  socialLinks?: { label: string; href: string }[] | null;
  contactHeroEyebrow?: string | null;
  contactHeroHeadline?: string | null;
  contactHeroSubcopy?: string | null;
  contactLocationHeading?: string | null;
  /** Export fulfilment flow. */
  pickupLocationName?: string | null;
  pickupLocationAddress?: string | null;
  pickupLocationMapUrl?: string | null;
  /** Order confirmation emails. See getOrderNotificationEmail's own doc comment for the default. */
  orderNotificationEmail?: string | null;
  /** Story 4 (Payment Restriction). See getPaymentSupportPhone's own doc comment for the default. */
  paymentSupportPhone?: string | null;
}

const DEFAULT_ORDER_NOTIFICATION_EMAIL = "order@oristor.com";
const DEFAULT_PAYMENT_SUPPORT_PHONE = "+94764358287";

export async function getCompanySetting(adminUserId: string) {
  await requirePermission(adminUserId, "SystemSettings", "View");
  return systemSettingsRepository.getCompanySetting();
}

export async function updateCompanySetting(adminUserId: string, input: CompanySettingInput) {
  await requirePermission(adminUserId, "SystemSettings", "Edit");
  // Prisma.DbNull (not JS null) clears a nullable Json column back to SQL NULL — see seo.repository.ts's own comment on the same gotcha.
  const updated = await systemSettingsRepository.updateCompanySetting({ ...input, socialLinks: input.socialLinks === null ? Prisma.DbNull : input.socialLinks });
  await writeAuditLog({ actorId: adminUserId, action: "company_setting_updated", module: "SystemSettings", targetType: "CompanySetting", targetId: "global" });
  return updated;
}

/**
 * Storefront-facing — no admin permission check, feeds the real
 * footer's contact block. Falls back to footer-config.ts's static
 * defaults field-by-field until an admin has saved a value, same
 * zero-downtime cutover STORY-052 used for nav/footer links.
 *
 * `CompanySetting.socialLinks` is captured by the admin form (see
 * `getCompanySetting`/`updateCompanySetting` above) but deliberately
 * NOT wired to the storefront's own `<SocialLinks>` component here —
 * that component's icons are fixed Lucide/brand-icon components keyed
 * by platform, the same Server→Client icon-serialization constraint
 * STORY-052 hit for nav items, and rewiring it isn't something this
 * story's AC asks for. The field exists for the admin's own record;
 * wiring it live is a future, separate decision.
 */
export async function getResolvedCompanyInfo() {
  const setting = await systemSettingsRepository.getCompanySetting();
  return {
    companyName: setting?.legalName ?? staticContactInfo.companyName,
    address: setting?.address ?? staticContactInfo.address,
    phone: setting?.phone ?? staticContactInfo.phone,
    email: setting?.email ?? staticContactInfo.email,
    // STORY-072. No static fallback for either — unlike the fields above,
    // nothing was ever configured anywhere for these, so null means "an
    // admin hasn't set this yet," never a fabricated value.
    businessHours: setting?.businessHours ?? null,
    socialLinks: (setting?.socialLinks as { label: string; href: string }[] | null) ?? null,
    // STORY-074. Contact page copy, admin-editable via /admin/story-pages.
    // Falls back to the page's own original literal copy until an admin
    // saves a value — same zero-downtime cutover as every field above.
    contactHeroEyebrow: setting?.contactHeroEyebrow ?? "Contact Us",
    contactHeroHeadline: setting?.contactHeroHeadline ?? "Let's talk about good food.",
    contactHeroSubcopy:
      setting?.contactHeroSubcopy ??
      "From authentic Sri Lankan flavours to international partnerships, we'd love to hear from you.",
    contactLocationHeading: setting?.contactLocationHeading ?? "Come and meet us.",
  };
}

/**
 * Export fulfilment flow — checkout's own read (unguarded, same reasoning
 * as getResolvedCompanyInfo above: storefront-facing, no admin session
 * exists at checkout). Null until an admin has configured it — the
 * Pickup checkout step disables itself with a clear message rather than
 * ever showing a fabricated location (see checkout.service.ts).
 */
export async function getPickupLocation() {
  const setting = await systemSettingsRepository.getCompanySetting();
  if (!setting?.pickupLocationName || !setting?.pickupLocationAddress) return null;
  return { name: setting.pickupLocationName, address: setting.pickupLocationAddress, mapUrl: setting.pickupLocationMapUrl };
}

/**
 * Order confirmation emails. The internal "new order" alert's recipient —
 * unlike pickupLocationName/contactHeroEyebrow above, this has a real,
 * working default (order@oristor.com, per the brief) rather than "null
 * until an admin sets it," since the internal alert must go somewhere
 * from day one. Storefront/notification-pipeline-facing — no admin
 * session at this call site (notification.service.ts's order-event
 * consumer).
 */
export async function getOrderNotificationEmail(): Promise<string> {
  const setting = await systemSettingsRepository.getCompanySetting();
  return setting?.orderNotificationEmail ?? DEFAULT_ORDER_NOTIFICATION_EMAIL;
}

/**
 * Story 4 (Payment Restriction). The checkout wizard's restricted-payment
 * banner shows this so a customer confused about why their packaged
 * order's payment choice is limited can call for clarification. Same
 * "real default from day one" reasoning as getOrderNotificationEmail
 * above — storefront-facing, no admin session at checkout.
 */
export async function getPaymentSupportPhone(): Promise<string> {
  const setting = await systemSettingsRepository.getCompanySetting();
  return setting?.paymentSupportPhone ?? DEFAULT_PAYMENT_SUPPORT_PHONE;
}

// --- Announcement bar (Header/Nav redesign) ---

export interface AnnouncementBarSettingInput {
  message?: string | null;
  linkLabel?: string | null;
  linkHref?: string | null;
  isEnabled?: boolean;
}

export async function getAnnouncementBarSetting(adminUserId: string) {
  await requirePermission(adminUserId, "SystemSettings", "View");
  return systemSettingsRepository.getAnnouncementBarSetting();
}

export async function updateAnnouncementBarSetting(adminUserId: string, input: AnnouncementBarSettingInput) {
  await requirePermission(adminUserId, "SystemSettings", "Edit");
  const updated = await systemSettingsRepository.updateAnnouncementBarSetting(input);
  await writeAuditLog({ actorId: adminUserId, action: "announcement_bar_setting_updated", module: "SystemSettings", targetType: "AnnouncementBarSetting", targetId: "global" });
  return updated;
}

/**
 * Storefront-facing — no admin session at this call site (header renders
 * on every route). Hidden by default: null until an admin has both
 * enabled it and set a message, same "no fabricated fallback" rule as
 * getResolvedCompanyInfo's contactHero* fields above.
 */
export async function getResolvedAnnouncementBar() {
  const setting = await systemSettingsRepository.getAnnouncementBarSetting();
  if (!setting?.isEnabled || !setting?.message) return null;
  return { message: setting.message, linkLabel: setting.linkLabel, linkHref: setting.linkHref };
}

// --- Currencies ---

export interface CurrencySettingInput {
  baseCurrency?: string;
  supportedCurrencies?: string[];
  manualExchangeRates?: Record<string, number> | null;
}

export async function getCurrencySetting(adminUserId: string) {
  await requirePermission(adminUserId, "SystemSettings", "View");
  return systemSettingsRepository.getCurrencySetting();
}

export async function updateCurrencySetting(adminUserId: string, input: CurrencySettingInput) {
  await requirePermission(adminUserId, "SystemSettings", "Edit");
  const updated = await systemSettingsRepository.updateCurrencySetting({ ...input, manualExchangeRates: input.manualExchangeRates === null ? Prisma.DbNull : input.manualExchangeRates });
  await writeAuditLog({ actorId: adminUserId, action: "currency_setting_updated", module: "SystemSettings", targetType: "CurrencySetting", targetId: "global" });
  return updated;
}

// --- Languages ---

export interface LocaleSettingInput {
  defaultLocale?: string;
  supportedLocales?: string[];
}

export async function getLocaleSetting(adminUserId: string) {
  await requirePermission(adminUserId, "SystemSettings", "View");
  return systemSettingsRepository.getLocaleSetting();
}

export async function updateLocaleSetting(adminUserId: string, input: LocaleSettingInput) {
  await requirePermission(adminUserId, "SystemSettings", "Edit");
  const updated = await systemSettingsRepository.updateLocaleSetting(input);
  await writeAuditLog({ actorId: adminUserId, action: "locale_setting_updated", module: "SystemSettings", targetType: "LocaleSetting", targetId: "global" });
  return updated;
}

// --- Taxes ---

export async function getTaxSettings(adminUserId: string) {
  await requirePermission(adminUserId, "SystemSettings", "View");
  const [setting, rules] = await Promise.all([systemSettingsRepository.getTaxSetting(), systemSettingsRepository.listTaxRateRules()]);
  return { setting, rules };
}

export async function updateTaxDisplayMode(adminUserId: string, pricingDisplayMode: TaxPricingDisplayMode) {
  await requirePermission(adminUserId, "SystemSettings", "Edit");
  const updated = await systemSettingsRepository.updateTaxSetting(pricingDisplayMode);
  await writeAuditLog({ actorId: adminUserId, action: "tax_setting_updated", module: "SystemSettings", targetType: "TaxSetting", targetId: "global" });
  return updated;
}

export interface TaxRateRuleInput {
  region: string;
  category: string | null;
  ratePercent: number;
  isActive: boolean;
}

export async function createTaxRateRule(adminUserId: string, input: TaxRateRuleInput) {
  await requirePermission(adminUserId, "SystemSettings", "Edit");
  const rule = await systemSettingsRepository.createTaxRateRule({ ...input, ratePercent: input.ratePercent.toFixed(2) });
  await writeAuditLog({ actorId: adminUserId, action: "tax_rate_rule_created", module: "SystemSettings", targetType: "TaxRateRule", targetId: rule.id });
  return rule;
}

export async function updateTaxRateRule(adminUserId: string, id: string, input: Partial<TaxRateRuleInput>) {
  await requirePermission(adminUserId, "SystemSettings", "Edit");
  const rule = await systemSettingsRepository.updateTaxRateRule(id, { ...input, ratePercent: input.ratePercent?.toFixed(2) });
  await writeAuditLog({ actorId: adminUserId, action: "tax_rate_rule_updated", module: "SystemSettings", targetType: "TaxRateRule", targetId: id });
  return rule;
}

export async function deleteTaxRateRule(adminUserId: string, id: string) {
  await requirePermission(adminUserId, "SystemSettings", "Edit");
  await systemSettingsRepository.deleteTaxRateRule(id);
  await writeAuditLog({ actorId: adminUserId, action: "tax_rate_rule_deleted", module: "SystemSettings", targetType: "TaxRateRule", targetId: id });
}

// --- Shipping (the global free-shipping threshold only — zone rates are STORY-055's) ---

export async function getFreeShippingThreshold(adminUserId: string) {
  await requirePermission(adminUserId, "SystemSettings", "View");
  return shippingRepository.getFreeShippingThreshold();
}

export async function updateFreeShippingThreshold(adminUserId: string, value: number) {
  await requirePermission(adminUserId, "SystemSettings", "Edit");
  const updated = await shippingRepository.updateFreeShippingThreshold(value);
  await writeAuditLog({ actorId: adminUserId, action: "free_shipping_threshold_updated", module: "SystemSettings", targetType: "ShippingSetting", targetId: "global" });
  return updated;
}

// --- Payment methods ---

export async function listPaymentMethods(adminUserId: string) {
  await requirePermission(adminUserId, "SystemSettings", "View");
  return systemSettingsRepository.listPaymentMethods();
}

interface PaymentMethodAdminInput {
  key: string;
  label: string;
  enabled: boolean;
  /** Story 4 (Payment Restriction). Tags this row as one of checkout's real, selectable methods — null/omitted keeps it purely decorative, same as every row before Story 4. */
  method?: PaymentMethod | null;
  allowedForRestrictedOrders?: boolean;
}

async function requireNoPaymentMethodTagConflict(method: PaymentMethod | null | undefined, excludeId?: string) {
  if (!method) return;
  const existing = await systemSettingsRepository.findPaymentMethodByMethod(method);
  if (existing && existing.id !== excludeId) throw new PaymentMethodTagConflictError();
}

export async function createPaymentMethod(adminUserId: string, input: PaymentMethodAdminInput) {
  await requirePermission(adminUserId, "SystemSettings", "Edit");
  const existing = await systemSettingsRepository.listPaymentMethods();
  if (existing.some((method) => method.key === input.key)) throw new PaymentMethodKeyConflictError();
  await requireNoPaymentMethodTagConflict(input.method);

  const sortOrder = await systemSettingsRepository.nextPaymentMethodSortOrder();
  const method = await systemSettingsRepository.createPaymentMethod({ ...input, sortOrder });
  await writeAuditLog({ actorId: adminUserId, action: "payment_method_created", module: "SystemSettings", targetType: "PaymentMethodSetting", targetId: method.id });
  return method;
}

export async function updatePaymentMethod(adminUserId: string, id: string, input: Omit<Partial<PaymentMethodAdminInput>, "key">) {
  await requirePermission(adminUserId, "SystemSettings", "Edit");
  await requireNoPaymentMethodTagConflict(input.method, id);
  const method = await systemSettingsRepository.updatePaymentMethod(id, input);
  await writeAuditLog({ actorId: adminUserId, action: "payment_method_updated", module: "SystemSettings", targetType: "PaymentMethodSetting", targetId: id });
  return method;
}

export async function deletePaymentMethod(adminUserId: string, id: string) {
  await requirePermission(adminUserId, "SystemSettings", "Edit");
  await systemSettingsRepository.deletePaymentMethod(id);
  await writeAuditLog({ actorId: adminUserId, action: "payment_method_deleted", module: "SystemSettings", targetType: "PaymentMethodSetting", targetId: id });
}

// --- Bank accounts (Export fulfilment flow) ---

export interface BankAccountAdminInput {
  bankName: string;
  accountName: string;
  accountNumber: string;
  branch?: string | null;
  swiftCode?: string | null;
  currency: string;
  enabled: boolean;
}

export async function listBankAccounts(adminUserId: string) {
  await requirePermission(adminUserId, "SystemSettings", "View");
  return systemSettingsRepository.listBankAccounts();
}

/** Checkout's own read — unguarded, same reasoning as getPickupLocation above. */
export async function listEligibleBankAccounts() {
  return systemSettingsRepository.listEnabledBankAccounts();
}

export async function createBankAccount(adminUserId: string, input: BankAccountAdminInput) {
  await requirePermission(adminUserId, "SystemSettings", "Edit");
  const sortOrder = await systemSettingsRepository.nextBankAccountSortOrder();
  const account = await systemSettingsRepository.createBankAccount({ ...input, sortOrder });
  await writeAuditLog({ actorId: adminUserId, action: "bank_account_created", module: "SystemSettings", targetType: "BankAccountSetting", targetId: account.id });
  return account;
}

export async function updateBankAccount(adminUserId: string, id: string, input: Partial<BankAccountAdminInput>) {
  await requirePermission(adminUserId, "SystemSettings", "Edit");
  const account = await systemSettingsRepository.updateBankAccount(id, input);
  await writeAuditLog({ actorId: adminUserId, action: "bank_account_updated", module: "SystemSettings", targetType: "BankAccountSetting", targetId: id });
  return account;
}

export async function deleteBankAccount(adminUserId: string, id: string) {
  await requirePermission(adminUserId, "SystemSettings", "Edit");
  await systemSettingsRepository.deleteBankAccount(id);
  await writeAuditLog({ actorId: adminUserId, action: "bank_account_deleted", module: "SystemSettings", targetType: "BankAccountSetting", targetId: id });
}

// --- Feature flags ---

export async function listFeatureFlags(adminUserId: string) {
  await requirePermission(adminUserId, "SystemSettings", "View");
  return systemSettingsRepository.listFeatureFlags();
}

export async function createFeatureFlag(adminUserId: string, input: { key: string; enabled: boolean; description: string | null }) {
  await requirePermission(adminUserId, "SystemSettings", "Edit");
  const existing = await systemSettingsRepository.findFeatureFlagByKey(input.key);
  if (existing) throw new FeatureFlagKeyConflictError();

  const flag = await systemSettingsRepository.createFeatureFlag(input);
  await writeAuditLog({ actorId: adminUserId, action: "feature_flag_created", module: "SystemSettings", targetType: "FeatureFlag", targetId: flag.id });
  return flag;
}

export async function updateFeatureFlag(adminUserId: string, id: string, input: { enabled?: boolean; description?: string | null }) {
  await requirePermission(adminUserId, "SystemSettings", "Edit");
  const flag = await systemSettingsRepository.updateFeatureFlag(id, input);
  await writeAuditLog({ actorId: adminUserId, action: "feature_flag_updated", module: "SystemSettings", targetType: "FeatureFlag", targetId: id });
  return flag;
}

export async function deleteFeatureFlag(adminUserId: string, id: string) {
  await requirePermission(adminUserId, "SystemSettings", "Edit");
  await systemSettingsRepository.deleteFeatureFlag(id);
  await writeAuditLog({ actorId: adminUserId, action: "feature_flag_deleted", module: "SystemSettings", targetType: "FeatureFlag", targetId: id });
}

/** No permission check — a real, generic helper any future code can call to check a flag, same "take effect without a deploy" the AC asks for, without inventing a fake consumer. Missing key = disabled, never an error. */
export async function isFeatureEnabled(key: string): Promise<boolean> {
  const flag = await systemSettingsRepository.findFeatureFlagByKey(key);
  return flag?.enabled ?? false;
}

// --- Inventory (Low Stock threshold) ---

export async function getLowStockThreshold(): Promise<number> {
  const setting = await systemSettingsRepository.getInventorySetting();
  return setting?.lowStockThreshold ?? 10;
}

export async function updateLowStockThreshold(adminUserId: string, lowStockThreshold: number) {
  await requirePermission(adminUserId, "SystemSettings", "Edit");
  const updated = await systemSettingsRepository.updateInventorySetting(lowStockThreshold);
  await writeAuditLog({ actorId: adminUserId, action: "inventory_setting_updated", module: "SystemSettings", targetType: "InventorySetting", targetId: "global" });
  return updated;
}
