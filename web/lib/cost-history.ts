/**
 * The cost model, shared by every protocol's calculator.
 *
 * One principle, one formula, one data path, whichever protocol asked:
 *
 *   legBps = spread/2 + quote impact at the fill size   (what ONE market
 *            order pays against mid; the resting limit legs cross nothing)
 *   cycle  = 2 x fill x (legBps + feeBps) / 10 000      (4 fills: 2 passive,
 *            2 crossing)
 *
 * The headline number is the 24h MEDIAN of that, with p25-p75 as the range,
 * so a single lucky or unlucky book snapshot cannot set the price. Protocols
 * differ only in their data (fees, depth, OI scale) -- never in how the number
 * is derived. TxFlow used to be priced from a single live snapshot while
 * Variational used percentiles, which is why one page could promise a "24h
 * median" the other had no way to produce.
 */
import { secondsUntilNextCollection } from "@/lib/cache";
import { getPool } from "@/lib/db";
import type { VenueFees } from "@/lib/venue-fees";
import {
  quoteCurveImpactBps,
  quoteCurveMarkPrice,
  quoteCurveMarketSide,
  quoteCurveMaxNotionalUsd,
  type QuoteCurveImpactMode,
} from "@/lib/quote-curve";

/**
 * The rows behind a pricing run, kept in this server instance's memory until
 * the next collection is due.
 *
 * The queries below do not depend on the fill size -- they pull a venue's
 * stored snapshots, and the size is applied afterwards, in arithmetic. So two
 * visitors pricing $20,000 and $21,000 were pulling the same tens of megabytes
 * of quote curves out of Postgres a second apart to compute two slightly
 * different numbers from identical rows.
 *
 * Held only until the next hourly collection, because that is the only thing
 * that can change the answer, and only for a few venues at a time. A cold
 * instance simply reads from the database as before: this is a saving, never a
 * source of truth.
 */
const MAX_CACHED_VENUES = 4;
const rowCache = new Map<string, { expiresAt: number; rows: unknown[] }>();

function cachedRows<T>(key: string): T[] | null {
  const entry = rowCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    rowCache.delete(key);
    return null;
  }
  return entry.rows as T[];
}

/** The cached rows for `key`, or the query's, remembered until the next hour. */
export async function rowsFor<T>(key: string, query: () => Promise<{ rows: T[] }>): Promise<T[]> {
  return cachedRows<T>(key) ?? cacheRows(key, (await query()).rows);
}

function cacheRows<T>(key: string, rows: T[]): T[] {
  // A Map iterates in insertion order, so this evicts the venue that has gone
  // longest without being asked for.
  while (rowCache.size >= MAX_CACHED_VENUES) {
    const oldest = rowCache.keys().next();
    if (oldest.done) break;
    rowCache.delete(oldest.value);
  }
  rowCache.set(key, { expiresAt: Date.now() + secondsUntilNextCollection() * 1_000, rows });
  return rows;
}

/**
 * How much of the 24h window to actually pull.
 *
 * Every hourly snapshot of all ~540 Variational markets carries a quote curve,
 * so the raw pull is tens of megabytes and can outlast the request. Sampling
 * every other snapshot keeps the full window (and a representative spread of
 * quotes) at half the payload.
 */
const HISTORY_MAX_SNAPSHOTS = 24;
const HISTORY_SAMPLE_STRIDE = 2;
const HISTORY_WINDOW_HOURS = 24;

export type CostSample = {
  legBps: number;
  spreadBps: number;
  impactBps: number;
  /** The venue's mark at this tick. Two venues' marks at the same tick give the
   *  gap a cross-protocol hedge has to live with. Null on older rows that
   *  predate stored quote curves. */
  markPrice: number | null;
  /** WHEN this observation was taken, as stored (ISO-8601 UTC).
   *
   *  A cross route is the joint cost of two books AT ONE MOMENT, and the two
   *  series used to be walked by position -- historyA[i] against historyB[i].
   *  One venue missing a collection slid every later pair of readings onto a
   *  different hour, silently, and the median was then taken over hours that
   *  never coexisted. Null only on a sample that was synthesised rather than
   *  read from a row. */
  ts: string | null;
  /** Which leg rested its limit orders IN THIS observation, when the stored
   *  curve says. Same rule as the cross route's maker/taker assignment: the
   *  orders a reader sees have to come from the observation the price came
   *  from, and a same-venue hedge re-picks the cheaper direction every hour.
   *  Null where the venue publishes no curve to read a side from. */
  firstLimitSide: "long" | "short" | null;
};

