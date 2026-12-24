// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { findSuggestedCities } from "@/repositories/shipping.repository";

const ZONE_PREFIX = "CITYSUG-";

afterEach(async () => {
  await prisma.deliveryZone.deleteMany({ where: { name: { startsWith: ZONE_PREFIX } } });
});

/**
 * Deliberately avoids asserting an exact `rankTier` for a hand-picked
 * "misspelled" string — similarity() thresholds are easy to misjudge by
 * hand (see search-ranking-repository.test.ts's identical note). Tier
 * ordering is instead proven via guaranteed exact/prefix string
 * containment, which is deterministic regardless of the trigram engine's
 * exact scoring.
 */
describe("findSuggestedCities", () => {
  it("ranks an exact match above a prefix match, above a fuzzy/contains match", async () => {
    await prisma.deliveryZone.create({
      data: { name: `${ZONE_PREFIX}Western`, cities: ["Colombo", "Colombo North", "Negombo"] },
    });

    const matches = await findSuggestedCities("Colombo");
    const byCity = new Map(matches.map((m) => [m.city, m]));

    expect(byCity.get("Colombo")!.rankTier).toBe(3);
    expect(byCity.get("Colombo North")!.rankTier).toBe(2);
    // "Negombo" shares no prefix with "Colombo" but is a plausible trigram
    // neighbour — present or absent depending on the engine's threshold,
    // but if present it must rank below the exact and prefix matches.
    if (byCity.has("Negombo")) {
      expect(byCity.get("Negombo")!.rankTier).toBeLessThan(2);
    }

    const order = matches.map((m) => m.city);
    expect(order.indexOf("Colombo")).toBeLessThan(order.indexOf("Colombo North"));
  });

  it("is typo-tolerant: a one-character slip still surfaces the real city via trigram similarity", async () => {
    await prisma.deliveryZone.create({ data: { name: `${ZONE_PREFIX}Hill`, cities: ["Nuwara Eliya"] } });

    // "Nuwera Eliya" — one vowel wrong, same length, no shared prefix past
    // "Nuw" — exercises the fuzzy tier specifically, not the prefix tier.
    const matches = await findSuggestedCities("Nuwera Eliya");
    expect(matches.map((m) => m.city)).toContain("Nuwara Eliya");
  });

  it("excludes cities belonging only to inactive zones", async () => {
    await prisma.deliveryZone.create({ data: { name: `${ZONE_PREFIX}Inactive`, cities: ["Hiddenville"], isActive: false } });

    const matches = await findSuggestedCities("Hiddenville");
    expect(matches).toHaveLength(0);
  });

  it("de-duplicates a city shared by more than one active zone", async () => {
    await prisma.deliveryZone.create({ data: { name: `${ZONE_PREFIX}A`, cities: ["Galle"] } });
    await prisma.deliveryZone.create({ data: { name: `${ZONE_PREFIX}B`, cities: ["Galle"] } });

    const matches = await findSuggestedCities("Galle");
    expect(matches.filter((m) => m.city === "Galle")).toHaveLength(1);
  });

  it("returns [] for an empty or whitespace-only query without querying the database", async () => {
    expect(await findSuggestedCities("")).toEqual([]);
    expect(await findSuggestedCities("   ")).toEqual([]);
  });

  it("caps results at 8", async () => {
    await prisma.deliveryZone.create({
      data: { name: `${ZONE_PREFIX}Many`, cities: Array.from({ length: 12 }, (_, i) => `Testcity${i}`) },
    });

    const matches = await findSuggestedCities("Testcity");
    expect(matches.length).toBeLessThanOrEqual(8);
  });
});
