import { prisma } from "@/lib/db";

/**
 * Read-only access to the delivery-zone configuration (STORY-027 thin
 * slice) — `DeliveryZone`/rates/overrides. The admin CRUD that writes
 * those is STORY-055. `ShippingSetting` (the single global free-
 * shipping threshold, deliberately not per-zone) is a separate model
 * and this story's own — its admin write function lives here too,
 * since it's the one place this table is touched, but its gated
 * service wrapper is STORY-054's `system-settings.service.ts`.
 */

export function listActiveZonesWithRates(now: Date) {
  return prisma.deliveryZone.findMany({
    where: { isActive: true },
    include: {
      rate: true,
      overrides: {
        where: { startsAt: { lte: now }, endsAt: { gte: now } },
        orderBy: { startsAt: "desc" },
        take: 1,
      },
    },
  });
}

export interface RankedCityMatch {
  city: string;
  rankTier: number; // 3=exact, 2=prefix, 1=fuzzy
  similarity: number;
}

/**
 * Typo-tolerant city suggestions for the checkout address form, sourced
 * ONLY from active DeliveryZone.cities — never a general place gazetteer —
 * so a suggestion is never shown for somewhere checkout can't actually
 * deliver to. Same pg_trgm tiered-ranking shape as
 * search.repository.ts::findRankedProductMatches (exact → prefix →
 * trigram fuzzy), reused rather than reinvented. Distinct across zones:
 * the same city can legitimately appear in more than one zone's list.
 */
export async function findSuggestedCities(query: string): Promise<RankedCityMatch[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  return prisma.$queryRaw<RankedCityMatch[]>`
    WITH distinct_cities AS (
      SELECT DISTINCT unnest(cities) AS city
      FROM "DeliveryZone"
      WHERE "isActive" = true
    ),
    matches AS (
      SELECT
        city,
        CASE
          WHEN lower(city) = lower(${trimmed}) THEN 3
          WHEN lower(city) LIKE lower(${trimmed}) || '%' THEN 2
          WHEN similarity(city, ${trimmed}) > 0.3 THEN 1
          ELSE 0
        END AS "rankTier",
        similarity(city, ${trimmed}) AS similarity
      FROM distinct_cities
    )
    SELECT city, "rankTier", similarity
    FROM matches
    WHERE "rankTier" > 0
    ORDER BY "rankTier" DESC, similarity DESC, city ASC
    LIMIT 8
  `;
}

export async function getFreeShippingThreshold(): Promise<number | null> {
  const setting = await prisma.shippingSetting.findUnique({ where: { id: "global" } });
  return setting ? setting.freeShippingThreshold.toNumber() : null;
}

export async function updateFreeShippingThreshold(value: number) {
  const setting = await prisma.shippingSetting.upsert({
    where: { id: "global" },
    create: { id: "global", freeShippingThreshold: value },
    update: { freeShippingThreshold: value },
  });
  return setting.freeShippingThreshold.toNumber();
}
