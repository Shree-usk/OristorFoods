"use client";

import { useId } from "react";
import { ShieldCheck } from "lucide-react";

import { Checkbox } from "@/components/ui/checkbox";
import { PackagingInstructionsList } from "@/components/storefront/product/packaging-instructions-list";
import { cn } from "@/lib/utils";
import type { ProductDetailPackagingOption } from "@/services/product.service";

const DEFAULT_ACKNOWLEDGEMENT_TEXT = "I understand this packaging's lead time and shelf life as described above.";

/**
 * `optionId: ""` means "declared, but Standard packaging (no option)
 * selected" — distinct from `null`, which means nothing declared yet.
 */
export interface PackagingSelectionValue {
  optionId: string;
  declaredAvailability: "Local" | "Export";
}

interface PackagingSelectorProps {
  options: ProductDetailPackagingOption[];
  selectedVariantId: string | null;
  /** Weight-based pricing (Story 3b). The selected variant's own net weight — null for a plain/unvarianted product (PerGram options never apply there). */
  selectedVariantNetWeightGrams: number | null;
  /** Current quantity stepper value — drives the live PerGram calculation, recomputed on every change. */
  quantity: number;
  currency: string;
  value: PackagingSelectionValue | null;
  onChange: (value: PackagingSelectionValue | null) => void;
  acknowledged: boolean;
  onAcknowledgedChange: (checked: boolean) => void;
}

/** Pure client-side preview of the server's own packaging.service.ts::calculatePerGramCharge — the server always recomputes authoritatively at add-to-cart/checkout time; this is display-only. */
function previewPerGramCharge(netWeightGrams: number, quantity: number, option: ProductDetailPackagingOption): number {
  const raw = netWeightGrams * quantity * (option.ratePerGram ?? 0);
  return option.minPackagingCharge != null ? Math.max(raw, option.minPackagingCharge) : raw;
}

/** "Both" accepts either declaration; Local/Export must match it exactly. */
function isAvailabilityCompatible(optionAvailability: ProductDetailPackagingOption["availability"], declared: "Local" | "Export"): boolean {
  return optionAvailability === "Both" || optionAvailability === declared;
}

/**
 * Story 3 (Custom Packaging). Renders nothing when this product (filtered
 * to the currently selected variant, if any) has no eligible packaging
 * options — a plain product's PDP is byte-for-byte unchanged. Two steps:
 * a self-declaration (no address/country infrastructure exists on this
 * storefront — see the brief's confirmed scope decision), then the
 * declaration-filtered packaging chips themselves, including an implicit
 * "Standard packaging" chip for "declared, but no special packaging".
 * Selecting an option with a minimum quantity doesn't disable it — the
 * parent (product-purchase-panel.tsx) auto-bumps the quantity stepper to
 * that minimum on selection, per the brief's "fetch the MOQ automatically,
 * let the customer add more" requirement. The "(min N)" annotation stays
 * as a hint either way.
 */
