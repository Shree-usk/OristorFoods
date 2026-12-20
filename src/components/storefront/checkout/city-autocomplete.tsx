"use client";

import { Autocomplete, AutocompleteContent, AutocompleteInput, AutocompleteItem } from "@/components/ui/autocomplete";
import { useCitySuggestions } from "@/hooks/use-city-suggestions";

interface CityAutocompleteProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}

/**
 * Drop-in replacement for a plain `<Input>` on the checkout Address step's
 * "City" field. Suggestions are a soft assist, never a constraint — typing
 * anything and submitting still works, matching every other free-text
 * address field and preserving the existing delivery-zone coverage-gap
 * report (which mines unmatched free-text city entries). Selecting a
 * suggestion just fills the field; it doesn't "lock in" a choice.
 */
export function CityAutocomplete({ id, value, onChange, onBlur, ...aria }: CityAutocompleteProps) {
  const { data: suggestions } = useCitySuggestions(value);
  const items = suggestions ?? [];

  return (
    <Autocomplete items={items} mode="none" value={value} onValueChange={onChange} openOnInputClick>
      <AutocompleteInput id={id} autoComplete="address-level2" onBlur={onBlur} {...aria} />
      {items.length > 0 && (
        <AutocompleteContent>
          {items.map((city) => (
            <AutocompleteItem key={city} value={city}>
              {city}
            </AutocompleteItem>
          ))}
        </AutocompleteContent>
      )}
    </Autocomplete>
  );
}