/** Same-venue hedge: half the combined turnover rests, half crosses. */
export function sameVenueExecutionCost(
  turnoverUsd: number,
  sample: Pick<CostSample, "spreadBps" | "impactBps">,
  fees: VenueFees,
) {
  const usdPerBps = turnoverUsd / 20_000;
  const spreadUsd = usdPerBps * sample.spreadBps / 2;
  const slippageUsd = usdPerBps * sample.impactBps;
  const feesUsd = usdPerBps * (fees.makerBps + fees.takerBps);
  return { spreadUsd, slippageUsd, feesUsd, totalUsd: spreadUsd + slippageUsd + feesUsd };
}

export type ImpactSnapshot = {
  /** `book_snapshots.ts`, as the driver hands it over: node-postgres decodes a
   *  `timestamptz` into a Date, and a literal from a test is a string. Carried
   *  so an observation can be matched to the same hour on the other venue
   *  instead of by row position. */
  ts?: string | Date | null;
  spread_bps?: string | number | null;
  impact_bps_10k?: string | number | null;
  impact_bps_50k?: string | number | null;
  impact_bps_100k?: string | number | null;
  depth_usd_10k?: string | number | null;
  depth_usd_50k?: string | number | null;
  depth_usd_100k?: string | number | null;
  quote_curve_json?: unknown;
};

function asNumber(value: unknown): number | null {
  const numeric = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(numeric) ? numeric : null;
}

/**
 * A stored timestamp as an ISO string, whatever the driver handed over.
 *
 * node-postgres decodes `timestamptz` into a Date, so a `typeof === "string"`
 * test dropped EVERY observation's time on the floor -- and with no times to
 * match on, the cross table found no joint observations at all and fell back
 * to pricing from the latest snapshot alone. Caught on production: every
 * route's 24h band collapsed onto its headline.
 */