export function PackagingSelector({
  options,
  selectedVariantId,
  selectedVariantNetWeightGrams,
  quantity,
  currency,
  value,
  onChange,
  acknowledged,
  onAcknowledgedChange,
}: PackagingSelectorProps) {
  const acknowledgementLabelId = useId();
  const eligible = options.filter((option) => option.variantId === null || option.variantId === selectedVariantId);
  if (eligible.length === 0) return null;

  const declared = value?.declaredAvailability ?? null;
  const optionsForDeclaration = declared ? eligible.filter((option) => isAvailabilityCompatible(option.availability, declared)) : [];
  const selectedOption = value?.optionId ? eligible.find((option) => option.id === value.optionId) ?? null : null;

  function declare(declaredAvailability: "Local" | "Export") {
    onAcknowledgedChange(false);
    onChange(declared === declaredAvailability ? null : { optionId: "", declaredAvailability });
  }

  function selectOption(optionId: string) {
    if (!declared) return;
    onAcknowledgedChange(false);
    onChange({ optionId, declaredAvailability: declared });
  }

  return (
    <div className="mt-4">
      <p className="text-small font-medium text-charcoal">Packaging</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          aria-pressed={declared === "Local"}
          onClick={() => declare("Local")}
          className={cn(
            "rounded-md border px-3 py-2 text-small transition-colors",
            declared === "Local" ? "border-chilli bg-chilli/10 text-chilli" : "border-input text-charcoal hover:border-charcoal/40",
          )}
        >
          For home use locally
        </button>
        <button
          type="button"
          aria-pressed={declared === "Export"}
          onClick={() => declare("Export")}
          className={cn(
            "rounded-md border px-3 py-2 text-small transition-colors",
            declared === "Export" ? "border-chilli bg-chilli/10 text-chilli" : "border-input text-charcoal hover:border-charcoal/40",
          )}
        >
          I&apos;m taking this abroad
        </button>
      </div>

      {declared && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            aria-pressed={value?.optionId === ""}
            onClick={() => selectOption("")}
            className={cn(
              "rounded-md border px-3 py-2 text-small transition-colors",
              value?.optionId === "" ? "border-chilli bg-chilli/10 text-chilli" : "border-input text-charcoal hover:border-charcoal/40",
            )}
          >
            Standard packaging
          </button>
          {optionsForDeclaration.map((option) => {
            const hasMinimum = option.minQuantity != null && option.minQuantity > 1;
            const hasWeightMinimum = option.chargeType === "PerGram" && option.minOrderWeightGrams != null;
            const selected = value?.optionId === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={selected}
                onClick={() => selectOption(option.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-small transition-colors",
                  selected ? "border-chilli bg-chilli/10 text-chilli" : "border-input text-charcoal hover:border-charcoal/40",
                )}
              >
                {option.packagingMethodImage && (
                  // eslint-disable-next-line @next/next/no-img-element -- admin types this URL freely (no Media Library picker for it yet); next/image's static-domain allowlist isn't worth it for this small icon
                  <img src={option.packagingMethodImage} alt="" className="size-5 shrink-0 rounded object-cover" />
                )}
                <span>
                  {option.packagingMethodName}
                  {option.chargeType === "PerGram" && (
                    <span className="ml-1.5 text-charcoal/60">
                      ({currency} {Number(option.ratePerGram ?? 0).toFixed(4)}/g)
                    </span>
                  )}
                  {hasMinimum && <span className="ml-1.5">(min {option.minQuantity})</span>}
                  {hasWeightMinimum && <span className="ml-1.5">(min {option.minOrderWeightGrams}g)</span>}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {selectedOption && (
        <div className="mt-3 space-y-1 rounded-md border border-input bg-muted/40 p-3 text-small text-charcoal/80">
          {selectedOption.chargeType === "PerGram" ? (
            selectedVariantNetWeightGrams != null ? (
              (() => {
                const eligibleWeightGrams = selectedVariantNetWeightGrams * quantity;
                const belowMinimumWeight = selectedOption.minOrderWeightGrams != null && eligibleWeightGrams < selectedOption.minOrderWeightGrams;
                return (
                  <>
                    <p>
                      Rate: {currency} {Number(selectedOption.ratePerGram ?? 0).toFixed(4)}/g · Eligible weight: {eligibleWeightGrams.toLocaleString()}g
                    </p>
                    {belowMinimumWeight ? (
                      <p className="font-medium text-destructive">
                        This packaging requires a minimum order weight of {selectedOption.minOrderWeightGrams}g — increase the quantity to continue.
                      </p>
                    ) : (
                      <p className="font-medium text-charcoal">
                        Packaging charge: +{currency} {previewPerGramCharge(selectedVariantNetWeightGrams, quantity, selectedOption).toLocaleString()}
                      </p>
                    )}
                  </>
                );
              })()
            ) : null
          ) : (
            selectedOption.charge > 0 && (
              <p className="font-medium text-charcoal">
                Packaging charge: +{currency} {selectedOption.charge.toLocaleString()}
              </p>
            )
          )}
          {selectedOption.leadTimeDays !== null && <p>Lead time: {selectedOption.leadTimeDays} day(s)</p>}
          {selectedOption.shelfLifeText ? (
            <p>{selectedOption.shelfLifeText}</p>
          ) : (
            selectedOption.shelfLifeDays !== null && <p>Shelf life: {selectedOption.shelfLifeDays} day(s)</p>
          )}
          {selectedOption.customerInstructions && <PackagingInstructionsList text={selectedOption.customerInstructions} />}
          <div
            className={cn(
              "mt-2 flex gap-2.5 rounded-lg border-2 p-3 transition-colors",
              acknowledged ? "border-chilli/30 bg-chilli/5" : "border-chilli bg-chilli/10",
            )}
          >
            <ShieldCheck className="mt-0.5 size-5 shrink-0 text-chilli" aria-hidden="true" />
            <label className="flex flex-1 cursor-pointer items-start gap-2.5">
              <Checkbox
                checked={acknowledged}
                onCheckedChange={onAcknowledgedChange}
                aria-labelledby={acknowledgementLabelId}
                className="mt-0.5 size-5"
              />
              <span id={acknowledgementLabelId} className="text-small font-semibold text-charcoal">
                {selectedOption.acknowledgementText || DEFAULT_ACKNOWLEDGEMENT_TEXT}
              </span>
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
