/** STORY-054. Fetch wrappers for /api/admin/settings/*. */

async function assertOkWithServerMessage(response: Response, fallback: string): Promise<void> {
  if (response.ok) return;
  const body = await response.json().catch(() => ({ error: fallback }));
  throw new Error(body.error ?? fallback);
}

export interface CompanySetting {
  id: string;
  legalName: string | null;
  brandName: string | null;
  logoUrl: string | null;
  logoAlt: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  businessRegistrationId: string | null;
  taxId: string | null;
  socialLinks: { label: string; href: string }[] | null;
  contactHeroEyebrow: string | null;
  contactHeroHeadline: string | null;
  contactHeroSubcopy: string | null;
  contactLocationHeading: string | null;
  /** Export fulfilment flow. */
  pickupLocationName: string | null;
  pickupLocationAddress: string | null;
  pickupLocationMapUrl: string | null;
  /** Order confirmation emails. The internal "new order" alert's recipient — defaults to order@oristor.com when unset. */
  orderNotificationEmail: string | null;
  /** Story 4 (Payment Restriction). Shown in the checkout restricted-payment banner — defaults to a fixed number when unset. */
  paymentSupportPhone: string | null;
}

export type CompanySettingInput = Partial<Omit<CompanySetting, "id">>;

export async function fetchCompanySetting(): Promise<CompanySetting | null> {
  const response = await fetch("/api/admin/settings/company");
  if (!response.ok) throw new Error(`Failed to load company settings (${response.status})`);
  return response.json();
}