export function asIsoTs(value: unknown): string | null {
  if (value instanceof Date) return Number.isFinite(value.valueOf()) ? value.toISOString() : null;
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * Piecewise-linear impact at an arbitrary notional from the published buckets.
 * Impact is 0 at size 0 and missing buckets are skipped.
 *
 * A size PAST THE LAST ANCHOR returns null rather than the last anchor's
 * reading. Clamping is what let a book measured only to $10k answer a $100k
 * question at its $10k impact -- a route priced as executable on evidence that
 * it would fill at a tenth of the size. There is no measurement out there, so
 * there is no number to give; the caller drops the observation instead.
 */
export function impactAtNotional(notional: number, anchors: Array<[number, number | null]>): number | null {
  const points: Array<[number, number]> = [[0, 0]];
  for (const [x, y] of anchors) if (y !== null) points.push([x, y]);
  if (points.length < 2) return null;
  points.sort((a, b) => a[0] - b[0]);
  if (notional <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    if (notional <= points[i][0]) {
      const [x0, y0] = points[i - 1];
      const [x1, y1] = points[i];
      return y0 + ((y1 - y0) * (notional - x0)) / (x1 - x0);
    }
  }
  return null;
}

/**
 * One stored book snapshot, priced at the requested fill size.
 *
 * `impactMode` is the venue's SIDE of the book and belongs to the route, not to
 * this function's taste:
 *
 *   cheapest  a same-venue hedge, where the first passive order is placed on
 *             the dearer side and leaves the cheaper direction to be crossed;
 *   average   a cross-venue route, where one venue takes on the way IN and
 *             takes back on the way OUT -- opposite directions, so neither
 *             side can be chosen and the mean of the two is what is paid.
 *
 * It used to be hard-coded to `cheapest` for every caller, so a cross route's
 * 24h history was built on one side of the book while its live reading used
 * both. On an asymmetric book (10 bps one way, 100 the other) that understated
 * the leg by an order of magnitude.
 *
 * A venue that publishes a quote curve is priced from the curve ALONE: when
 * the curve stops short of the size asked for, the observation is dropped
 * rather than answered from the coarse anchors, which only measure smaller
 * sizes and would understate the fill.
 */
export function sampleFromSnapshot(
  snapshot: ImpactSnapshot,
  fillNotionalUsd: number,
  impactMode: QuoteCurveImpactMode = "cheapest",
  legacyImpactIncludesSpread = false,
): CostSample | null {
  const spreadBps = asNumber(snapshot.spread_bps);
  if (spreadBps === null) return null;
  const curveMaxUsd = quoteCurveMaxNotionalUsd(snapshot.quote_curve_json);
  const impactBps = curveMaxUsd === null
    ? impactAtNotional(fillNotionalUsd, legacyImpactAnchors(snapshot, legacyImpactIncludesSpread ? spreadBps / 2 : 0))
    : quoteCurveImpactBps(snapshot.quote_curve_json, fillNotionalUsd, impactMode);
  if (impactBps === null) return null;
  return {
    legBps: spreadBps / 2 + impactBps,
    spreadBps,
    impactBps,
    markPrice: quoteCurveMarkPrice(snapshot.quote_curve_json),
    ts: asIsoTs(snapshot.ts),
    firstLimitSide: quoteCurveMarketSide(snapshot.quote_curve_json, fillNotionalUsd)?.firstLimitSide ?? null,
  };
}

function legacyImpactAnchors(snapshot: ImpactSnapshot, spreadToRemove = 0): Array<[number, number | null]> {
  const buckets = [
    [10_000, snapshot.impact_bps_10k, snapshot.depth_usd_10k],
    [50_000, snapshot.impact_bps_50k, snapshot.depth_usd_50k],
    [100_000, snapshot.impact_bps_100k, snapshot.depth_usd_100k],
  ] as const;
  return buckets.map(([usd, impact, depth]) => {
    const bps = asNumber(impact);
    const reachableUsd = asNumber(depth);
    // A partial walk carries the VWAP of a smaller fill. Older rows without
    // depth metadata still use their recorded impact bucket.
    return [usd, bps === null || (reachableUsd !== null && reachableUsd < usd)
      ? null : Math.max(0, bps - spreadToRemove)];
  });
}

/**
 * The largest fill either measurement can speak for, or null when neither can.
 *
 * With a curve it is the curve's last point; without one it is the largest
 * anchor that carries a reading. It is what the UI needs to say "these books
 * are measured to $25,000" instead of quietly pricing $100,000.
 */
export function measuredDepthUsd(snapshot: ImpactSnapshot): number | null {
  const curveMaxUsd = quoteCurveMaxNotionalUsd(snapshot.quote_curve_json);
  if (curveMaxUsd !== null) return curveMaxUsd;
  const measured = legacyImpactAnchors(snapshot).filter(([, bps]) => bps !== null).map(([usd]) => usd);
  return measured.length > 0 ? Math.max(...measured) : null;
}

/** Linear-interpolated percentile over `legBps`, carrying its components. */
export function percentileSample(samples: CostSample[], percentile: number): CostSample | null {
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((left, right) => left.legBps - right.legBps);
  const position = (sorted.length - 1) * percentile;
  const lowerIndex = Math.floor(position);
  const upperIndex = Math.ceil(position);
  const lower = sorted[lowerIndex]!;
  const upper = sorted[upperIndex]!;
  const fraction = position - lowerIndex;
  return {
    legBps: lower.legBps + (upper.legBps - lower.legBps) * fraction,
    spreadBps: lower.spreadBps + (upper.spreadBps - lower.spreadBps) * fraction,
    impactBps: lower.impactBps + (upper.impactBps - lower.impactBps) * fraction,
    // The mark, the timestamp and the side belong to a real observation, so
    // they are taken from one rather than blended into a moment that never
    // happened -- and it is the same observation the parts above came from.
    ts: lower.ts,
    firstLimitSide: lower.firstLimitSide,
    markPrice: lower.markPrice,
  };
}

type BookHistoryRow = ImpactSnapshot & { pair: string };

/**
 * 24h of stored book snapshots for one protocol, already priced at the fill
 * size and keyed by canonical pair.
 *
 * The worker snapshots every live protocol hourly, so this works for any of
 * them -- the caller passes a slug, not a hard-coded venue.
 */
export async function loadCostHistory(
  venueSlug: string,
  fillNotionalUsd: number,
  impactMode: QuoteCurveImpactMode = "cheapest",
): Promise<Map<string, CostSample[]>> {
  const rows = await rowsFor<BookHistoryRow>(`history:${venueSlug}`, () =>
    getPool().query<BookHistoryRow>(
      `WITH v AS (SELECT id FROM venues WHERE slug = $3),
     ranked AS (
       SELECT m.symbol_canonical AS pair,
              b.ts, b.spread_bps, b.impact_bps_10k, b.impact_bps_50k, b.impact_bps_100k,
              to_jsonb(b) -> 'quote_curve_json' AS quote_curve_json,
              row_number() OVER (PARTITION BY b.market_id ORDER BY b.ts DESC) AS rn
       FROM book_snapshots b
       JOIN markets m ON m.id = b.market_id
       WHERE m.venue_id = (SELECT id FROM v)
         AND b.ts >= now() - make_interval(hours => $4)
     )
     SELECT pair, ts, spread_bps, impact_bps_10k, impact_bps_50k, impact_bps_100k, quote_curve_json
     FROM ranked
     WHERE rn <= $1 AND (rn - 1) % $2 = 0
     -- Explicit, because the caller reads these as a SERIES. Without it the
     -- order is whatever the plan produced, and a hash aggregate or a parallel
     -- scan may hand back the same rows shuffled between two runs.
     ORDER BY pair, ts DESC`,
      [HISTORY_MAX_SNAPSHOTS, HISTORY_SAMPLE_STRIDE, venueSlug, HISTORY_WINDOW_HOURS],
    ),
  );

  const byPair = new Map<string, CostSample[]>();
  for (const row of rows) {
    const sample = sampleFromSnapshot(row, fillNotionalUsd, impactMode);
    if (sample === null) continue;
    const existing = byPair.get(row.pair);
    if (existing) existing.push(sample);
    else byPair.set(row.pair, [sample]);
  }
  return byPair;
}

export type VenueMarket = {
  pair: string;
  /** The venue's own ticker (`xyz:GOLD`), before canonical renaming. */
  symbol: string;
  /** When the newest snapshot behind this market was taken. */
  bookTs: string;
  volume24hUsd: number | null;
  /** As stored by the adapter, before any per-protocol display convention. */
  openInterestUsd: number | null;
  /** The venue's own instrument class, where it publishes one. It sets the
   *  fee on venues that price by class (QFEX), and is null everywhere else. */
  assetClass: string | null;
  /** Which leg rests its limit orders: the side that is cheaper to cross. */
  firstLimitSide: "long" | "short";
  /** The largest fill this market's newest book is measured to, so a size past
   *  it can be named as unmeasured instead of priced from a smaller reading. */
  depthUsd: number | null;
  /** The 24h window, newest first, already priced at the fill size. */
  samples: CostSample[];
};

type VenueMarketRow = ImpactSnapshot & {
  pair: string;
  symbol: string;
  ts: string | Date;
  rn: number;
  volume_24h_usd: string | number | null;
  open_interest_usd: string | number | null;
  asset_class: string | null;
};

/**
 * Everything a calculator needs for one protocol, from stored snapshots only.
 *
 * There is no live venue call anywhere in the pricing path. A per-visitor scan
 * of a venue's API meant ~80 requests per run (TxFlow rate-limited us with 429s
 * for it), a number that changed between two runs a second apart, and the same
 * market reading differently on the protocol page than in the cross table. The
 * worker already records all of it hourly; the site reads what it recorded.
 */
export async function loadVenueMarkets(
  venueSlug: string,
  fillNotionalUsd: number,
  keyBy: "pair" | "symbol" = "pair",
): Promise<Map<string, VenueMarket>> {
  const rows = await rowsFor<VenueMarketRow>(`markets:${venueSlug}`, () =>
    getPool().query<VenueMarketRow>(
      `WITH v AS (SELECT id FROM venues WHERE slug = $3),
     ranked AS (
       SELECT m.id AS market_id, m.symbol_canonical AS pair, m.symbol, m.asset_class, b.ts,
              b.spread_bps, b.impact_bps_10k, b.impact_bps_50k, b.impact_bps_100k,
              b.depth_usd_10k, b.depth_usd_50k, b.depth_usd_100k,
              to_jsonb(b) -> 'quote_curve_json' AS quote_curve_json,
              row_number() OVER (PARTITION BY b.market_id ORDER BY b.ts DESC) AS rn
       FROM book_snapshots b
       JOIN markets m ON m.id = b.market_id
       WHERE m.venue_id = (SELECT id FROM v) AND m.is_active = true
         AND b.ts >= now() - make_interval(hours => $4)
     ),
     vol AS (
       SELECT DISTINCT ON (s.market_id) s.market_id,
              s.volume_24h_usd, s.open_interest_usd
       FROM volume_snapshots s
       JOIN markets m ON m.id = s.market_id
       WHERE m.venue_id = (SELECT id FROM v) AND m.is_active = true
       ORDER BY s.market_id, s.ts DESC
     )
     SELECT ranked.pair, ranked.symbol, ranked.asset_class, ranked.ts, ranked.rn,
            ranked.spread_bps, ranked.impact_bps_10k, ranked.impact_bps_50k,
            ranked.depth_usd_10k, ranked.depth_usd_50k, ranked.depth_usd_100k,
            ranked.impact_bps_100k, ranked.quote_curve_json,
            vol.volume_24h_usd, vol.open_interest_usd
     FROM ranked LEFT JOIN vol ON vol.market_id = ranked.market_id
     WHERE ranked.rn <= $1 AND (ranked.rn - 1) % $2 = 0
     ORDER BY ranked.rn, ranked.ts DESC, ranked.symbol`,
      [HISTORY_MAX_SNAPSHOTS, HISTORY_SAMPLE_STRIDE, venueSlug, HISTORY_WINDOW_HOURS],
    ),
  );

  const markets = new Map<string, VenueMarket>();
  // These two feeds store their legacy walk relative to mid, including spread.
  const legacyImpactIncludesSpread = venueSlug === "nado" || venueSlug === "hibachi";
  for (const row of rows) {
    const bookTs = asIsoTs(row.ts);
    if (bookTs === null) continue;
    const key = row[keyBy];
    const existing = markets.get(key);
    // When a hedge uses canonical pairs, keep the listing with the latest book.
    if (existing && existing.symbol !== row.symbol) continue;
    const sample = sampleFromSnapshot(row, fillNotionalUsd, "cheapest", legacyImpactIncludesSpread);
    if (existing) {
      if (sample !== null) existing.samples.push(sample);
      continue;
    }
    // rn = 1 sorts first, so the first row seen for a pair is its newest.
    //
    // Keep the newest book's timestamp and depth even if only older books
    // support this fill size.
    // The stored quote curve carries bid AND ask per size, so the cheaper
    // side to cross is derivable from it -- no live book required.
    markets.set(key, {
      pair: row.pair,
      symbol: row.symbol,
      bookTs,
      volume24hUsd: asNumber(row.volume_24h_usd),
      openInterestUsd: asNumber(row.open_interest_usd),
      assetClass: row.asset_class,
      firstLimitSide: quoteCurveMarketSide(row.quote_curve_json, fillNotionalUsd)?.firstLimitSide ?? "long",
      depthUsd: measuredDepthUsd(row),
      samples: sample === null ? [] : [sample],
    });
  }
  return markets;
}

export type CostQuote = {
  /** p50 of the 24h window -- the headline. */
  median: CostSample;
  low: CostSample;
  high: CostSample;
  latest: CostSample;
  /** How many observations backed it; 1 means only the live book. */
  observations: number;
};

/**
 * Combine the live reading with stored history into the quote every calculator
 * publishes. With no history the live sample answers all four, and the caller
 * reports the basis honestly rather than dressing one snapshot as a median.
 */
export function quoteFromSamples(live: CostSample | null, history: CostSample[]): CostQuote | null {
  const samples = live === null ? history : [live, ...history];
  if (samples.length === 0) return null;
  const median = percentileSample(samples, 0.5)!;
  return {
    median,
    low: percentileSample(samples, 0.25)!,
    high: percentileSample(samples, 0.75)!,
    latest: live ?? median,
    observations: samples.length,
  };
}

/**
 * The venue-wide schedule the fee watcher stored, or null when it has written
 * none. Same row, same precedence rule and same date test the cross table
 * uses, so one venue cannot be priced two ways depending on which page asked.
 */
export async function loadStoredFees(venueSlug: string): Promise<{ makerBps: number | null; takerBps: number | null } | null> {
  const rows = await rowsFor<{ maker_bps: string | number | null; taker_bps: string | number | null }>(
    `fees:${venueSlug}`,
    () =>
      getPool().query(
        `SELECT DISTINCT ON (f.venue_id) f.maker_bps, f.taker_bps
           FROM fee_schedules f
           JOIN venues v ON v.id = f.venue_id
          WHERE v.slug = $1 AND f.effective_from <= CURRENT_DATE
          ORDER BY f.venue_id, f.effective_from DESC, f.created_at DESC`,
        [venueSlug],
      ),
  );
  const row = rows[0];
  if (!row) return null;
  return { makerBps: asNumber(row.maker_bps), takerBps: asNumber(row.taker_bps) };
}
