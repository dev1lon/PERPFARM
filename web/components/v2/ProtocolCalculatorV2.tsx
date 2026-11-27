"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { formatUsd, formatUtcDateTime, pluralEn, pluralRu } from "@/lib/format";
import { tr, useLocale, type Locale } from "@/components/LocaleProvider";
import { ProtocolMark } from "@/components/v2/ProtocolMark";
import { RouteMap } from "@/components/v2/RouteMap";
import { InfoTip } from "@/components/v2/InfoTip";
import { protocolName, type ReadyVenueSlug } from "@/lib/venue-status";
import { bandHasPairs, quantizeAccountVolumeUsd, resolveBandFilter } from "@/lib/route-model";
import { CrossPairRankings } from "@/components/CrossPairRankings";
import type { VenueSummary } from "@/lib/types";
import { displayPair, isSwap, isTradfiMarket, type InstrumentClass } from "@/lib/tradfi";

/** "all", one market class, or "swap" -- the instrument type, which cuts
 *  across classes (a gold swap is still a commodity). */
export type ClassFilter = InstrumentClass;

/** The order classes are offered in: the two biggest sets a perp DEX lists,
 *  then the rest of the TradFi shelf. */
const CLASS_ORDER: InstrumentClass[] = ["crypto", "equity", "index", "commodity", "fx", "prelisting"];

export const ASSET_CLASS_LABEL: Record<InstrumentClass, { en: string; ru: string }> = {
  equity: { en: "Stock", ru: "Акция" },
  index: { en: "Index", ru: "Индекс" },
  commodity: { en: "Commodity", ru: "Сырьё" },
  fx: { en: "FX", ru: "Валюта" },
  prelisting: { en: "Pre-IPO", ru: "Pre-IPO" },
  crypto: { en: "Crypto", ru: "Крипта" },
};

const ASSET_CLASS_TITLE: Record<InstrumentClass, string> = {
  equity: "Single stock — a TradFi market, cheaper to execute and worth more points",
  index: "Index or sector ETF — a TradFi market, cheaper to execute and worth more points",
  commodity: "Commodity or metal — a TradFi market, cheaper to execute and worth more points",
  fx: "Currency pair — a TradFi market, cheaper to execute and worth more points",
  prelisting: "Pre-IPO company — a TradFi market, cheaper to execute and worth more points",
  crypto: "Crypto market — not part of the TradFi competition set",
};

/**
 * What the instrument is, in one word.
 *
 * The row used to carry a single "TradFi" tag, which answered a narrower
 * question than the reader was asking: gold, a currency pair, an index and a
 * single stock all got the same word, and the entire crypto side of the table
 * got no word at all, so absence had to be read as a class. Naming every row
 * lets the column be scanned for a KIND of market, which is how a farmer picks
 * what to trade when execution cost is close.
 *
 * One neutral treatment for every class: six hues would each have to mean
 * something, and none of them would.
 */
export function AssetClassBadge({ assetClass, locale }: { assetClass?: InstrumentClass; locale: Locale }) {
  // An older cached answer carries no class. Printing nothing is right: this
  // badge states what an instrument IS, and guessing is the one thing the page
  // never does with a figure it was not given.
  if (!assetClass) return null;
  const label = ASSET_CLASS_LABEL[assetClass];
  return (
    <span
      title={ASSET_CLASS_TITLE[assetClass]}
      className="inline-flex items-center whitespace-nowrap rounded-none border border-border px-2.5 py-1 text-[13px] font-semibold text-text-muted"
    >
      {tr(locale, label.en, label.ru)}
    </span>
  );
}

/**
 * Marks a swap, next to its class badge and in the same treatment.
 *
 * A swap is a different instrument from the perp on the same underlying: it
 * accrues daily financing at the 17:00 ET close instead of funding, and trades
 * restricted hours (docs.variational.io/omni/trading/swaps). Both change what
 * the numbers beside it mean, so the row has to say which one it is.
 */
/**
 * What a swap's trading hours mean for a hedge, in the words a farmer needs.
 *
 * Read from docs.variational.io/omni/trading/swaps (2026-09-11): swaps are not
 * 24/7, and while one is closed "market/limit/trigger orders, TP/SLs, and
 * liquidations will not process until the market is reopened". A perp hedge leg
 * does not stop with it -- which is the part that costs money.
 */
function swapHoursTip(locale: Locale): string {
  return tr(
    locale,
    "Swaps trade Mon–Fri only, with a daily 17:00–18:00 ET break. While closed, orders don't fill (not even TP/SL), but the perp leg keeps trading.",
    "Свопы торгуются только пн–пт, с перерывом 17:00–18:00 ET. Пока закрыт, заявки не исполняются (даже TP/SL), а нога-перп торгуется дальше.",
  );
}

export function SwapBadge({ locale, withTip = false }: { locale: Locale; withTip?: boolean }) {
  const badge = (
    <span
      title={swapHoursTip(locale)}
      className="inline-flex items-center whitespace-nowrap rounded-none border border-accent/40 px-2.5 py-1 text-[13px] font-semibold text-accent"
    >
      Swap
    </span>
  );
  // A table row is itself a button and a tip is a button too, and one cannot
  // sit inside the other -- so rows keep the hover title, and the tip is
  // offered wherever the badge stands on its own.
  if (!withTip) return badge;
  return (
    <span className="inline-flex items-center gap-1.5">
      {badge}
      <InfoTip text={swapHoursTip(locale)} />
    </span>
  );
}

/**
 * A route leg whose venue is not quoting the market right now.
 *
 * The hourly run found no quote on it, so the market is shut for the moment --
 * a Variational swap's daily 17:00-18:00 ET break, an equity perp over a
 * holiday. Hiding such a market for the hour is what emptied "Only swaps"; it
 * is listed instead, priced from its last quoted hour, and never recommended
 * while an open market exists.
 */
