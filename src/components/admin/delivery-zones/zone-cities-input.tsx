"use client";

import { useMemo, useState, type KeyboardEvent } from "react";

interface ZoneCitiesInputProps {
  cities: string[];
  onChange: (cities: string[]) => void;
  /** Normalized city name -> names of other zones already claiming it. Lets an admin catch an accidental duplicate before saving, without blocking it outright (a city can legitimately move zones). */
  duplicateZonesByCity: Map<string, string[]>;
}

function normalize(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Replaces a single-line "Colombo, Dehiwala, Mount Lavinia"-style Input
 * for zones whose city count runs into the hundreds — a flat comma string
 * that long has no wrapping, no way to find one city among many, and no
 * warning when the same city is accidentally added to two zones. Chips
 * wrap and scroll instead of growing one unbroken line; the same text box
 * both filters the visible chips (type to find one) and adds a new one
 * (Enter, comma, or a comma-separated paste).
 */
export function ZoneCitiesInput({ cities, onChange, duplicateZonesByCity }: ZoneCitiesInputProps) {
  const [filter, setFilter] = useState("");

  const visibleCities = useMemo(() => {
    const needle = normalize(filter);
    if (!needle) return cities;
    return cities.filter((city) => normalize(city).includes(needle));
  }, [cities, filter]);

  function addCities(rawValues: string[]) {
    const existing = new Set(cities.map(normalize));
    const additions: string[] = [];
    for (const raw of rawValues) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const key = normalize(trimmed);
      if (existing.has(key)) continue;
      existing.add(key);
      additions.push(trimmed);
    }
    if (additions.length > 0) onChange([...cities, ...additions]);
    setFilter("");
  }

  function removeCity(city: string) {
    onChange(cities.filter((c) => c !== city));
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      addCities(filter.split(","));
    } else if (event.key === "Backspace" && filter === "" && cities.length > 0) {
      // Matches the common tag-input convention: Backspace on an empty box
      // deletes the last chip instead of doing nothing.
      removeCity(cities[cities.length - 1]);
    }
  }

  function handlePaste(event: React.ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData("text");
    if (!pasted.includes(",")) return; // a single city: let it land in the box normally
    event.preventDefault();
    addCities(pasted.split(","));
  }

  const pendingDuplicateZones = filter.trim() ? duplicateZonesByCity.get(normalize(filter)) : undefined;

  return (
    <div>
      <div className="flex max-h-64 flex-wrap items-center gap-2 overflow-y-auto rounded-lg border border-input p-2">
        {visibleCities.map((city) => {
          const dupZones = duplicateZonesByCity.get(normalize(city));
          return (
            <span
              key={city}
              className={`flex items-center gap-1 rounded-full border px-2 py-1 text-small ${
                dupZones ? "border-amber-400 bg-amber-50 text-amber-900" : "border-input bg-muted text-charcoal"
              }`}
              title={dupZones ? `Also in: ${dupZones.join(", ")}` : undefined}
            >
              {city}
              <button
                type="button"
                aria-label={`Remove ${city}`}
                className="text-charcoal/60 hover:text-charcoal"
                onClick={() => removeCity(city)}
              >
                ×
              </button>
            </span>
          );
        })}
        <input
          id="zone-cities"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onBlur={() => addCities(filter.split(","))}
          placeholder={cities.length === 0 ? "Type a city and press Enter…" : "Search or add a city…"}
          className="min-w-40 flex-1 bg-transparent py-1 text-body text-charcoal outline-none placeholder:text-muted-foreground"
        />
      </div>
      <div className="mt-1 text-caption text-charcoal/60">
        {cities.length} {cities.length === 1 ? "city" : "cities"}
        {filter && visibleCities.length !== cities.length ? ` — ${visibleCities.length} shown` : ""}
        {" · Enter, comma, or a comma-separated paste adds a city."}
      </div>
      {pendingDuplicateZones && (
        <p className="mt-1 text-caption text-amber-700">
          &ldquo;{filter.trim()}&rdquo; is already in: {pendingDuplicateZones.join(", ")}.
        </p>
      )}
    </div>
  );
}
