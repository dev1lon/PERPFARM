import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { GET as getPairRankings } from "@/app/api/venues/[slug]/pair-rankings/route";
import { GET } from "@/app/api/venues/[slug]/turnover-cost/route";
import { parseTurnoverUsd } from "./turnover-volume";

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("./db", () => ({ getPool: () => ({ query }) }));

function request(slug: string, volume: string) {
  return GET(new NextRequest(`http://localhost/api/venues/${slug}/turnover-cost?volumeUsd=${encodeURIComponent(volume)}`), {
    params: Promise.resolve({ slug }),
  });
}

describe("turnover cost", () => {
  it.each(["1000000", "1,000,000", "$1,000,000", "1 000 000", "1\u202f000\u202f000"])("reads %s as one million dollars", (input) => {
    expect(parseTurnoverUsd(input)).toBe(1_000_000);
  });

  it("accepts decimal cents and rejects invalid volume without reading the database", async () => {
    expect(parseTurnoverUsd("1 000 000,50")).toBe(1_000_000.50);
    for (const value of ["", "0", "-1", "1e6", "Infinity", "1.001", "1,00,000"]) {
      expect((await request("variational", value)).status).toBe(400);
    }
    expect((await request("venue_alpha", "1000000")).status).toBe(404);
    expect(query).not.toHaveBeenCalled();
  });

  it("prices $1m using $10k fills, ranks full precision, and keeps distinct venue listings", async () => {
    const ts = new Date(Date.now() - 20 * 60_000);
    const older = new Date(ts.valueOf() - 2 * 60 * 60_000);
    const market = { ts, rn: 1, volume_24h_usd: "9000000", open_interest_usd: "1000000", asset_class: null, depth_usd_10k: "10000" };
    query.mockImplementation(async (sql: string) => ({
      rows: sql.includes("fee_schedules") ? [] : [
        { ...market, pair: "BTC", symbol: "BTC-USD", spread_bps: 2, impact_bps_10k: 1.5 },
        { ...market, pair: "BTC", symbol: "BTC-USDC", spread_bps: 2, impact_bps_10k: 0.99999 },
        { ...market, pair: "ETH", symbol: "ETH-USD", spread_bps: 2, impact_bps_10k: 1 },
        { ...market, pair: "THIN", symbol: "THIN-USD", spread_bps: 30, impact_bps_10k: 2, depth_usd_10k: "5000" },
        { ...market, pair: "BTC", symbol: "BTC-USD", ts: older, rn: 3, spread_bps: 2, impact_bps_10k: 2.5 },
        { ...market, pair: "ALT", symbol: "ALT-USD", ts: older, spread_bps: 2, impact_bps_10k: 0 },
      ],
    }));

    const response = await request("variational", "1000000");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("s-maxage=");
    const data = await response.json();
    expect(data).toMatchObject({ volumeUsd: 1_000_000, fillUsd: 10_000, asOf: ts.toISOString(), fresh: true });
    expect(data.pairs.map((pair: { ticker: string }) => pair.ticker)).toEqual(["BTC-USD", "ETH", "BTC-USDC", "ALT"]);
    expect(data.pairs[0]).toMatchObject({ totalUsd: 150, spreadUsd: 50, slippageUsd: 100, feesUsd: 0, observations: 2 });
    expect(data.pairs[1].totalUsd).toBe(100);
    expect(data.pairs[3].olderQuote).toBe(true);

    const small = await (await request("variational", "20000.04")).json();
    expect(small.fillUsd).toBe(5_000.01);
    expect(small.pairs.find((pair: { ticker: string }) => pair.ticker === "ETH").totalUsd).toBeCloseTo(1.5, 4);

    vi.stubEnv("DATABASE_URL", "postgres://mocked-in-test");
    try {
      const rankings = await getPairRankings(
        new NextRequest("http://localhost/api/venues/variational/pair-rankings?accountVolumeUsd=20000"),
        { params: Promise.resolve({ slug: "variational" }) },
      );
      expect(rankings.status).toBe(200);
      const ranked = await rankings.json();
      expect(ranked.totalCycleVolumeUsd).toBe(40_000);
      expect(ranked.pairs.find((pair: { pair: string }) => pair.pair === "BTC")).toMatchObject({
        cycleCostUsd: data.pairs[0].totalUsd / 25, spreadCostUsd: 2, slippageCostUsd: 4,
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("uses the market fee class and the observed schedule for other markets", async () => {
    const ts = new Date(Date.now() - 4 * 60 * 60_000);
    const market = { ts, rn: 1, volume_24h_usd: null, open_interest_usd: null, spread_bps: 0, impact_bps_10k: 0 };
    query.mockImplementation(async (sql: string) => ({
      rows: sql.includes("fee_schedules") ? [{ maker_bps: "2", taker_bps: "3" }] : [
        { ...market, pair: "AAPL", symbol: "AAPL", asset_class: "EQUITY" },
        { ...market, pair: "EUR", symbol: "EUR", asset_class: "FX" },
        { ...market, pair: "BTC", symbol: "BTC", asset_class: null },
      ],
    }));

    const data = await (await request("qfex", "1,000,000")).json();
    expect(data.fresh).toBe(false);
    expect(data.pairs.map((pair: { feesUsd: number }) => pair.feesUsd)).toEqual([750, 250, 150]);
  });

  it("distinguishes a venue with no measurable markets from an unavailable data source", async () => {
    query.mockResolvedValue({ rows: [] });
    const empty = await request("lighterrh", "1000000");
    expect(empty.status).toBe(200);
    expect(await empty.json()).toMatchObject({ pairs: [], asOf: null, fresh: false });

    query.mockRejectedValue(new Error("private database failure"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const failure = await request("txflow", "1000000");
      expect(failure.status).toBe(502);
      expect(await failure.json()).toEqual({ error: "Market data is unavailable right now. Try again in a minute." });
    } finally {
      log.mockRestore();
    }
  });
});