function ClosedBadge({ pair, compact = false }: { pair: PairRanking; compact?: boolean }) {
  const locale = useLocale();
  const venues = pair.closedVenues ?? [];
  if (venues.length === 0) return null;
  const names = venues.map((slug) => protocolName(slug) ?? slug).join(", ");
  return (
    <span
      title={tr(
        locale,
        `${names} isn't quoting this market right now. Cost is from its last quoted hour.`,
        `${names} сейчас не котирует этот рынок. Стоимость — по последнему часу с котировкой.`,
      )}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-none border border-warning/30 bg-warning/10 font-semibold text-warning ${compact ? "px-1.5 py-0.5 text-[10px]" : "px-2.5 py-1 text-[13px]"}`}
    >
      <span className="h-[5px] w-[5px] rounded-full bg-warning" />
      {tr(locale, "Closed now", "Сейчас закрыт")}
    </span>
  );
}

/** A leg's ticker on its own venue, or undefined when the answer carries none. */
function tickerOn(pair: PairRanking, slug: string): string | undefined {
  return pair.tickers?.[slug];
}

/**
 * What to search for on a leg's venue, inside that leg's card.
 *
 * Printed on every leg that carries a ticker, including where it matches the
 * row's name. The venue name gives enough context, so the screen ticker stands
 * on its own instead of repeating a low-contrast "Ticker" prefix.
 */
function LegTicker({ ticker, compact = false }: { ticker?: string; compact?: boolean }) {
  if (ticker === undefined) return null;
  return (
    <div className={`${compact ? "text-[12px]" : "text-[13px]"} font-medium leading-none text-text-primary/90`}>{ticker}</div>
  );
}

/** A swap's funding tile reads "n/a", and this says why. */
function swapFundingTip(locale: Locale): string {
  return tr(
    locale,
    "Instead of funding, a swap accrues financing once a day at the 17:00 ET close, and only a position held through it pays — triple once a week to cover the weekend. Variational's public feed does not publish the rate.",
    "Вместо фандинга своп начисляет финансирование раз в день на закрытии в 17:00 ET, и платит только позиция, дожившая до среза; раз в неделю оно тройное за выходные. Публичный фид Variational ставку не публикует.",
  );
}

function classFilterLabel(locale: Locale, filter: ClassFilter): string {
  return tr(locale, ASSET_CLASS_LABEL[filter].en, ASSET_CLASS_LABEL[filter].ru);
}

/** Whether a selection holds every class this answer has pairs in. */
function coversEveryClass(selected: ClassFilter[], options: Array<{ key: ClassFilter; count: number }>): boolean {
  const offered = options.filter((option) => option.count > 0);
  return offered.length > 0 && offered.every((option) => selected.includes(option.key));
}

/**
 * The market filter: one compact button that opens a checklist.
 *
 * It replaced a strip of one-choice pills. Seven pills plus the search field
 * pushed the open-interest tabs onto a second line, and a strip can only say
 * "this one" -- a farmer comparing stocks with commodities needs "these".
 * Several can be ticked; none ticked means every market.
 *
 * Swaps are not in this list. They are an instrument type that exists on
 * Variational only, so they get their own toggle beside it (see RouteResults)
 * instead of an option that is empty on every other protocol.
 *
 * Every option stays listed, counts included, and an option this answer holds
 * no rows for is disabled rather than hidden, so the list never reflows between
 * two scans and a missing kind of market reads as empty, not absent.
 */
export function MarketFilterMenu({
  locale,
  options,
  selected,
  onChange,
}: {
  locale: Locale;
  options: Array<{ key: ClassFilter; count: number }>;
  selected: ClassFilter[];
  onChange: (next: ClassFilter[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Ticking every class that has pairs is the same answer as ticking none, so
  // it reads the same way instead of "5 markets".
  const coversAll = coversEveryClass(selected, options);
  const summary =
    selected.length === 0 || coversAll
      ? tr(locale, "All markets", "Все рынки")
      : selected.length === 1
        ? classFilterLabel(locale, selected[0])
        : tr(locale, `${selected.length} markets`, `${selected.length} рынка`);
  const toggle = (key: ClassFilter) =>
    onChange(selected.includes(key) ? selected.filter((item) => item !== key) : [...selected, key]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        // Fixed width: the button used to size to its summary, so ticking a
        // class resized it and the panel under it jumped sideways.
        className="pf-transition flex h-[34px] w-[200px] items-center gap-2 rounded-none border border-border bg-bg px-3 text-[13px] font-semibold text-text-primary hover:border-text-muted/40"
      >
        <span className="shrink-0 text-text-muted">{tr(locale, "Markets", "Рынки")}:</span>
        <span className="min-w-0 flex-1 truncate text-left">{summary}</span>
        <span aria-hidden className="shrink-0 text-[10px] text-text-dim">{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        // A transient overlay, so it may carry a shadow: it sits in front of
        // the table rather than being printed on it.
        // Anchored to the button's left edge: on a phone the button sits at the
        // left of the screen, and a right-anchored panel ran off it.
        <div className="absolute left-0 z-30 mt-1 w-[240px] rounded-none border border-border bg-surface-1 p-1.5 shadow-lg">
          <button
            type="button"
            onClick={() => onChange([])}
            className={`pf-transition flex w-full items-center justify-between px-2.5 py-2 text-left text-[13px] font-semibold ${selected.length === 0 || coversAll ? "text-text-primary" : "text-text-muted hover:bg-surface-2 hover:text-text-primary"}`}
          >
            {tr(locale, "All markets", "Все рынки")}
            <span className="font-mono-num text-text-dim">{options.reduce((sum, option) => sum + option.count, 0)}</span>
          </button>
          <div className="my-1 border-t border-border" />
          {options.map(({ key, count }) => {
            const disabled = count === 0;
            return (
              <label
                key={key}
                title={disabled ? tr(locale, "No pairs of this kind in this answer", "В этом ответе нет пар такого типа") : undefined}
                className={`flex items-center justify-between gap-3 px-2.5 py-2 text-[13px] font-semibold ${disabled ? "cursor-not-allowed text-text-dim opacity-50" : "cursor-pointer text-text-primary hover:bg-surface-2"}`}
              >
                <span className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={selected.includes(key)}
                    disabled={disabled}
                    onChange={() => toggle(key)}
                    className="h-3.5 w-3.5 accent-[var(--accent)]"
                  />
                  {classFilterLabel(locale, key)}
                </span>
                <span className="font-mono-num text-text-dim">{count}</span>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * How far the two venues' prices drift apart while the hedge is open.
 *
 * This replaced an execution-cost badge. That badge graded a number the user
 * was already reading in dollars two columns away, so it carried no
 * information. The gap between venues is the opposite: it is invisible on the
 * page, it is the risk the hedge actually carries, and it belongs to a
 * cross-protocol route only -- one book cannot drift from itself.
 */
export type SpreadRisk = "low" | "medium" | "high" | "unknown";

export interface PairRanking {
  pair: string;
  /** What the instrument is. Optional so an answer cached before the class
   *  shipped still renders -- such a row shows no class rather than being
   *  mislabelled crypto. */
  assetClass?: InstrumentClass;
  openInterestUsd: number;
  /** 24h turnover: the market's own on a same-protocol route, and the THINNER
   *  of the two legs on a cross route -- a hedge can only do the volume both
   *  books can carry. Optional because an answer cached before this shipped
   *  carries neither; such a row shows a dash and sorts last. */
  volume24hUsd?: number;
  volume24hMinUsd?: number;
  competitionEligible: boolean;
  firstLimitSide: "long" | "short";
  cycleCostUsd: number;
  costRangeLowUsd: number;
  costRangeHighUsd: number;
  spreadCostUsd: number;
  slippageCostUsd: number;
  /** Cross-protocol routes only; absent on a same-protocol route. */
  spreadRisk?: SpreadRisk;
  /** Share of the last week where the venues' price gap left its usual place. */
  spreadBreakoutShare?: number | null;
  fundingUsd?: number | null;
  feeCostUsd?: number;
  entryOrders?: string;
  exitOrders?: string;
  /** Which protocol holds each leg. Chosen per pair by the funding direction,
   *  so it is NOT simply the page you opened. */
  longVenue?: string;
  shortVenue?: string;
  /** Each leg's ticker as its own venue shows it, keyed by slug. The row is
   *  named by the canonical pair (SPY), which is not always what a venue calls
   *  the market (Variational: US500). */
  tickers?: Record<string, string>;
  /** Venues not quoting this market in their latest run: shut for now. */
  closedVenues?: string[];
}
type BandKey = "high" | "medium" | "low" | "all";
interface Band {
  key: BandKey;
  /** The OI span of every pair that qualified for this band, computed BEFORE
   *  `pairs` was cut to its cheapest ten. It is what lets a client rebuild the
   *  band's full membership out of the complete `pairs` array. */
  oiRangeUsd?: [number, number];
  pairs: PairRanking[];
}
export interface RankingResponse {
  asOf: string;
  fillNotionalUsd: number;
  accountVolumeUsd: number;
  totalCycleVolumeUsd: number;
  holdHours: number;
  /** The one listing rule: a market is hidden only when its 24h volume is under
   *  `deadMarketVolumeUsd` AND its open interest is under `deadMarketOiUsd`. */
  deadMarketVolumeUsd: number;
  deadMarketOiUsd: number;
  competition: { active: boolean; name: string };
  /** Per-protocol live-feed status; a false `live` means the ranking fell back
   *  to saved snapshots for that protocol. */
  sources?: { venue: string; live: boolean }[];
  /** What the headline cost IS, stated by the API. Every calculator prices the
   *  same way; they differ only in whether stored history exists yet. */
  costBasis?: "24h-median" | "live-book" | "latest-snapshot";
  grouped: boolean;
  bands: Band[];
  /** Every eligible pair, cheapest first. The OI tabs show a curated ten each;
   *  this is what the "All" tab pages through and the ticker search looks in. */
  pairs?: PairRanking[];
  /** The fee schedule the API actually applied, per venue on the route. */
  feeSchedule?: Array<{ venue: string; makerBps: number; takerBps: number; assetClass?: string | null }>;
}

/**
 * Why the list is shorter than the protocol's market count.
 *
 * Deliberately two lines: the tooltip is a hover affordance, so anything long
 * enough to need scrolling cannot be read (it closes when the pointer leaves
 * the "?"). The floors are stated in the numbers the API actually applied; the
 * reasoning behind them lives on the methodology page, which can hold it.
 */
function eligibilityTip(locale: Locale, data: RankingResponse, homeName: string): string {
  const usd = (value: number) => compactUsd(value);
  return tr(
    locale,
    `Every ${homeName} market is listed except dead ones: under ${usd(data.deadMarketVolumeUsd)} of 24h volume AND under ${usd(data.deadMarketOiUsd)} of open interest. Full rules on the Methodology page.`,
    `В списке все рынки ${homeName}, кроме мёртвых: объём за 24ч меньше ${usd(data.deadMarketVolumeUsd)} И открытый интерес меньше ${usd(data.deadMarketOiUsd)}. Полные правила — на странице «Методология».`,
  );
}

/** Names the protocols whose live feed is down, so the warning can be specific. */
function StaleDataNotice({ data }: { data: RankingResponse }) {
  const locale = useLocale();
  const down = (data.sources ?? []).filter((s) => !s.live).map((s) => s.venue);
  if (down.length === 0) return null;
  const names = down.join(", ");
  return (
    <div className="mt-5 flex gap-3.5 rounded-none border border-warning/40 bg-warning/[0.07] px-4 py-3.5">
      <span className="mt-0.5 flex-none font-mono-num text-[13px] text-warning">!</span>
      <div className="text-[13px] leading-[1.6] text-text-primary">
        <span className="font-semibold">
          {tr(locale, `${names}: numbers may be out of date`, `${names}: цифры могли устареть`)}
        </span>{" "}
        <span className="text-text-muted">
          {tr(
            locale,
            `The hourly collector has missed its last few runs, so this is priced from the newest saved snapshot (${formatUtcDateTime(data.asOf)}) and may no longer match the live book.`,
            `Почасовой сбор пропустил несколько запусков, поэтому расчёт сделан по последнему сохранённому снимку (${formatUtcDateTime(data.asOf)}) и может расходиться с текущим стаканом.`,
          )}
        </span>
      </div>
    </div>
  );
}

type Status = "idle" | "running" | "loaded" | "error";

const compactUsd = (v: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 }).format(v);

/**
 * Where this cost sits inside the route's own 24-hour range: 0 at the cheap
 * end of its day, 1 at the dear end.
 *
 * Deliberately the route's OWN range and not a comparison with other pairs --
 * $4 is cheap for one instrument and dear for another, and the question the
 * drawing answers is "is now a good time for THIS route", which only its own
 * day can answer. A flat range (one observation, or a market that did not move)
 * returns undefined, and the arc falls back to its neutral height rather than
 * claiming the route is at either extreme.
 */
function costFractionOf(pair: PairRanking): number | undefined {
  const span = pair.costRangeHighUsd - pair.costRangeLowUsd;
  if (!Number.isFinite(span) || span <= 0) return undefined;
  return (pair.cycleCostUsd - pair.costRangeLowUsd) / span;
}

function orders(firstLimitSide: "long" | "short") {
  const longLimitFirst = firstLimitSide === "long";
  return {
    entry: longLimitFirst ? "LIMIT / MARKET" : "MARKET / LIMIT",
    exit: longLimitFirst ? "MARKET / LIMIT" : "LIMIT / MARKET",
  };
}

// The pair cell holds the ticker plus up to three marks (class, Swap, CE);
// at 130px "USOILP Commodity Swap CE" ran over the open-interest column.
// #, pair, 24h volume, open interest, long, short, cycle cost, chevron. The
// entry/exit order columns moved into the expanded row: they repeat what the
// two leg cards there already say, and they cost the width the legs needed.
const GRID = "grid-cols-[40px_260px_104px_104px_minmax(120px,1fr)_minmax(120px,1fr)_104px_28px]";

/** What the table is ordered by. Cost ascending is the default: the question
 *  the page answers is which pair is cheapest. */
export type SortKey = "cost" | "volume" | "oi";

/** A row's 24h turnover, whichever API answered, or null when neither did. */
export function volumeOf(pair: { volume24hUsd?: number; volume24hMinUsd?: number }): number | null {
  const value = pair.volume24hUsd ?? pair.volume24hMinUsd;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}


const SPREAD_RISK_TONE: Record<Exclude<SpreadRisk, "unknown">, string> = {
  low: "border-positive/30 bg-positive/10 text-positive",
  medium: "border-warning/30 bg-warning/10 text-warning",
  high: "border-negative/30 bg-negative/10 text-negative",
};
const SPREAD_RISK_DOT: Record<Exclude<SpreadRisk, "unknown">, string> = {
  low: "bg-positive",
  medium: "bg-warning",
  high: "bg-negative",
};

function spreadRiskLabel(locale: Locale, risk: SpreadRisk): string {
  return risk === "low"
    ? tr(locale, "Low spread risk", "Низкий риск расхождения")
    : risk === "medium"
      ? tr(locale, "Medium spread risk", "Средний риск расхождения")
      : risk === "high"
        ? tr(locale, "High spread risk", "Высокий риск расхождения")
        : tr(locale, "Spread risk: not rated yet", "Риск расхождения: пока не оценён");
}

function SpreadRiskBadge({ risk }: { risk: SpreadRisk }) {
  const locale = useLocale();
  // An unrated route used to print no badge at all, so the badge seemed to
  // vanish on exactly the routes that most need a word about it: a protocol
  // added hours ago (a week of hourly marks is the measure, twelve the
  // minimum) and, until swaps were rated too, every Variational swap. Say it.
  if (risk === "unknown") {
    return (
      <span
        title={tr(
          locale,
          "Needs 12 hours of prices on both protocols. New markets are rated within a day.",
          "Нужно 12 часов цен на обеих площадках. Новые рынки оцениваются в течение дня.",
        )}
        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-none border border-border px-2.5 py-1 text-[13px] font-semibold text-text-muted"
      >
        <span className="h-[5px] w-[5px] rounded-full bg-text-dim" />
        {spreadRiskLabel(locale, risk)}
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-none border px-2.5 py-1 text-[13px] font-semibold ${SPREAD_RISK_TONE[risk]}`}
    >
      <span className={`h-[5px] w-[5px] rounded-full ${SPREAD_RISK_DOT[risk]}`} />
      {spreadRiskLabel(locale, risk)}
    </span>
  );
}

/**
 * The one caveat that belongs on the headline number itself: it is measured
 * from hourly snapshots, and on a thin book the real spread at the moment of
 * trading can be wider than any of them. Stated where the claim is made, not
 * buried on the methodology page.
 */
function snapshotTip(locale: Locale): string {
  return tr(
    locale,
    "Median of 24h of hourly snapshots, not a live quote. On thin markets the real spread can be wider.",
    "Медиана почасовых снимков за 24ч, не живая котировка. На тонких рынках реальный спред может быть шире.",
  );
}

/**
 * Whose fee this is, built from the schedule the API applied.
 *
 * It used to name TxFlow in the text. That is fine while two protocols exist
 * and wrong the moment a third lists: per-protocol facts belong in data, not in
 * a sentence inside a shared component.
 */
/**
 * The tile sits beside spread, slippage and fees, so without this a signed
 * "+$2.78" reads as part of the total. One line is enough here; how funding
 * is estimated lives on the methodology page.
 */
function fundingTip(locale: Locale): string {
  return tr(
    locale,
    "Not included in the cycle cost. Estimated for a 12-hour hold.",
    "Не входит в стоимость цикла. Оценка за удержание 12 часов.",
  );
}

function feeTip(locale: Locale, data: RankingResponse): string {
  const schedule = data.feeSchedule ?? [];
  const charging = schedule.filter((entry) => entry.makerBps > 0 || entry.takerBps > 0);
  const free = schedule.filter((entry) => entry.makerBps === 0 && entry.takerBps === 0);
  const bps = (value: number) => `${Number(value.toFixed(2))} bps`;
  // A protocol that prices by instrument class sends one entry per class it
  // charged in this table, so the note reads "QFEX stocks ... ; QFEX FX ..."
  // instead of quoting one rate most of the rows never paid. Which protocols
  // do that is a fact about their data, not a sentence in this component.
  const charged = charging
    .map((entry) => {
      const name = protocolName(entry.venue) ?? entry.venue;
      const label = entry.assetClass ? `${name} ${entry.assetClass}` : name;
      return `${label} ${bps(entry.makerBps)} maker / ${bps(entry.takerBps)} taker`;
    })
    .join("; ");
  const freeNames = free.map((entry) => protocolName(entry.venue) ?? entry.venue).join(", ");

  if (charging.length === 0) {
    return tr(
      locale,
      "No protocol on this route charges a trading fee, so the whole cost is the order book.",
      "Ни один протокол на этом маршруте не берёт торговую комиссию, поэтому вся стоимость — это стакан.",
    );
  }
  const base = tr(
    locale,
    `Trading fee on this route: ${charged}. Priced at what a new account pays after the referral discount; higher tiers pay less.`,
    `Торговая комиссия на этом маршруте: ${charged}. Считается по ставке нового аккаунта со скидкой за реферал; на старших тирах она ниже.`,
  );
  if (free.length === 0) return base;
  return `${base} ${tr(locale, `${freeNames} charges none.`, `${freeNames} комиссию не берёт.`)}`;
}