export async function updateCompanySetting(input: CompanySettingInput): Promise<CompanySetting> {
  const response = await fetch("/api/admin/settings/company", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  await assertOkWithServerMessage(response, "Failed to save company settings");
  return response.json();
}

export interface AnnouncementBarSetting {
  id: string;
  message: string | null;
  linkLabel: string | null;
  linkHref: string | null;
  isEnabled: boolean;
}

export type AnnouncementBarSettingInput = Partial<Omit<AnnouncementBarSetting, "id">>;

export async function fetchAnnouncementBarSetting(): Promise<AnnouncementBarSetting | null> {
  const response = await fetch("/api/admin/settings/announcement-bar");
  if (!response.ok) throw new Error(`Failed to load announcement bar settings (${response.status})`);
  return response.json();
}

export async function updateAnnouncementBarSetting(input: AnnouncementBarSettingInput): Promise<AnnouncementBarSetting> {
  const response = await fetch("/api/admin/settings/announcement-bar", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  await assertOkWithServerMessage(response, "Failed to save announcement bar settings");
  return response.json();
}

export interface CurrencySetting {
  id: string;
  baseCurrency: string;
  supportedCurrencies: string[];
  manualExchangeRates: Record<string, number> | null;
}

export async function fetchCurrencySetting(): Promise<CurrencySetting | null> {
  const response = await fetch("/api/admin/settings/currencies");
  if (!response.ok) throw new Error(`Failed to load currency settings (${response.status})`);
  return response.json();
}

export async function updateCurrencySetting(input: Partial<Omit<CurrencySetting, "id">>): Promise<CurrencySetting> {
  const response = await fetch("/api/admin/settings/currencies", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  await assertOkWithServerMessage(response, "Failed to save currency settings");
  return response.json();
}

export interface LocaleSetting {
  id: string;
  defaultLocale: string;
  supportedLocales: string[];
}

export async function fetchLocaleSetting(): Promise<LocaleSetting | null> {
  const response = await fetch("/api/admin/settings/locales");
  if (!response.ok) throw new Error(`Failed to load locale settings (${response.status})`);
  return response.json();
}

export async function updateLocaleSetting(input: Partial<Omit<LocaleSetting, "id">>): Promise<LocaleSetting> {
  const response = await fetch("/api/admin/settings/locales", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  await assertOkWithServerMessage(response, "Failed to save locale settings");
  return response.json();
}

export type TaxPricingDisplayModeValue = "Inclusive" | "Exclusive";

export interface TaxRateRule {
  id: string;
  region: string;
  category: string | null;
  ratePercent: string;
  isActive: boolean;
}

export interface TaxSettings {
  setting: { id: string; pricingDisplayMode: TaxPricingDisplayModeValue } | null;
  rules: TaxRateRule[];
}

export async function fetchTaxSettings(): Promise<TaxSettings> {
  const response = await fetch("/api/admin/settings/taxes");
  if (!response.ok) throw new Error(`Failed to load tax settings (${response.status})`);
  return response.json();
}

export async function updateTaxDisplayMode(pricingDisplayMode: TaxPricingDisplayModeValue) {
  const response = await fetch("/api/admin/settings/taxes", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pricingDisplayMode }) });
  await assertOkWithServerMessage(response, "Failed to save the tax display mode");
  return response.json();
}

export interface TaxRateRuleInput {
  region: string;
  category: string | null;
  ratePercent: number;
  isActive: boolean;
}

export async function createTaxRateRule(input: TaxRateRuleInput): Promise<TaxRateRule> {
  const response = await fetch("/api/admin/settings/tax-rules", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  await assertOkWithServerMessage(response, "Failed to add the tax rule");
  return response.json();
}

export async function updateTaxRateRule(id: string, input: Partial<TaxRateRuleInput>): Promise<TaxRateRule> {
  const response = await fetch(`/api/admin/settings/tax-rules/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  await assertOkWithServerMessage(response, "Failed to update the tax rule");
  return response.json();
}

export async function deleteTaxRateRule(id: string): Promise<void> {
  const response = await fetch(`/api/admin/settings/tax-rules/${id}`, { method: "DELETE" });
  await assertOkWithServerMessage(response, "Failed to remove the tax rule");
}

export async function fetchFreeShippingThreshold(): Promise<number | null> {
  const response = await fetch("/api/admin/settings/shipping");
  if (!response.ok) throw new Error(`Failed to load the shipping threshold (${response.status})`);
  const data = await response.json();
  return data.freeShippingThreshold;
}

export async function updateFreeShippingThreshold(value: number): Promise<number> {
  const response = await fetch("/api/admin/settings/shipping", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value }) });
  await assertOkWithServerMessage(response, "Failed to save the free-shipping threshold");
  const data = await response.json();
  return data.freeShippingThreshold;
}

export async function fetchLowStockThreshold(): Promise<number> {
  const response = await fetch("/api/admin/settings/inventory");
  if (!response.ok) throw new Error(`Failed to load the low-stock threshold (${response.status})`);
  const data = await response.json();
  return data.lowStockThreshold;
}

export async function updateLowStockThreshold(lowStockThreshold: number): Promise<{ lowStockThreshold: number }> {
  const response = await fetch("/api/admin/settings/inventory", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lowStockThreshold }) });
  await assertOkWithServerMessage(response, "Failed to save the low-stock threshold");
  return response.json();
}

/** Story 4 (Payment Restriction). Mirrors the Prisma PaymentMethod enum's exact values. */
export type PaymentMethodTag = "Card" | "BankTransfer" | "CashOnDelivery";

export interface PaymentMethodSetting {
  id: string;
  key: string;
  label: string;
  enabled: boolean;
  sortOrder: number;
  method: PaymentMethodTag | null;
  allowedForRestrictedOrders: boolean;
}

export async function fetchPaymentMethods(): Promise<PaymentMethodSetting[]> {
  const response = await fetch("/api/admin/settings/payment-methods");
  if (!response.ok) throw new Error(`Failed to load payment methods (${response.status})`);
  return response.json();
}

export interface PaymentMethodAdminInput {
  key: string;
  label: string;
  enabled: boolean;
  method?: PaymentMethodTag | null;
  allowedForRestrictedOrders?: boolean;
}

export async function createPaymentMethod(input: PaymentMethodAdminInput): Promise<PaymentMethodSetting> {
  const response = await fetch("/api/admin/settings/payment-methods", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  await assertOkWithServerMessage(response, "Failed to add the payment method");
  return response.json();
}

export async function updatePaymentMethod(id: string, input: Partial<Omit<PaymentMethodAdminInput, "key">>): Promise<PaymentMethodSetting> {
  const response = await fetch(`/api/admin/settings/payment-methods/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  await assertOkWithServerMessage(response, "Failed to update the payment method");
  return response.json();
}

export async function deletePaymentMethod(id: string): Promise<void> {
  const response = await fetch(`/api/admin/settings/payment-methods/${id}`, { method: "DELETE" });
  await assertOkWithServerMessage(response, "Failed to remove the payment method");
}

/** Export fulfilment flow. Customer sees every enabled account at checkout; admin manages the full list here. */
export interface BankAccountSetting {
  id: string;
  bankName: string;
  accountName: string;
  accountNumber: string;
  branch: string | null;
  swiftCode: string | null;
  currency: string;
  enabled: boolean;
  sortOrder: number;
}

export async function fetchBankAccounts(): Promise<BankAccountSetting[]> {
  const response = await fetch("/api/admin/settings/bank-accounts");
  if (!response.ok) throw new Error(`Failed to load bank accounts (${response.status})`);
  return response.json();
}

export interface BankAccountAdminInput {
  bankName: string;
  accountName: string;
  accountNumber: string;
  branch?: string | null;
  swiftCode?: string | null;
  currency: string;
  enabled: boolean;
}

export async function createBankAccount(input: BankAccountAdminInput): Promise<BankAccountSetting> {
  const response = await fetch("/api/admin/settings/bank-accounts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  await assertOkWithServerMessage(response, "Failed to add the bank account");
  return response.json();
}

export async function updateBankAccount(id: string, input: Partial<BankAccountAdminInput>): Promise<BankAccountSetting> {
  const response = await fetch(`/api/admin/settings/bank-accounts/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  await assertOkWithServerMessage(response, "Failed to update the bank account");
  return response.json();
}

export async function deleteBankAccount(id: string): Promise<void> {
  const response = await fetch(`/api/admin/settings/bank-accounts/${id}`, { method: "DELETE" });
  await assertOkWithServerMessage(response, "Failed to remove the bank account");
}

export interface FeatureFlag {
  id: string;
  key: string;
  enabled: boolean;
  description: string | null;
}

export async function fetchFeatureFlags(): Promise<FeatureFlag[]> {
  const response = await fetch("/api/admin/settings/feature-flags");
  if (!response.ok) throw new Error(`Failed to load feature flags (${response.status})`);
  return response.json();
}

export async function createFeatureFlag(input: { key: string; enabled: boolean; description: string | null }): Promise<FeatureFlag> {
  const response = await fetch("/api/admin/settings/feature-flags", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  await assertOkWithServerMessage(response, "Failed to add the feature flag");
  return response.json();
}

export async function updateFeatureFlag(id: string, input: { enabled?: boolean; description?: string | null }): Promise<FeatureFlag> {
  const response = await fetch(`/api/admin/settings/feature-flags/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  await assertOkWithServerMessage(response, "Failed to update the feature flag");
  return response.json();
}

export async function deleteFeatureFlag(id: string): Promise<void> {
  const response = await fetch(`/api/admin/settings/feature-flags/${id}`, { method: "DELETE" });
  await assertOkWithServerMessage(response, "Failed to remove the feature flag");
}

export type NotificationChannelValue = "Email" | "SMS" | "WhatsApp";

export interface NotificationTemplate {
  id: string;
  templateKey: string;
  channel: NotificationChannelValue;
  subject: string | null;
  body: string;
  /** Email-only plain-text counterpart to `body` — null for every pre-existing plain-text template. */
  bodyText: string | null;
  isActive: boolean;
}

export async function fetchNotificationTemplates(): Promise<NotificationTemplate[]> {
  const response = await fetch("/api/admin/settings/notification-templates");
  if (!response.ok) throw new Error(`Failed to load notification templates (${response.status})`);
  return response.json();
}

export async function updateNotificationTemplate(id: string, input: { subject?: string | null; body?: string; bodyText?: string | null; isActive?: boolean }): Promise<NotificationTemplate> {
  const response = await fetch(`/api/admin/settings/notification-templates/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  await assertOkWithServerMessage(response, "Failed to save the notification template");
  return response.json();
}

export async function previewNotificationTemplate(body: string, sampleVariables: Record<string, string>): Promise<string> {
  const response = await fetch("/api/admin/settings/notification-templates/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body, sampleVariables }) });
  await assertOkWithServerMessage(response, "Failed to render the preview");
  const data = await response.json();
  return data.rendered;
}

export interface InstagramIntegrationStatus {
  connected: boolean;
  username: string | null;
  tokenExpiresAt: string | null;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
}

export async function fetchInstagramIntegrationStatus(): Promise<InstagramIntegrationStatus> {
  const response = await fetch("/api/admin/settings/integrations/instagram");
  if (!response.ok) throw new Error(`Failed to load Instagram integration status (${response.status})`);
  return response.json();
}

export async function disconnectInstagram(): Promise<void> {
  const response = await fetch("/api/admin/settings/integrations/instagram", { method: "DELETE" });
  await assertOkWithServerMessage(response, "Failed to disconnect Instagram");
}

export async function syncInstagramNow(): Promise<void> {
  const response = await fetch("/api/admin/settings/integrations/instagram/sync", { method: "POST" });
  await assertOkWithServerMessage(response, "Failed to sync Instagram");
}
