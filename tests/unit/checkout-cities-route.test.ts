// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { GET as getCities } from "@/app/api/checkout/cities/route";

const ZONE_PREFIX = "CITYROUTE-";

afterEach(async () => {
  await prisma.deliveryZone.deleteMany({ where: { name: { startsWith: ZONE_PREFIX } } });
});

function citiesRequest(q: string) {
  return new Request(`http://localhost/api/checkout/cities?q=${encodeURIComponent(q)}`);
}

describe("GET /api/checkout/cities", () => {
  it("returns ranked, deliverable-city suggestions for a valid query", async () => {
    await prisma.deliveryZone.create({ data: { name: `${ZONE_PREFIX}Western`, cities: ["Colombo"] } });

    const response = await getCities(citiesRequest("Colom"));
    const body = (await response.json()) as { cities: string[] };
    expect(response.status).toBe(200);
    expect(body.cities).toContain("Colombo");
  });

  it("400s for a query under the 2-character minimum", async () => {
    const response = await getCities(citiesRequest("a"));
    expect(response.status).toBe(400);
  });

  it("400s for a missing query", async () => {
    const response = await getCities(new Request("http://localhost/api/checkout/cities"));
    expect(response.status).toBe(400);
  });

  it("returns an empty list rather than an error when nothing matches", async () => {
    const response = await getCities(citiesRequest("Zzzznomatch"));
    const body = (await response.json()) as { cities: string[] };
    expect(response.status).toBe(200);
    expect(body.cities).toEqual([]);
  });
});