/**
 * The six headline tiles, identical in the recommended route and in an expanded
 * table row.
 *
 * They used to be written out twice and had drifted: the route said "Estimated
 * execution cost" with no range, while the row two panels below described the
 * very same number as "Estimated cost · 24h median" and showed one. One
 * definition, so the same number cannot be described two ways.
 */
function headlineTiles(
  locale: Locale,
  data: RankingResponse,
  pair: PairRanking,
  hold: string,
  hasCostHistory: boolean,
): Array<[string, string, string, string?]> {
  return [
    [tr(locale, "Position per leg", "Позиция на ногу"), formatUsd(data.fillNotionalUsd, { decimals: 0 }), "text-text-primary"],
    [tr(locale, "Volume per account", "Объём на аккаунт"), formatUsd(data.accountVolumeUsd, { decimals: 0 }), "text-text-primary"],
    [tr(locale, "Full hedge cycle", "Полный цикл"), formatUsd(data.totalCycleVolumeUsd, { decimals: 0 }), "text-text-primary"],
    [tr(locale, "Hold", "Удержание"), hold, "text-text-primary"],
    hasCostHistory
      ? [tr(locale, "Estimated cost · 24h median", "Оценка · медиана 24ч"), formatUsd(pair.cycleCostUsd), "text-positive", snapshotTip(locale)]
      : data.costBasis === "latest-snapshot"
        ? [tr(locale, "Estimated cost · latest snapshot", "Оценка · последний снимок"), formatUsd(pair.cycleCostUsd), "text-positive", snapshotTip(locale)]
        : [tr(locale, "Estimated cost · live book", "Оценка · текущий стакан"), formatUsd(pair.cycleCostUsd), "text-positive", snapshotTip(locale)],
    // Naming the basis beats promising a range that is not coming. Which basis
    // it is matters: a cross route reads the newest STORED snapshot of both
    // protocols, and calling that a live order book would be untrue.
    hasCostHistory
      ? [tr(locale, "24h range", "Диапазон за 24ч"), `${formatUsd(pair.costRangeLowUsd)}–${formatUsd(pair.costRangeHighUsd)}`, "text-text-muted"]
      : [
          tr(locale, "Priced from", "Источник оценки"),
          data.costBasis === "latest-snapshot"
            ? tr(locale, "latest hourly snapshot", "последний часовой снимок")
            : tr(locale, "live order book", "живой стакан"),
          "text-text-muted",
        ],
  ];
}

/**
 * One line of the cost breakdown. The same tile is used in the recommended
 * route and in an expanded table row, so the headline route is itemised
 * exactly like the row a user opens to check it.
 *
 * `signed` marks funding. Its stored convention is cost-positive: a positive
 * value is a payment, while a negative value is a credit. The UI reverses
 * that into the familiar −cost / +credit presentation.
 */
/**
 * The fee rate a row was actually charged, in bps, read back out of its own
 * numbers: every calculator computes fees as accountVolume x bps / 10,000, so
 * the division is exact and no new field has to travel through the API.
 *
 * Returns null where there is nothing to state -- no volume, or a route that
 * pays no fee at all.
 */
export function appliedFeeBps(feeCostUsd: number | null | undefined, accountVolumeUsd: number | null | undefined): number | null {
  if (!feeCostUsd || !accountVolumeUsd) return null;
  const bps = (feeCostUsd / accountVolumeUsd) * 10_000;
  return Number.isFinite(bps) && bps > 0 ? Math.round(bps * 100) / 100 : null;
}

/** "13 bps", "4.5 bps" -- no trailing zeros on a whole rate. */
export function feeBpsLabel(feeCostUsd: number | null | undefined, accountVolumeUsd: number | null | undefined): string | undefined {
  const bps = appliedFeeBps(feeCostUsd, accountVolumeUsd);
  return bps === null ? undefined : `${bps} bps`;
}

function CostTile({ label, value, tip, note, signed = false }: { label: string; value: number | null; tip?: string; note?: string; signed?: boolean }) {
  const fundingState = signed && value !== null
    ? value < 0
      ? { amount: `+${formatUsd(Math.abs(value))}`, tone: "text-positive" }
      : value > 0
        ? { amount: `−${formatUsd(value)}`, tone: "text-negative" }
        : { amount: formatUsd(0), tone: "text-text-primary" }
    : null;
  // `sm:gap-3` is load-bearing: justify-between alone leaves NO minimum gap, so
  // once the label carried a rate as well ("Fees ⓘ 13 bps") it ran straight
  // into the figure beside it.
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-none border border-border/80 bg-surface-2 px-3 py-2.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
      {/* One line on desktop, always. A label that wrapped made its tile two
          lines tall and the grid stretched the other three to match, so a
          route with long figures ($48.01, +$8.12) got a row of tall boxes
          where a route with short ones got a neat strip. */}
      <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-text-muted sm:whitespace-nowrap">
        {label}
        {tip ? <InfoTip text={tip} /> : null}
        {/* The RATE this row was charged at, next to the money it produced.
            Two pairs on the same two venues can pay different fees -- a venue
            that prices by instrument class charges an index a fifth of a single
            stock, and a discounted market a fraction again -- and without the
            rate on the row the difference reads as an error. The tooltip keeps
            the full schedule; this is the one number that explains THIS row. */}
        {note ? <span className="shrink-0 font-mono-num text-[11px] text-text-dim">{note}</span> : null}
      </span>
      <span className={`shrink-0 whitespace-nowrap font-mono-num text-[13px] ${fundingState?.tone ?? (value !== null && value < 0 ? "text-positive" : "text-text-primary")}`}>
        {fundingState?.amount ?? formatUsd(value)}
      </span>
    </div>
  );
}

/** Compact mobile route diagram. The ticker is already printed immediately
 * above it, so this intentionally contains just the two legs and route. */
function RecommendedRouteDiagram({ longName, shortName }: { longName: string; shortName: string }) {
  return (
    <svg viewBox="0 0 336 120" className="block h-auto w-full" aria-hidden>
      <path d="M56 62 C 112 62, 118 18, 168 18 S 224 62, 280 62" fill="none" stroke="#4d8dff" strokeWidth="2" />
      <circle cx="168" cy="18" r="4" fill="#bcd6ff" />
      <text x="42" y="42" fill="#7ff0c6" fontFamily="JetBrains Mono" fontSize="10" letterSpacing="1.4">LONG</text>
      <text x="258" y="42" fill="#f5a3a0" fontFamily="JetBrains Mono" fontSize="10" letterSpacing="1.4">SHORT</text>
      <circle cx="56" cy="62" r="11" fill="none" stroke="rgba(53,211,153,0.46)" strokeWidth="1.5" />
      <circle cx="56" cy="62" r="6.5" fill="#35d399" />
      <circle cx="280" cy="62" r="11" fill="none" stroke="rgba(229,100,95,0.46)" strokeWidth="1.5" />
      <circle cx="280" cy="62" r="6.5" fill="#e5645f" />
      <text x="56" y="91" textAnchor="middle" fill="#e8ecf5" fontFamily="Plus Jakarta Sans" fontSize="12" fontWeight="600">{longName}</text>
      <text x="280" y="91" textAnchor="middle" fill="#e8ecf5" fontFamily="Plus Jakarta Sans" fontSize="12" fontWeight="600">{shortName}</text>
    </svg>
  );
}

/**
 * The book picker: a real listbox, operable from the keyboard.
 *
 * It used to mark its rows `role="option"` while their parent was a plain div,
 * which leaves a screen reader announcing options that belong to no list, and
 * it answered no keys at all -- arrows did not move the choice and Escape did
 * not close it, so a keyboard user who opened it was stuck with the pointer.
 *
 * Focus stays on the list while it is open and the active row is named by
 * `aria-activedescendant`; that is the pattern for a listbox whose rows are not
 * themselves focusable.
 */
