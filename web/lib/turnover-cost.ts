import { loadStoredFees, loadVenueMarkets, quoteFromSamples, sameVenueExecutionCost } from "@/lib/cost-history";
import { displayedOpenInterestUsd, isDeadMarket, quoteLagMs, QUOTE_CLOSED_AFTER_MS, referenceRunMs, snapshotsAreFresh } from "@/lib/route-model";
import { venueTicker } from "@/lib/tradfi";
import { MAX_TURNOVER_FILL_USD } from "@/lib/turnover-volume";
import { resolveFees } from "@/lib/venue-fees";
import type { ReadyVenueSlug } from "@/lib/venue-status";

type TurnoverCostRow = ReturnType<typeof sameVenueExecutionCost> & {
  symbol: string;
  ticker: string;
  olderQuote: boolean;
  observations: number;
};

export type TurnoverCost = {
  volumeUsd: number;
  fillUsd: number;
  asOf: string | null;
  fresh: boolean;
  pairs: TurnoverCostRow[];
};

export async function loadTurnoverCost(slug: ReadyVenueSlug, volumeUsd: number): Promise<TurnoverCost> {
  const fillUsd = Math.min(volumeUsd / 4, MAX_TURNOVER_FILL_USD);
  const [markets, storedFees] = await Promise.all([loadVenueMarkets(slug, fillUsd, "symbol"), loadStoredFees(slug)]);
  const latestRun = referenceRunMs(Array.from(markets.values(), (market) => market.bookTs));
  let asOf: string | null = null;
  const pairs: TurnoverCostRow[] = [];
  const tickerCounts = new Map<string, number>();

  for (const market of markets.values()) {
    const { volume24hUsd, openInterestUsd } = market;
    if (volume24hUsd !== null && openInterestUsd !== null &&
        isDeadMarket(volume24hUsd, displayedOpenInterestUsd(openInterestUsd, slug))) continue;

    const fees = resolveFees(slug, market.assetClass, storedFees);
    const quote = quoteFromSamples(null, market.samples);
    const quoteAsOf = market.samples[0]?.ts;
    if (!fees || !quote || !quoteAsOf) continue;
    if (asOf === null || quoteAsOf > asOf) asOf = quoteAsOf;

    const ticker = venueTicker(market.symbol) || market.symbol;
    tickerCounts.set(ticker, (tickerCounts.get(ticker) ?? 0) + 1);

    pairs.push({
      symbol: market.symbol,
      ticker,
      olderQuote: quoteLagMs(quoteAsOf, latestRun) > QUOTE_CLOSED_AFTER_MS,
      observations: quote.observations,
      ...sameVenueExecutionCost(volumeUsd, quote.median, fees),
    });
  }

  for (const pair of pairs) {
    if ((tickerCounts.get(pair.ticker) ?? 0) > 1) pair.ticker = pair.symbol;
  }
  pairs.sort((a, b) => b.totalUsd - a.totalUsd || a.symbol.localeCompare(b.symbol, "en"));
  return { volumeUsd, fillUsd, asOf, fresh: snapshotsAreFresh(asOf), pairs };
}