function HedgeDropdown({
  options,
  value,
  onChange,
}: {
  options: { slug: string; name: string }[];
  value: string;
  onChange: (slug: string) => void;
}) {
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);
  const selectedIndex = Math.max(0, options.findIndex((option) => option.slug === value));
  // The list takes focus when it opens, on the current choice, so the first
  // arrow press moves from where the reader already is.
  useEffect(() => {
    if (open) listRef.current?.focus();
  }, [open]);

  function openList() {
    setActiveIndex(selectedIndex);
    setOpen(true);
  }

  function close(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  }

  function commit(index: number) {
    const picked = options[index];
    if (picked) onChange(picked.slug);
    close(true);
  }

  const sel = options.find((o) => o.slug === value);
  const optionId = (index: number) => `${listId}-option-${index}`;
  return (
    <div ref={ref} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => open ? close(false) : openList()}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openList();
          }
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        className="pf-transition flex h-[50px] w-full items-center gap-2.5 rounded-xl border border-border bg-surface-2 px-3.5 text-left hover:border-text-muted/40"
      >
        {sel && <ProtocolMark slug={sel.slug} name={sel.name} size={26} radius={0} />}
        <span className="text-[15px] font-semibold text-text-primary">{sel?.name ?? tr(locale, "Select", "Выбрать")}</span>
        <span aria-hidden="true" className="ml-auto text-[11px] text-text-muted">▾</span>
      </button>
      {open && (
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          tabIndex={-1}
          aria-activedescendant={optionId(activeIndex)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              close(true);
              return;
            }
            if (event.key === "Tab") {
              close(false);
              return;
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
              event.preventDefault();
              setActiveIndex((current) => {
                if (event.key === "Home") return 0;
                if (event.key === "End") return options.length - 1;
                const step = event.key === "ArrowDown" ? 1 : -1;
                return (current + step + options.length) % options.length;
              });
              return;
            }
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              commit(activeIndex);
            }
          }}
          className="absolute z-30 mt-1.5 flex max-h-64 w-full flex-col gap-1 overflow-y-auto rounded-xl border border-border bg-surface-1 p-1.5 shadow-lg outline-none"
        >
          {options.map((o, index) => (
            <div
              key={o.slug}
              id={optionId(index)}
              role="option"
              aria-selected={o.slug === value}
              onClick={() => commit(index)}
              onMouseEnter={() => setActiveIndex(index)}
              className={`pf-transition flex w-full cursor-pointer items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left ${index === activeIndex ? "border-text-muted/35 bg-surface-2" : "border-transparent"} ${o.slug === value ? "border-accent/40 bg-accent/[0.09]" : ""}`}
            >
              <ProtocolMark slug={o.slug} name={o.name} size={22} radius={0} />
              <span className={`text-[14px] ${o.slug === value ? "text-accent" : "text-text-primary"}`}>{o.name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ProtocolCalculatorV2({
  otherVenues,
  venueSlug: initialVenueSlug = "variational",
  venueOptions,
  executionContext,
}: {
  otherVenues: VenueSummary[];
  venueSlug?: ReadyVenueSlug;
  /**
   * The books a broker routes to. Given more than one, the "Farm points on"
   * field becomes a picker over them -- the same control as "Hedge with",
   * beside it, instead of a separate panel repeating the choice above.
   */
  venueOptions?: ReadonlyArray<{ slug: ReadyVenueSlug; name: string }>;
  /** A broker (such as TrueNorth) routes to `venueSlug` but charges separately. */
  executionContext?: { feeNote: string };
}) {
  const locale = useLocale();
  // Which book the route is priced on. A page with one book never changes it.
  const [venueSlug, setVenueSlug] = useState<ReadyVenueSlug>(initialVenueSlug);
  // From the catalog, never a branch: a third protocol used to be silently
  // labelled "Variational" by the fallback side of that ternary.
  const homeName = protocolName(venueSlug) ?? venueSlug;
  const allHedgeOptions = [
    // The page's own protocol, for a same-venue hedge. `otherVenues` is built
    // WITHOUT it, and only Variational and TxFlow were listed by hand, so every
    // other protocol page (QFEX, Polymarket, ...) could not pick itself and the
    // select showed "Select" over a same-venue default it could not display.
    { slug: venueSlug, name: homeName },
    // A broker's OTHER book is deliberately absent: both books are collected
    // only to farm through the broker, so the one that can appear here is the
    // selected book itself, for a same-venue hedge.
    { slug: "variational", name: "Variational" },
    { slug: "txflow", name: "TxFlow" },
    ...otherVenues.map((v) => ({ slug: v.slug, name: v.name })),
  ].filter((option, index, items) => items.findIndex((item) => item.slug === option.slug) === index);
  // Always expose Variational and TxFlow to each other. The main venue stays
  // first, then the cross-venue hedge, then any later supported venues.
  const hedgeOptions = [...allHedgeOptions].sort((a, b) => (a.slug === venueSlug ? -1 : b.slug === venueSlug ? 1 : 0));

  const [hedge, setHedge] = useState<string>(venueSlug);
  const [accountVolumeInput, setAccountVolumeInput] = useState("20000");
  /** Which kind of market the table shows. Client-side: see the note where the
   *  "Only TradFi" switch used to be. */
  const [classFilters, setClassFilters] = useState<ClassFilter[]>([]);
  const [swapsOnly, setSwapsOnly] = useState(false);

  const [status, setStatus] = useState<Status>("idle");
  const [notionalUsd, setNotionalUsd] = useState<number | null>(null);
  const [ranHedge, setRanHedge] = useState<string>(venueSlug);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [data, setData] = useState<RankingResponse | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [oiFilter, setOiFilter] = useState<BandKey>("all");
  const [crossLoading, setCrossLoading] = useState(false);
  const timer = useRef<number | null>(null);
  /** The parameters the CURRENT selection holds, for the deferred run to check
   *  itself against. Run arms a 900 ms timer; switching a dropdown inside that
   *  window used to leave the timer armed with the OLD parameters, so it fired
   *  afterwards and set `ranHedge` to a book the fields no longer showed --
   *  HL x HL, Run, switch to Ondo, and the fields read Ondo x Ondo above a
   *  result computed for Ondo x Hyperliquid. */
  const selection = useRef({ venueSlug, hedge: venueSlug as string });
  /** Cancels a deferred run: its parameters are no longer the ones on screen. */
  function cancelPendingRun() {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
  }

  const requested = Number(accountVolumeInput);
  const validVolume = Number.isFinite(requested) && requested >= 1_000 && requested <= 200_000;
  const hedgeName = hedgeOptions.find((o) => o.slug === hedge)?.name ?? hedge;
  const isTxFlow = venueSlug === "txflow";

  useEffect(() => { selection.current = { venueSlug, hedge }; }, [venueSlug, hedge]);
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);

  // Same-venue run pulls the live pair-rankings; cross uses CrossPairRankings.
  useEffect(() => {
    if (status !== "loaded" || notionalUsd == null || ranHedge !== venueSlug) return;
    let active = true;
    // Always the whole answer: the market class is a property of each row, not
    // of the request, so one scan returns everything and the strip decides what
    // is shown.
    fetch(`/api/venues/${venueSlug}/pair-rankings?accountVolumeUsd=${notionalUsd}&tradfiOnly=false`)
      .then(async (r) => {
        if (r.ok) return r.json() as Promise<RankingResponse>;
        const payload = await r.json().catch(() => null) as { error?: string } | null;
        throw new Error(payload?.error ?? "failed");
      })
      .then((d) => active && setData(d))
      .catch((error: unknown) => {
        if (!active) return;
        setData(null);
        setErrorMessage(
          error instanceof Error && error.message !== "failed"
            ? error.message
            : tr(locale, "Couldn’t calculate the route right now. Try again.", "Сейчас не удалось рассчитать маршрут. Попробуйте ещё раз."),
        );
        setStatus("error");
      });
    return () => {
      active = false;
    };
  }, [status, notionalUsd, ranHedge, locale, venueSlug]);

  /** Move the route to another of the broker's books. */
  function pickVenue(next: string) {
    const picked = (venueOptions ?? []).find((option) => option.slug === next);
    if (!picked || picked.slug === venueSlug) return;
    // A result belongs to the book it was priced on, so the previous run is
    // dropped rather than left sitting under the new book's name -- including
    // one that has been armed but has not fired yet.
    cancelPendingRun();
    setHedge((current) => (current === venueSlug ? picked.slug : current));
    setVenueSlug(picked.slug);
    setRanHedge(picked.slug);
    setNotionalUsd(null);
    setData(null);
    setExpanded(null);
    setErrorMessage(null);
    setStatus("idle");
  }

  /** Move the hedge. Same rule as the book: a pending run is not for this one. */
  function pickHedge(next: string) {
    if (next === hedge) return;
    cancelPendingRun();
    setHedge(next);
  }

  function run() {
    if (!validVolume) {
      setErrorMessage(tr(locale, "Enter volume from $1,000 to $200,000 per account.", "Введите объём от $1 000 до $200 000 на аккаунт."));
      setStatus("error");
      return;
    }
    // The field is set to the volume that will actually be priced. The API
    // snaps the request to a $100 grid so near-identical questions share one
    // cached answer, and a field left reading 1,001 above an answer computed
    // for 1,000 states a volume nobody used.
    const priced = quantizeAccountVolumeUsd(requested);
    if (priced !== requested) setAccountVolumeInput(String(priced));
    setErrorMessage(null);
    setStatus("running");
    setExpanded(null);
    setData(null);
    setCrossLoading(hedge !== venueSlug);
    cancelPendingRun();
    const armedFor = { venueSlug, hedge };
    timer.current = window.setTimeout(() => {
      timer.current = null;
      // Belt and braces with the cancels above: a run only ever applies the
      // parameters it was armed with, and only while they are still on screen.
      if (selection.current.venueSlug !== armedFor.venueSlug || selection.current.hedge !== armedFor.hedge) return;
      setNotionalUsd(priced);
      setRanHedge(armedFor.hedge);
      setStatus("loaded");
    }, 900);
  }

  const runLabel = status === "running" ? tr(locale, "Running…", "Считаем…") : status === "loaded" ? tr(locale, "Run again", "Ещё раз") : tr(locale, "Run", "Рассчитать");
  const field = "flex flex-col gap-2.5";
  const bands = data?.bands ?? [];
  const grouped = data?.grouped ?? false;
  const bandPairs = (key: BandKey) => bands.find((b) => b.key === key)?.pairs ?? [];
  const flatPairs = bands.flatMap((b) => b.pairs);
  // "All" means every eligible pair (paged ten at a time inside the table); an
  // OI tab keeps its curated ten. Older responses carry no `pairs`, so the
  // union of the bands stands in.
  // Resolved against the answer: a band the response does not carry falls back
  // to "All" rather than drawing an empty table under a highlighted tab.
  const activeFilter = resolveBandFilter(bands, oiFilter);
  const tablePairs = [...(activeFilter === "all" || !grouped ? data?.pairs ?? flatPairs : bandPairs(activeFilter))]
    .sort((a, b) => a.cycleCostUsd - b.cycleCostUsd);
  const [best, bestRule] = selectRecommendedPair(bands, venueSlug, data?.pairs ?? flatPairs);

  return (
    <div className="mt-10">
      {/* calculator bar */}
      <div className="rounded-none border border-border bg-surface-1 px-7 py-6">
        <div className="grid items-end gap-5 lg:grid-cols-[1fr_1fr_1fr_132px]">
          <div className={field}>
            <div className="text-[12px] font-medium text-text-muted">{isTxFlow ? tr(locale, "Trade on", "Торгуем на") : tr(locale, "Farm points on", "Фармим поинты на")}</div>
            {venueOptions && venueOptions.length > 1 ? (
              <HedgeDropdown
                options={venueOptions.map((venue) => ({ slug: venue.slug as string, name: venue.name }))}
                value={venueSlug}
                onChange={pickVenue}
              />
            ) : (
              <div className="flex h-[50px] items-center gap-2.5 rounded-xl border border-accent/30 bg-accent/10 px-3.5">
                <ProtocolMark slug={venueSlug} name={homeName} size={26} radius={0} />
                <span className="text-[15px] font-semibold text-text-primary">{homeName}</span>
                <span className="ml-auto font-mono-num text-[10px] tracking-[0.08em] text-accent">SELECTED</span>
              </div>
            )}
          </div>
          <div className={field}>
            <div className="text-[12px] font-medium text-text-muted">{tr(locale, "Hedge with", "Хедж с")}</div>
            <HedgeDropdown options={hedgeOptions} value={hedge} onChange={pickHedge} />
          </div>
          <div className={field}>
            <div className="text-[12px] font-medium text-text-muted">{tr(locale, "Volume per account", "Объём на аккаунт")}</div>
            <div className={`pf-transition flex h-[50px] items-center gap-2 rounded-xl border bg-surface-2 px-3.5 focus-within:border-accent/50 ${validVolume ? "border-border" : "border-negative/50"}`}>
              <span className="font-mono-num text-[15px] text-text-dim">$</span>
              <input
                type="number"
                inputMode="numeric"
                min="1000"
                max="200000"
                step="1000"
                aria-label={tr(locale, "Volume per account in USDC", "Объём на аккаунт в USDC")}
                value={accountVolumeInput}
                onChange={(e) => setAccountVolumeInput(e.target.value)}
                style={{ outline: "none" }}
                className="pf-inline-number-input min-w-0 flex-1 bg-transparent font-mono-num text-[16px] text-text-primary"
              />
              <span className="font-mono-num text-[12px] text-text-dim">USDC</span>
            </div>
          </div>
          <button
            type="button"
            onClick={run}
            disabled={status === "running"}
            className="pf-transition h-[50px] rounded-xl bg-accent text-[15px] font-semibold text-white shadow-[0_8px_24px_rgba(77,141,255,0.26)] hover:bg-accent-hover disabled:opacity-60"
          >
            {runLabel}
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4">
          <div className="flex items-center gap-4">
            <div className="text-[13px] text-text-muted">
              <span className="mr-1.5">{tr(locale, `2 fills of ${formatUsd((validVolume ? requested : 0) / 2, { decimals: 0 })} per account · Full hedge cycle:`, `2 филла по ${formatUsd((validVolume ? requested : 0) / 2, { decimals: 0 })} на аккаунт · Полный хедж-цикл:`)}</span>
              <span className="font-mono-num text-text-primary">{formatUsd((validVolume ? requested : 0) * 2, { decimals: 0 })}</span>{" "}
              {tr(locale, "across two accounts.", "на два аккаунта.")}
            </div>
            {/* The "Only TradFi" switch stood here. It asked the reader to think
                in the boundary the data happened to be organised around rather
                than in the market they want to farm, and it was a QUERY
                PARAMETER, so changing your mind about it re-ran the whole scan.
                The market-class strip under the table replaced it: the class
                travels on every row, so filtering is instant and the answer the
                scan produced never changes underneath it. */}
          </div>
        </div>
      </div>

      {executionContext ? <p className="mt-3 text-[12px] leading-relaxed text-text-muted">{executionContext.feeNote}</p> : null}

      {/* states */}
      {status === "idle" && (
        <div className="mt-5 flex flex-col items-center gap-2.5 rounded-none border border-dashed border-border bg-bg px-8 py-13 text-center">
          <div className="text-[17px] font-semibold text-text-primary">{tr(locale, "Your route appears here", "Ваш маршрут появится здесь")}</div>
          <div className="max-w-[460px] text-[14px] text-text-muted">
            {tr(locale, "Choose where to hedge, enter your volume and press Run. PerpFarm scans every eligible market and returns the cheapest route.", "Выберите, где хеджировать, введите объём и нажмите Run. PerpFarm просканирует все eligible-рынки и вернёт самый дешёвый маршрут.")}
          </div>
        </div>
      )}
      {status === "error" && (
        <div className="mt-5 rounded-2xl border border-negative/40 bg-negative/10 p-4 text-[14px] text-negative">{errorMessage}</div>
      )}
      {/* The scan bar stays up until the pairs are actually on screen — the
          fetch continues after the scan animation, and a gap here reads as an
          empty result. */}
      {(status === "running" || (status === "loaded" && ranHedge === venueSlug && !data) || (status === "loaded" && ranHedge !== venueSlug && crossLoading)) && (
        <div className="mt-5 flex flex-col items-center gap-4 rounded-none border border-accent/25 bg-bg px-8 py-14">
          <div className="h-0.5 w-52 overflow-hidden rounded-none bg-white/10">
            <div className="pf-scan h-full w-1/3 bg-accent" />
          </div>
          <div className="font-mono-num text-[13px] text-accent">
            {status === "running"
              ? tr(locale, "Scanning eligible markets…", "Сканируем eligible-рынки…")
              : tr(locale, "Pricing the cheapest routes…", "Считаем самые дешёвые маршруты…")}
          </div>
        </div>
      )}

      {status === "loaded" && notionalUsd !== null && ranHedge === venueSlug && data && (
        <RouteResults
          data={data}
          top={tablePairs}
          best={best}
          bestRule={bestRule}
          hedgeName={homeName}
          homeSlug={venueSlug}
          homeName={homeName}
          expanded={expanded}
          setExpanded={setExpanded}
          grouped={grouped}
          classFilters={classFilters}
          setClassFilters={setClassFilters}
          swapsOnly={swapsOnly}
          setSwapsOnly={setSwapsOnly}
          oiFilter={activeFilter}
          setOiFilter={setOiFilter}
        />
      )}

      {status === "loaded" && notionalUsd !== null && ranHedge !== venueSlug && (
        <div className="pf-rise mt-5">
          <CrossPairRankings
            key={`${ranHedge}-${notionalUsd}`}
            venueSlug={venueSlug}
            hedgeSlug={ranHedge}
            homeName={homeName}
            hedgeName={hedgeName}
            accountVolumeUsd={notionalUsd}
            suppressLoading
            onLoadingChange={setCrossLoading}
          />
        </div>
      )}
    </div>
  );
}

/** Which criteria actually selected the recommended pair. */
export type BestRule = "medium-tradfi" | "medium" | "tradfi" | "cheapest";

type RecommendationPolicy = {
  preferMediumOi: boolean;
  preferTradfi: boolean;
};

// This is intentionally a protocol-owned policy, not a hedge-venue setting.
// It is kept in code while the requested CMS remains only a future plan.
/** A protocol whose points mechanics we have not written up yet: recommend on
 *  cost alone, among the markets its own page treats as eligible. That is a
 *  statement about price, which we measure -- not about how it awards points,
 *  which we would be inventing. */
const DEFAULT_RECOMMENDATION_POLICY: RecommendationPolicy = { preferMediumOi: false, preferTradfi: true };

const RECOMMENDATION_POLICY: Record<string, RecommendationPolicy> = {
  // The Swaps Trading Competition counts swap volume only, so Variational's
  // page recommends a swap first -- on its own and on its cross routes.
  variational: { preferMediumOi: true, preferTradfi: true },
  // TxFlow has not announced points mechanics. Its current guidance is
  // therefore eligible trading volume on the venue it focuses on (TradFi),
  // rather than importing Variational's Medium-OI points rule.
  txflow: { preferMediumOi: false, preferTradfi: true },
};

/** Recommended strategy duration, where one has been written. It is independent
 *  from the Funding tile.
 *
 *  A protocol with no published guidance shows an em dash rather than borrowing
 *  another protocol's holding time: how long to hold is a points-mechanics
 *  claim, and we have not made one for it. */
const RECOMMENDED_HOLD: Record<string, { en: string; ru: string }> = {
  variational: { en: "12–24h", ru: "12–24 ч" },
  txflow: { en: "2–4h", ru: "2–4 ч" },
  // QFEX's own guidance card asks for two to four hours, so the Hold field has
  // to say the same. It read "—" while the priority beside it named a holding
  // time, which is the page disagreeing with itself.
  qfex: { en: "2–4h", ru: "2–4 ч" },
};

function recommendedHold(homeSlug: string, locale: Locale): string {
  const hold = RECOMMENDED_HOLD[homeSlug];
  return hold ? tr(locale, hold.en, hold.ru) : "—";
}

/**
 * The protocol being farmed owns the recommendation policy. `Hedge with`
 * changes available books and costs, never the points strategy of the home
 * page. Both same-venue and cross-venue views call this exact selector.
 */
export function selectRecommendedPair(
  bands: RankingResponse["bands"],
  homeSlug: string,
  /** Every eligible pair, not just each band's cheapest ten -- a swap can sit
   *  outside a band's top ten and must still be found. */
  allPairs?: PairRanking[],
): [PairRanking | undefined, BestRule] {
  // A market not quoting right now is never the pick while an open one exists:
  // the route is handed out to be traded, and a swap in its daily break cannot
  // be. It stays in the table, marked closed. Only when EVERYTHING is shut
  // (a weekend on a TradFi-only venue) does the rule run over the closed set.
  const isOpen = (pair: PairRanking) => (pair.closedVenues?.length ?? 0) === 0;
  if (bands.some((band) => band.pairs.some(isOpen))) {
    bands = bands.map((band) => ({ ...band, pairs: band.pairs.filter(isOpen) }));
    allPairs = allPairs?.filter(isOpen);
  }
  const everything = bands.flatMap((band) => band.pairs);
  // EVERY eligible pair, whenever the response carries them. A band publishes
  // only its cheapest ten, so choosing out of the bands made the pick minimal
  // within those ten rather than within the category it claims: Ondo x
  // Variational recommended EWY at $7.05 while XAU, open and TradFi, sat at
  // $5.09 in the very same answer, outside the band's ten.
  // A SWAP IS AN ORDINARY PAIR HERE. It is another way to hold the same
  // exposure -- Variational's XAUS is gold, hedged against another venue's XAU
  // perp -- so it is priced by the same formula and ranked on the same number.
  // Two exceptions used to sit in this function and they pulled opposite ways:
  // Variational's page forced a swap and picked it by LEAST open interest
  // rather than by cost, and every other page filtered swaps out entirely, so
  // a cheaper swap route could sit in the table under a dearer perp
  // recommendation. Cheapest is cheapest.
  const all = allPairs ?? everything;
  // The medium band rebuilt over the whole universe, from the OI span the API
  // reports for it. Without that span (an older cached answer) its own ten are
  // all there is to go on.
  const mediumBand = bands.find((band) => band.key === "medium");
  const mediumRange = mediumBand?.oiRangeUsd;
  const medium = mediumRange
    ? all.filter((pair) => pair.openInterestUsd >= mediumRange[0] && pair.openInterestUsd <= mediumRange[1])
    : mediumBand?.pairs ?? [];
  const cheapestOf = (pairs: PairRanking[]) => [...pairs].sort((a, b) => a.cycleCostUsd - b.cycleCostUsd)[0];
  const policy = RECOMMENDATION_POLICY[homeSlug] ?? DEFAULT_RECOMMENDATION_POLICY;

  // The primary venue, never the hedge, decides this set. Execution cost is a
  // tie-breaker only within that home-venue strategy.
  const preferred = policy.preferMediumOi ? medium : all;
  // TradFi is asked of the INSTRUMENT, not of the competition flag. They used to
  // coincide (the competitions counted TradFi), so the flag doubled as "is
  // TradFi"; once a competition counts swaps instead, reading the flag here
  // would silently stop the page preferring TradFi pairs at all.
  const preferredTradfi = cheapestOf(preferred.filter((pair) => isTradfiMarket(pair.pair)));
  if (preferredTradfi) return [preferredTradfi, policy.preferMediumOi ? "medium-tradfi" : "tradfi"];
  const preferredAny = cheapestOf(preferred);
  if (preferredAny) return [preferredAny, policy.preferMediumOi ? "medium" : "cheapest"];
  const tradfi = cheapestOf(all.filter((pair) => isTradfiMarket(pair.pair)));
  if (tradfi) return [tradfi, "tradfi"];
  return [cheapestOf(all), "cheapest"];
}

/** A column header that orders the table. */
function SortHeader({
  label,
  column,
  sort,
  onSort,
  align = "left",
  note,
}: {
  label: string;
  column: SortKey;
  sort: { key: SortKey; dir: "asc" | "desc" };
  onSort: (key: SortKey) => void;
  align?: "left" | "right";
  /** Whose book the column reports, where two venues are on screen. */
  note?: string;
}) {
  const active = sort.key === column;
  return (
    <div className={align === "right" ? "translate-x-2 text-right" : undefined}>
      <button
        type="button"
        onClick={() => onSort(column)}
        className={`pf-transition inline-flex items-center gap-1 ${active ? "text-text-primary" : "hover:text-text-primary"}`}
      >
        {label}
        <span aria-hidden="true" className={`text-[9px] ${active ? "text-accent" : "text-text-dim"}`}>
          {active ? (sort.dir === "asc" ? "▲" : "▼") : "▾"}
        </span>
      </button>
      {note ? <div className="truncate text-[10px] font-normal text-text-dim">{note}</div> : null}
    </div>
  );
}

export function RouteResults({
  data,
  top,
  best,
  bestRule = "cheapest",
  hedgeName,
  homeSlug,
  hedgeSlug,
  homeName,
  expanded,
  setExpanded,
  grouped,
  oiFilter,
  setOiFilter,
  classFilters = [],
  setClassFilters,
  swapsOnly = false,
  setSwapsOnly,
}: {
  data: RankingResponse | null;
  top: PairRanking[];
  best: PairRanking | undefined;
  bestRule?: BestRule;
  hedgeName: string;
  homeSlug: string;
  /** Only ever used to label and mark the short leg. It was typed as the two
   *  protocols that existed when this was written, which forced every caller
   *  to cast a slug it already knew was valid. */
  hedgeSlug?: string;
  homeName: string;
  expanded: string | null;
  setExpanded: (v: string | null) => void;
  grouped: boolean;
  oiFilter: BandKey;
  setOiFilter: (v: BandKey) => void;
  classFilters?: ClassFilter[];
  setClassFilters?: (v: ClassFilter[]) => void;
  swapsOnly?: boolean;
  setSwapsOnly?: (v: boolean) => void;
}) {
  const locale = useLocale();
  const shortSlug = hedgeSlug ?? homeSlug;
  /**
   * Legs per PAIR, not per page. The model picks which protocol is long from
   * the funding direction and returns it on every row; rendering `homeSlug` as
   * LONG for the whole table threw that away, so the same trade appeared
   * mirrored depending on which protocol's page you happened to be on.
   */
  const legsOf = (pair: PairRanking) => {
    const longVenue = pair.longVenue ?? homeSlug;
    const shortVenue = pair.shortVenue ?? shortSlug;
    const nameOf = (slug: string) => protocolName(slug) ?? (slug === homeSlug ? homeName : hedgeName);
    return { longSlug: longVenue, longName: nameOf(longVenue), shortSlug: shortVenue, shortName: nameOf(shortVenue) };
  };
  // Switching band changes the list length, which would otherwise slide the
  // page under the finger. Anchor the filter row: remember where it sat, then
  // scroll by the delta after the new list renders.
  const filterRowRef = useRef<HTMLDivElement>(null);
  const anchorTop = useRef<number | null>(null);
  const [showAllMobile, setShowAllMobile] = useState(false);
  /** Ticker search. Useful mainly on the All tab, where every eligible pair is
   *  reachable; on an OI tab it narrows that tab's curated ten. */
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const changeFilter = (k: BandKey) => {
    anchorTop.current = filterRowRef.current?.getBoundingClientRect().top ?? null;
    setExpanded(null); // a row expanded in another band must not stay open here
    setShowAllMobile(false);
    setPage(0);
    setOiFilter(k);
  };

  const PAGE_SIZE = 10;
  // Cheapest first until the reader says otherwise.
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "cost", dir: "asc" });
  function sortBy(key: SortKey) {
    setExpanded(null);
    setPage(0);
    // A second click on the same column reverses it; a new column starts the
    // way that column is usually read -- cheapest cost, biggest volume and OI.
    setSort((current) =>
      current.key === key
        ? { key, dir: current.dir === "asc" ? "desc" : "asc" }
        : { key, dir: key === "cost" ? "asc" : "desc" },
    );
  }
  // Which classes this answer contains, and how many rows each holds. Counted
  // over the whole answer, never the current page: the strip has to say what
  // choosing a class would give you, not what is on screen now.
  const classCounts = new Map<InstrumentClass, number>();
  for (const pair of top) {
    if (!pair.assetClass) continue;
    classCounts.set(pair.assetClass, (classCounts.get(pair.assetClass) ?? 0) + 1);
  }
  const swapCount = top.filter((pair) => isSwap(pair.pair)).length;
  const marketOptions = CLASS_ORDER.map((key) => ({ key, count: classCounts.get(key) ?? 0 }));
  // Swaps exist on Variational only, so the toggle is offered only where
  // Variational is one of the two legs -- elsewhere it could never match.
  const offersSwaps = homeSlug === "variational" || hedgeSlug === "variational";
  // Several classes can be ticked, and a row shows when it matches ANY of
  // them. "Only swaps" then narrows whatever the classes left. Every class
  // ticked is no class filter at all, so it reads and filters as "all".
  const activeClasses = coversEveryClass(classFilters, marketOptions) ? [] : classFilters;
  const byClass = top.filter(
    (pair) =>
      (activeClasses.length === 0 || (pair.assetClass !== undefined && activeClasses.includes(pair.assetClass))) &&
      (!swapsOnly || isSwap(pair.pair)),
  );
  // The heading names at most two selections; past that a list of classes
  // wrapped the title onto two lines and pushed the controls out of line.
  const filterLabels = [
    ...activeClasses.map((key) => classFilterLabel(locale, key)),
    ...(swapsOnly ? [tr(locale, "Swaps", "Свопы")] : []),
  ];
  const needle = query.trim().toUpperCase();
  // Each venue's own ticker is searched too: someone who knows the market as
  // Variational's "US500" must find the row printed as SPY.
  const matches = needle === ""
    ? byClass
    : byClass.filter((pair) =>
        [pair.pair, displayPair(pair.pair), ...Object.values(pair.tickers ?? {})].some((name) =>
          name.toUpperCase().includes(needle),
        ),
      );
  // A row with no reading for the sorted column goes last in either
  // direction: "unknown" is not "zero", and it must not win a sort.
  const ordered = [...matches].sort((left, right) => {
    const valueOf = (pair: PairRanking) =>
      sort.key === "cost" ? pair.cycleCostUsd : sort.key === "oi" ? pair.openInterestUsd : volumeOf(pair);
    const a = valueOf(left);
    const b = valueOf(right);
    if (a === null || !Number.isFinite(a)) return b === null || !Number.isFinite(b) ? 0 : 1;
    if (b === null || !Number.isFinite(b)) return -1;
    return sort.dir === "asc" ? a - b : b - a;
  });
  // The cheapest row is marked wherever it lands, so ordering by volume does
  // not paint an expensive pair green just for being first.
  const cheapestCostUsd = matches.length > 0 ? Math.min(...matches.map((pair) => pair.cycleCostUsd)) : null;
  // Named only where it could be mistaken: with a hedge on another venue, both
  // columns still report the protocol being farmed, never the hedge leg.
  const bookNote = hedgeSlug && hedgeSlug !== homeSlug ? tr(locale, `on ${homeName}`, `на ${homeName}`) : undefined;
  const pageCount = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  // A filter or a search can shorten the list under the current page.
  const safePage = Math.min(page, pageCount - 1);
  const visible = ordered.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);
  const goToPage = (next: number) => {
    setExpanded(null);
    setPage(Math.max(0, Math.min(next, pageCount - 1)));
  };
  const search = (value: string) => {
    setExpanded(null);
    setPage(0);
    setQuery(value);
  };

  /**
   * Keep the table's height once a full page has been seen.
   *
   * The last page is short (243 pairs leave three on page 25) and so is a search
   * result, and everything below the table used to slide up to meet it. Blank
   * filler rows were the obvious fix and the wrong one: rows are not all the
   * same height, so a fixed row height overshot by ~100px. Measuring a real full
   * page instead is exact in both layouts, whatever the row contents.
   *
   * Only measured with every row collapsed -- an open row adds its breakdown
   * panel, which is not the height we want to hold.
   */
  const rowsRef = useRef<HTMLDivElement>(null);
  const [fullPageHeight, setFullPageHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = rowsRef.current;
    if (expanded === null && visible.length === PAGE_SIZE && el) {
      // Measured with the held height lifted. Measuring an element that still
      // carried the last hold could only ever return that hold or more, so on
      // a phone "Show all 10" then "Show fewer" kept ten cards' height under
      // five cards -- a screen of empty space above the next section.
      const held = el.style.minHeight;
      el.style.minHeight = "";
      const height = el.getBoundingClientRect().height;
      el.style.minHeight = held;
      setFullPageHeight(height);
    }
    // `fullPageHeight` is here so a hold released by a resize is measured
    // again at the new width straight away. It cannot loop: the measurement is
    // taken without the hold, so a second pass sets the same number and React
    // skips the render.
  }, [expanded, visible.length, oiFilter, showAllMobile, needle, fullPageHeight]);
  useEffect(() => {
    // A new width reflows every card (rotation, a resized window), so the held
    // height no longer describes a page; drop it rather than keep a stale one.
    const release = () => setFullPageHeight(null);
    window.addEventListener("resize", release);
    return () => window.removeEventListener("resize", release);
  }, []);
  useLayoutEffect(() => {
    if (anchorTop.current === null) return;
    const next = filterRowRef.current?.getBoundingClientRect().top;
    if (next !== undefined) window.scrollBy(0, next - anchorTop.current);
    anchorTop.current = null;
  }, [oiFilter]);

  if (!data || !best) {
    return <div className="pf-skeleton mt-5 h-80 rounded-none border border-border bg-surface-1" />;
  }
  // Eligibility only means something while a competition is running — once it
  // ends the flag would claim a benefit that no longer exists.
  const showEligible = data.competition.active;
  const bestOrders = best.entryOrders && best.exitOrders ? { entry: best.entryOrders, exit: best.exitOrders } : orders(best.firstLimitSide);
  // A range is shown only when it came from more than one hourly observation.
  // A single value is a current hourly snapshot, not a fake "$x–$x 24h range".
  // This is deliberately data-driven: same-venue and cross-venue calculators
  // share the exact same presentation and differ only in available data.
  // The API states the basis; the range check only covers an older response
  // that predates the field. Either way this is decided by the DATA, never by
  // which protocol was opened -- one calculator, one presentation.
  const hasCostHistory = data.costBasis
    ? data.costBasis === "24h-median"
    : best.costRangeLowUsd !== best.costRangeHighUsd;
  const hold = recommendedHold(homeSlug, locale);
  const bestRuleLabel = bestRule === "medium-tradfi"
    ? tr(locale, "Cheapest medium-OI TradFi pair", "Самая дешёвая TradFi-пара со средним OI")
    : bestRule === "medium"
      ? tr(locale, "Cheapest medium-OI pair", "Самая дешёвая пара со средним OI")
      : bestRule === "tradfi"
        ? tr(locale, "Cheapest TradFi pair", "Самая дешёвая TradFi-пара")
        : tr(locale, "Cheapest eligible pair", "Самая дешёвая подходящая пара");
  return (
    <>
      <StaleDataNotice data={data} />

      {/* recommended route */}
      <div className="pf-rise mt-5 overflow-hidden rounded-none border border-accent/30" style={{ background: "linear-gradient(150deg, color-mix(in srgb, var(--accent) 11%, transparent), var(--surface-1) 62%)" }}>
        <div className="flex flex-wrap items-center gap-2.5 border-b border-border px-6 py-4">
            <div className="shrink-0 font-mono-num text-[11px] uppercase tracking-[0.12em] text-accent">{tr(locale, "Recommended route", "Рекомендованный маршрут")}</div>
            {best.spreadRisk ? <SpreadRiskBadge risk={best.spreadRisk} /> : null}
            {/* The plated pair says what kind of market it is, so the reader
                need not find its row in the table below to learn whether the
                route they are handed is a stock or a token.

                There were two pills here: one shown only on phones that printed
                "TradFi" for EVERY pair regardless of eligibility, and one shown
                only from `sm` up that checked the flag. A phone was told gold
                and Dogecoin were both TradFi. One badge now, one answer, and it
                is the instrument's real class. */}
            <AssetClassBadge assetClass={best.assetClass} locale={locale} />
            {isSwap(best.pair) ? <SwapBadge locale={locale} withTip /> : null}
            <ClosedBadge pair={best} />
            {showEligible && best.competitionEligible && (
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-none border border-positive/30 bg-positive/10 px-2.5 py-1 text-[11px] font-semibold text-positive">
                <span className="h-[5px] w-[5px] rounded-full bg-positive" />
                {tr(locale, "Competition eligible", "Eligible для конкурса")}
              </span>
            )}
        </div>
        <div className="grid lg:grid-cols-[1fr_400px]">
          <div className="px-6 py-6">
            <div className="flex flex-wrap items-center gap-3.5">
              <div className="font-mono-num text-[40px] font-medium tracking-[-0.01em] text-text-primary">{displayPair(best.pair)}</div>
              {/* Set like the spread-risk badge beside it: same size, same
                  weight, same face. It was the same 11px, but in the CONDENSED
                  cut at normal weight, which reads a size smaller than its
                  neighbour -- two badges on one row disagreeing about how big a
                  badge is. The condensed cut is for figures; this is a phrase. */}
              <span className="rounded-none border border-accent/35 bg-accent/[0.09] px-3 py-1.5 text-[13px] font-semibold text-accent">{bestRuleLabel}</span>
            </div>
            <div className="my-4 overflow-hidden rounded-none border border-border lg:hidden" style={{ background: "linear-gradient(180deg, #10162a, #0a0e18)" }}>
              <RecommendedRouteDiagram longName={legsOf(best).longName} shortName={legsOf(best).shortName} />
            </div>
            <div className="grid grid-cols-2 gap-3 pt-5">
              <div className="flex flex-col gap-2.5 rounded-none border border-positive/25 p-4" style={{ background: "color-mix(in srgb, var(--positive) 6%, transparent)" }}>
                <div className="font-mono-num text-[10px] tracking-[0.14em] text-positive">LONG</div>
                <div className="flex items-center gap-2.5">
                  <ProtocolMark slug={legsOf(best).longSlug} name={legsOf(best).longName} size={26} radius={0} />
                  <div className="text-[16px] font-semibold text-text-primary">{legsOf(best).longName}</div>
                </div>
                <LegTicker ticker={tickerOn(best, legsOf(best).longSlug)} />
                <div className="text-[12px] font-medium text-text-muted">{bestOrders.entry.split(" / ")[0]} {tr(locale, "in", "вход")} · {bestOrders.exit.split(" / ")[0]} {tr(locale, "out", "выход")}</div>
              </div>
              <div className="flex flex-col gap-2.5 rounded-none border border-negative/25 p-4" style={{ background: "color-mix(in srgb, var(--negative) 6%, transparent)" }}>
                <div className="font-mono-num text-[10px] tracking-[0.14em] text-negative">SHORT</div>
                <div className="flex items-center gap-2.5">
                  <ProtocolMark slug={legsOf(best).shortSlug} name={legsOf(best).shortName} size={26} radius={0} />
                  <div className="text-[16px] font-semibold text-text-primary">{legsOf(best).shortName}</div>
                </div>
                <LegTicker ticker={tickerOn(best, legsOf(best).shortSlug)} />
                <div className="text-[12px] font-medium text-text-muted">{bestOrders.entry.split(" / ")[1]} {tr(locale, "in", "вход")} · {bestOrders.exit.split(" / ")[1]} {tr(locale, "out", "выход")}</div>
              </div>
            </div>
            {/* The last two tiles (estimated cost, 24h range) get the wider
                columns: in a monospace face "$0.68–$0.72" is wider than an
                equal sixth, and the range broke onto two lines at the dash. */}
            <div className="grid grid-cols-2 gap-3 pt-4 lg:grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,1.15fr)_minmax(0,1.45fr)]">
              {headlineTiles(locale, data, best, hold, hasCostHistory).map(([k, v, cls, tip]) => (
                <div key={k} className="flex flex-col justify-between gap-1.5">
                  {/* Values share one baseline: a label that wraps to two
                      lines ("Volume per account") no longer pushes its figure
                      below its neighbours'. No nowrap on the label: at six columns "Estimated cost ·
                      24h median" overflowed its cell and printed on top of the
                      next label. The VALUE never wraps -- a figure split in
                      two reads as two figures. */}
                  <div className="flex items-center gap-1.5 text-[11px] leading-[1.35] text-text-muted">
                    {k}
                    {tip ? <InfoTip text={tip} /> : null}
                  </div>
                  {/* Only a FIGURE is kept on one line. Without cost history the
                      last tile names its source in words ("latest hourly
                      snapshot"), and a nowrap sentence ran out of the panel
                      over the route model. */}
                  <div className={`${/^[$\d]/.test(v) ? "whitespace-nowrap text-[17px]" : "text-[14px] leading-snug"} font-medium ${cls}`}>{v}</div>
                </div>
              ))}
            </div>
            {/* Itemised exactly like an expanded table row, so checking the
                headline recommendation never requires opening another panel. */}
            <div className="grid grid-cols-2 gap-2.5 pt-4 sm:grid-cols-4">
              <CostTile label={tr(locale, "Spread", "Спред")} value={best.spreadCostUsd} />
              <CostTile label={tr(locale, "Slippage", "Проскальзывание")} value={best.slippageCostUsd} />
              <CostTile
                label={tr(locale, "Funding", "Фандинг")}
                value={isSwap(best.pair) ? null : best.fundingUsd ?? 0}
                tip={isSwap(best.pair) ? swapFundingTip(locale) : fundingTip(locale)}
                signed
              />
              <CostTile
                label={tr(locale, "Fees", "Комиссии")}
                value={best.feeCostUsd ?? 0}
                note={feeBpsLabel(best.feeCostUsd, data?.accountVolumeUsd)}
                tip={(best.feeCostUsd ?? 0) > 0 ? feeTip(locale, data) : undefined}
              />
            </div>
            <div className="mt-5 rounded-xl px-3.5 py-3 text-[13px] leading-[1.6] text-text-muted" style={{ background: "color-mix(in srgb, var(--text-primary) 4%, transparent)" }}>
              {tr(
                locale,
                "Execution cost includes fees, spread and quote impact. Funding is shown separately for a 12-hour hold and does not change the route ranking.",
                "Стоимость исполнения включает комиссии, спред и impact. Funding показан отдельно за 12 часов и не влияет на ранжирование маршрута.",
              )}
            </div>
          </div>
          {/* The route drawing, carrying its own figures. This very comment used
              to call it decorative, and it was: a constant arc, a pair name, and
              nothing a reader could act on. It now prints the cycle cost at the
              altitude the track flies, the route's own 24-hour cost band, and
              what each leg opens with -- and the altitude itself is bound to
              where this cost sits inside that band, so the shape says "cheap for
              today" or "dear for today" before any number is read.

              Phones still skip it: the same figures are already stacked in the
              panel beside it, and a WebGL scene is a poor use of their battery
              to repeat them. */}
          <div className="hidden border-t border-border bg-surface-1 lg:block lg:border-l lg:border-t-0">
            <RouteMap
              mode="result"
              pair={displayPair(best.pair)}
              longLabel={legsOf(best).longName}
              shortLabel={legsOf(best).shortName}
              height={360}
              costLabel={formatUsd(best.cycleCostUsd)}
              // A 24h range exists only once there is 24h of history; a
              // protocol collected for an hour printed "24H $4.75-$4.75".
              rangeLabel={hasCostHistory ? `24H ${formatUsd(best.costRangeLowUsd)}-${formatUsd(best.costRangeHighUsd)}` : undefined}
              longOrders={orders(best.firstLimitSide).entry.split(" / ")[0]}
              shortOrders={orders(best.firstLimitSide).entry.split(" / ")[1]}
              costFraction={costFractionOf(best)}
            />
          </div>
        </div>
      </div>

      {/* 10 cheapest pairs */}
      <div className="pt-11">
        {/* Side by side only from `xl`: below it the four controls and the
            title do not fit one line, and squeezing them broke "High OI" and
            the title in two. */}
        <div className="flex flex-col items-start gap-2.5 pb-4 xl:flex-row xl:items-end xl:justify-between xl:gap-6">
          <div className="flex shrink-0 flex-col items-start gap-2">
            <h2 className="flex items-center gap-2 whitespace-nowrap text-[22px] font-bold tracking-[-0.018em] text-text-primary">
              {needle !== ""
                ? tr(
                    locale,
                    `${matches.length} ${pluralEn(matches.length, "match", "matches")}`,
                    `${matches.length} ${pluralRu(matches.length, "совпадение", "совпадения", "совпадений")}`,
                  )
                : filterLabels.length > 0
                  ? /* "Eligible" is a claim about the whole answer -- these
                       markets cleared the volume and open-interest floors. The
                       same word over a filtered number would say only nine
                       markets qualified, when nine is how many of the
                       qualifying markets are commodities. */
                    filterLabels.length <= 2
                    ? `${matches.length} · ${filterLabels.join(", ")}`
                    : tr(
                        locale,
                        `${matches.length} ${pluralEn(matches.length, "pair", "pairs")} · ${activeClasses.length} markets${swapsOnly ? " · Swaps" : ""}`,
                        `${matches.length} ${pluralRu(matches.length, "пара", "пары", "пар")} · ${activeClasses.length} рынка${swapsOnly ? " · Свопы" : ""}`,
                      )
                  : oiFilter === "all"
                    ? tr(
                        locale,
                        `${matches.length} eligible ${pluralEn(matches.length, "pair", "pairs")}`,
                        `${matches.length} ${pluralRu(matches.length, "подходящая пара", "подходящие пары", "подходящих пар")}`,
                      )
                    : tr(
                        locale,
                        `${matches.length} cheapest ${pluralEn(matches.length, "pair", "pairs")}`,
                        `${matches.length} ${pluralRu(matches.length, "самая дешёвая пара", "самые дешёвые пары", "самых дешёвых пар")}`,
                      )}
              <InfoTip text={eligibilityTip(locale, data, homeName)} />
            </h2>
            <div className="font-mono-num text-[12px] text-text-dim">{tr(locale, "Market data updated", "Данные обновлены")} {formatUtcDateTime(data.asOf)}</div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 xl:flex-nowrap">
            {setClassFilters && (
              <MarketFilterMenu
                locale={locale}
                options={marketOptions}
                selected={classFilters}
                onChange={(next) => {
                  setExpanded(null);
                  setShowAllMobile(false);
                  setPage(0);
                  setClassFilters(next);
                }}
              />
            )}
            {setSwapsOnly && offersSwaps && (
              // The trading-hours tip sits beside the toggle, not inside it:
              // it is the one place the swap set is chosen as a whole.
              <span className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-pressed={swapsOnly}
                  disabled={swapCount === 0 && !swapsOnly}
                  title={swapCount === 0 ? tr(locale, "No swaps in this answer", "В этом ответе нет свопов") : undefined}
                  onClick={() => {
                    setExpanded(null);
                    setShowAllMobile(false);
                    setPage(0);
                    setSwapsOnly(!swapsOnly);
                  }}
                  className={`pf-transition flex h-[34px] items-center gap-2 whitespace-nowrap rounded-none border px-3 text-[13px] font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${swapsOnly ? "border-accent bg-accent/10 text-accent" : "border-border bg-bg text-text-muted hover:text-text-primary"}`}
                >
                  {tr(locale, "Only swaps", "Только свопы")}
                  <span className="font-mono-num opacity-70">{swapCount}</span>
                </button>
                <InfoTip text={swapHoursTip(locale)} />
              </span>
            )}
            {/* The shell shows the focus state, so the input suppresses its own
                inset ring (see .pf-inline-input in globals.css). */}
            <label className="pf-transition flex h-[34px] items-center gap-2 rounded-none border border-border bg-bg px-3 focus-within:border-accent/50">
              <span aria-hidden className="font-mono-num text-[12px] text-text-dim">⌕</span>
              <input
                type="search"
                value={query}
                onChange={(event) => search(event.target.value)}
                placeholder={tr(locale, "Find ticker", "Поиск тикера")}
                aria-label={tr(locale, "Find a pair by ticker", "Найти пару по тикеру")}
                className="pf-inline-input w-[104px] bg-transparent text-[12px] font-medium text-text-primary placeholder:text-text-dim focus:outline-none"
              />
            </label>
            {grouped && (
              <div ref={filterRowRef} className="flex gap-0.5 rounded-none border border-border bg-bg p-[3px]">
                {(["all", "high", "medium", "low"] as BandKey[]).map((k) => {
                  // A band the answer has no pairs in is DISABLED rather than
                  // dropped: the row keeps its width, so it cannot reflow
                  // between two scans, and the reader can see that the band
                  // exists and is empty. Clicking it used to blank the table --
                  // on the cross-protocol card, the whole block including these
                  // tabs, with no way back.
                  const available = bandHasPairs(data.bands, k);
                  return (
                    <button
                      key={k}
                      type="button"
                      disabled={!available}
                      aria-disabled={!available}
                      title={available ? undefined : tr(locale, "No pairs in this open-interest band", "В этой полосе открытого интереса нет пар")}
                      onClick={() => changeFilter(k)}
                      className={`pf-transition whitespace-nowrap rounded-none px-3 py-1.5 text-[13px] font-semibold disabled:cursor-not-allowed disabled:opacity-35 ${oiFilter === k ? "bg-text-primary/10 text-text-primary" : "text-text-muted hover:text-text-primary"}`}
                    >
                      {k === "all" ? tr(locale, "All", "Все") : k === "high" ? "High OI" : k === "medium" ? "Medium OI" : "Low OI"}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="lg:overflow-x-auto">
          <div
            ref={rowsRef}
            className="space-y-2.5 lg:min-w-[900px]"
            // Holds the height of a full page so a short one does not pull the
            // rest of the page upward. Dropped while a row is expanded, which
            // legitimately makes the table taller.
            style={expanded === null && fullPageHeight !== null ? { minHeight: fullPageHeight } : undefined}
          >
            {/* Column headers belong to the wide table only. */}
            <div className={`hidden lg:grid ${GRID} items-center gap-3 rounded-xl border border-border bg-surface-1 px-[18px] py-3.5 text-[12px] font-medium text-text-muted`}>
              <div>#</div>
              <div>{tr(locale, "Pair", "Пара")}</div>
              {/* Both figures belong to ONE book, and on a cross route two
                  venues are on screen -- so the column says whose they are. */}
              <SortHeader label={tr(locale, "24h volume", "Объём 24ч")} column="volume" sort={sort} onSort={sortBy} note={bookNote} />
              <SortHeader label={tr(locale, "Open interest", "Открытый интерес")} column="oi" sort={sort} onSort={sortBy} note={bookNote} />
              <div>{tr(locale, "Long", "Лонг")}</div>
              <div>{tr(locale, "Short", "Шорт")}</div>
              <SortHeader label={tr(locale, "Cycle cost", "Стоимость цикла")} column="cost" sort={sort} onSort={sortBy} align="right" />
              <div />
            </div>
            {visible.map((p, index) => {
              // Numbering continues across pages: page 2 starts at 11, not 1.
              const i = safePage * PAGE_SIZE + index;
              const o = p.entryOrders && p.exitOrders ? { entry: p.entryOrders, exit: p.exitOrders } : orders(p.firstLimitSide);
              const open = expanded === p.pair;
              return (
                <div key={p.pair} className={`overflow-hidden rounded-none border border-border bg-bg ${index >= 5 && !showAllMobile ? "hidden lg:block" : ""}`}>
                  <button
                    type="button"
                    onClick={() => setExpanded(open ? null : p.pair)}
                    aria-expanded={open}
                    className={`pf-transition w-full text-left hover:bg-surface-1 ${open ? "bg-surface-1" : ""}`}
                  >
                    {/* Wide layout: one row per pair. */}
                    <div className={`hidden lg:grid ${GRID} items-center gap-3 px-[18px] py-3.5`}>
                      <div className="font-mono-num text-[13px] text-text-dim">{String(i + 1).padStart(2, "0")}</div>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono-num text-[16px] font-medium text-text-primary">{displayPair(p.pair)}</span>
                        {p.spreadRisk && p.spreadRisk !== "unknown" ? <span title={spreadRiskLabel(locale, p.spreadRisk)} className={`h-1.5 w-1.5 shrink-0 rounded-full ${SPREAD_RISK_DOT[p.spreadRisk]}`} /> : null}
                        <AssetClassBadge assetClass={p.assetClass} locale={locale} />
                        {isSwap(p.pair) ? <SwapBadge locale={locale} /> : null}
                        <ClosedBadge pair={p} compact />
                        {showEligible && p.competitionEligible && (
                          <span title="Competition eligible" className="rounded-sm border border-accent/40 px-1.5 py-0.5 font-mono-num text-[10px] text-accent">CE</span>
                        )}
                      </div>
                      <div className="font-mono-num text-[13px] text-text-muted">{volumeOf(p) === null ? "—" : compactUsd(volumeOf(p)!)}</div>
                      <div className="font-mono-num text-[13px] text-text-muted">{compactUsd(p.openInterestUsd)}</div>
                      {/* Each venue's own ticker under its name, on every row and
                          in the expanded card alike: Variational's SPY route is
                          "US500" there, and the row's name alone would not find it. */}
                      {[legsOf(p).longSlug, legsOf(p).shortSlug].map((slug, leg) => (
                        <div key={leg} className="flex min-w-0 items-center gap-2">
                          <ProtocolMark slug={slug} name={leg === 0 ? legsOf(p).longName : legsOf(p).shortName} size={22} radius={0} />
                          <span className="flex min-w-0 flex-col leading-tight">
                            <span className="text-[13px] text-text-primary">{leg === 0 ? legsOf(p).longName : legsOf(p).shortName}</span>
                            {tickerOn(p, slug) ? (
                              <span className="truncate font-mono-num text-[11px] text-text-dim">{tickerOn(p, slug)}</span>
                            ) : null}
                          </span>
                        </div>
                      ))}
                      <div className={`text-right font-mono-num text-[16px] ${p.cycleCostUsd === cheapestCostUsd ? "text-positive" : "text-text-primary"}`}>{formatUsd(p.cycleCostUsd)}</div>
                      <div className="text-right text-[11px] text-text-dim">{open ? "▲" : "▼"}</div>
                    </div>

                    {/* Phone layout: a two-line card, no sideways scrolling. */}
                    <div className="flex flex-col gap-1 px-4 py-3 lg:hidden">
                      <div className="flex items-center gap-2">
                        <span className="font-mono-num text-[12px] text-text-dim">{String(i + 1).padStart(2, "0")}</span>
                        <span className="font-mono-num text-[16px] font-medium text-text-primary">{displayPair(p.pair)}</span>
                        {p.spreadRisk && p.spreadRisk !== "unknown" ? <span title={spreadRiskLabel(locale, p.spreadRisk)} className={`h-1.5 w-1.5 shrink-0 rounded-full ${SPREAD_RISK_DOT[p.spreadRisk]}`} /> : null}
                        <AssetClassBadge assetClass={p.assetClass} locale={locale} />
                        {isSwap(p.pair) ? <SwapBadge locale={locale} /> : null}
                        <ClosedBadge pair={p} compact />
                        {showEligible && p.competitionEligible && (
                          <span className="rounded-sm border border-accent/40 px-1.5 py-0.5 font-mono-num text-[10px] text-accent">CE</span>
                        )}
                        <span className={`ml-auto font-mono-num text-[16px] ${p.cycleCostUsd === cheapestCostUsd ? "text-positive" : "text-text-primary"}`}>{formatUsd(p.cycleCostUsd)}</span>
                        <span className="text-[11px] text-text-dim">{open ? "▲" : "▼"}</span>
                      </div>
                      <div className="flex min-w-0 items-center gap-1.5 pl-[26px] font-mono-num text-[10px] text-text-muted">
                        {/* The long leg is chosen per pair by funding, so it is
                            not always the page's own protocol -- this line used to
                            print the page's name as L on every card. */}
                        <span className="truncate">L {legsOf(p).longName}{tickerOn(p, legsOf(p).longSlug) ? ` (${tickerOn(p, legsOf(p).longSlug)})` : ""}</span>
                        <span className="text-text-dim">·</span>
                        <span className="truncate">S {legsOf(p).shortName}{tickerOn(p, legsOf(p).shortSlug) ? ` (${tickerOn(p, legsOf(p).shortSlug)})` : ""}</span>
                        <span className="ml-auto shrink-0">OI {compactUsd(p.openInterestUsd)}</span>
                      </div>
                    </div>
                  </button>
                  {open && (
                    <div className="border-t border-border px-[18px] py-4" style={{ background: "color-mix(in srgb, var(--bg) 60%, transparent)" }}>
                      <div className="flex flex-wrap items-center gap-2 pb-3.5">
                        {/* Out of the row's button here, so a swap can carry its
                            trading-hours tip where the route is read in full. */}
                        {isSwap(p.pair) ? <SwapBadge locale={locale} withTip /> : null}
                        {p.spreadRisk ? <SpreadRiskBadge risk={p.spreadRisk} /> : null}
                        {showEligible && p.competitionEligible && (
                          <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-none border border-positive/30 bg-positive/10 px-2.5 py-1 text-[11px] font-semibold text-positive">
                            <span className="h-[5px] w-[5px] rounded-full bg-positive" />
                            {tr(locale, "Competition eligible", "Eligible для конкурса")}
                          </span>
                        )}
                      </div>
                      {/* LONG / SHORT legs (compact recommended-route view, no 3D) */}
                      <div className="grid grid-cols-2 gap-3">
                        <div className="flex flex-col gap-2 rounded-none border border-positive/25 p-3.5" style={{ background: "color-mix(in srgb, var(--positive) 6%, transparent)" }}>
                          <div className="font-mono-num text-[10px] tracking-[0.14em] text-positive">LONG</div>
                          <div className="flex items-center gap-2">
                            <ProtocolMark slug={legsOf(p).longSlug} name={legsOf(p).longName} size={22} radius={0} />
                            <span className="text-[15px] font-semibold text-text-primary">{legsOf(p).longName}</span>
                          </div>
                          <LegTicker ticker={tickerOn(p, legsOf(p).longSlug)} compact />
                          <div className="text-[11px] font-medium text-text-muted">{o.entry.split(" / ")[0]} {tr(locale, "in", "вход")} · {o.exit.split(" / ")[0]} {tr(locale, "out", "выход")}</div>
                        </div>
                        <div className="flex flex-col gap-2 rounded-none border border-negative/25 p-3.5" style={{ background: "color-mix(in srgb, var(--negative) 6%, transparent)" }}>
                          <div className="font-mono-num text-[10px] tracking-[0.14em] text-negative">SHORT</div>
                          <div className="flex items-center gap-2">
                            <ProtocolMark slug={legsOf(p).shortSlug} name={legsOf(p).shortName} size={22} radius={0} />
                            <span className="text-[15px] font-semibold text-text-primary">{legsOf(p).shortName}</span>
                          </div>
                          <LegTicker ticker={tickerOn(p, legsOf(p).shortSlug)} compact />
                          <div className="text-[11px] font-medium text-text-muted">{o.entry.split(" / ")[1]} {tr(locale, "in", "вход")} · {o.exit.split(" / ")[1]} {tr(locale, "out", "выход")}</div>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-3 py-4 lg:grid-cols-6">
                        {headlineTiles(locale, data, p, hold, hasCostHistory).map(([k, v, cls, tip]) => (
                          <div key={k} className="flex flex-col gap-1">
                            <div className="flex items-center gap-1.5 text-[11px] text-text-muted">
                              {k}
                              {tip ? <InfoTip text={tip} /> : null}
                            </div>
                            <div className={`${/^[$\d]/.test(v) ? "whitespace-nowrap text-[15px]" : "text-[13px] leading-snug"} font-medium ${cls}`}>{v}</div>
                          </div>
                        ))}
                      </div>
                      <div className="pb-3 text-[11px] uppercase tracking-[0.1em] text-text-dim">{tr(locale, "Cost breakdown", "Разбор стоимости")} · {displayPair(p.pair)}</div>
                      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                        {(
                          [
                            // Real values, not placeholders: on a same-venue
                            // Variational route funding nets to zero and fees
                            // are 0%, but on TxFlow and on cross routes both
                            // are a large part of the total.
                            [tr(locale, "Spread", "Спред"), p.spreadCostUsd, undefined],
                            [tr(locale, "Slippage", "Проскальзывание"), p.slippageCostUsd, undefined],
                            [
                              tr(locale, "Funding", "Фандинг"),
                              // Same-protocol routes hold an equal long and
                              // short on one book, so funding is a measured
                              // zero; cross routes retain their signed value.
                              // A swap has no published funding at all, so it
                              // reads "n/a" rather than a measured $0.00.
                              isSwap(p.pair) ? null : p.fundingUsd ?? 0,
                              // The tip travels with the tile into the row: the
                              // "shown separately" note under the headline route
                              // is out of sight once a reader opens a row.
                              isSwap(p.pair) ? swapFundingTip(locale) : fundingTip(locale),
                            ],
                            [
                              tr(locale, "Fees", "Комиссии"),
                              p.feeCostUsd ?? 0,
                              (p.feeCostUsd ?? 0) > 0 ? feeTip(locale, data) : undefined,
                              feeBpsLabel(p.feeCostUsd, data?.accountVolumeUsd),
                            ],
                          ] as [string, number | null, string | undefined, string | undefined][]
                        ).map(([k, v, tip, note]) => (
                          <CostTile key={k} label={k} value={v} tip={tip} note={note} signed={k.startsWith(tr(locale, "Funding", "Фандинг"))} />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            {visible.length > 5 && (
              <button
                type="button"
                onClick={() => {
                  if (showAllMobile) setExpanded(null);
                  setShowAllMobile((value) => !value);
                }}
                className="pf-transition flex h-12 w-full items-center justify-center rounded-xl border border-border text-[14px] font-semibold text-text-primary hover:border-accent/50 hover:bg-surface-1 lg:hidden"
              >
                {showAllMobile ? tr(locale, "Show fewer", "Показать меньше") : tr(locale, `Show all ${visible.length}`, `Показать все ${visible.length}`)}
              </button>
            )}


            {matches.length === 0 && (
              <div className="flex flex-col items-center gap-3 rounded-none border border-dashed border-border bg-surface-1 px-5 py-8 text-center text-[14px] text-text-muted">
                {/* Empty because of the search, or because of the filters. The
                    search sentence used to cover both, so ticking Crypto with
                    "Only swaps" printed: No eligible pair matches "". */}
                {needle !== ""
                  ? tr(
                      locale,
                      `No eligible pair matches "${query.trim()}". It may not be listed on this protocol, or nobody traded or held it in the last 24 hours.`,
                      `Ни одна подходящая пара не совпала с «${query.trim()}». Возможно, она есть на площадке, но не проходит порог ликвидности для этого размера.`,
                    )
                  : tr(locale, "No pairs match these filters.", "Под эти фильтры не подходит ни одна пара.")}
                {needle === "" && (setClassFilters || setSwapsOnly) && (
                  <button
                    type="button"
                    onClick={() => {
                      setExpanded(null);
                      setPage(0);
                      setClassFilters?.([]);
                      setSwapsOnly?.(false);
                    }}
                    className="pf-transition rounded-none border border-border px-3.5 py-2 text-[13px] font-semibold text-text-primary hover:border-accent/50"
                  >
                    {tr(locale, "Clear filters", "Сбросить фильтры")}
                  </button>
                )}
              </div>
            )}

            {pageCount > 1 && (
              <div className="flex items-center justify-between gap-3 pt-1.5">
                <button
                  type="button"
                  onClick={() => goToPage(safePage - 1)}
                  disabled={safePage === 0}
                  className="pf-transition flex items-center gap-2.5 rounded-none border border-border px-3.5 py-2 text-[13px] font-semibold text-text-primary hover:border-accent/50 hover:bg-surface-1 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {/* The glyph sits on the text baseline by default, which reads
                      as slightly low; leading-none centres it against the word. */}
                  <span aria-hidden className="text-[14px] leading-none">←</span>
                  {tr(locale, "Previous", "Назад")}
                </button>
                <div className="font-mono-num text-[12px] text-text-muted">
                  {tr(
                    locale,
                    `Page ${safePage + 1} of ${pageCount} · ${matches.length} ${pluralEn(matches.length, "pair", "pairs")}`,
                    `Страница ${safePage + 1} из ${pageCount} · ${matches.length} ${pluralRu(matches.length, "пара", "пары", "пар")}`,
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => goToPage(safePage + 1)}
                  disabled={safePage >= pageCount - 1}
                  className="pf-transition flex items-center gap-2.5 rounded-none border border-border px-3.5 py-2 text-[13px] font-semibold text-text-primary hover:border-accent/50 hover:bg-surface-1 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {tr(locale, "Next", "Вперёд")}
                  <span aria-hidden className="text-[14px] leading-none">→</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
