"use client";

import { useEffect, useState, type FormEvent } from "react";
import { EmptyNote } from "@/components/v2/EmptyNote";
import { ProtocolMark } from "@/components/v2/ProtocolMark";
import { compactUsd, formatUsd, formatUtcDateTime } from "@/lib/format";
import type { TurnoverCost } from "@/lib/turnover-cost";
import { DEFAULT_TURNOVER_USD, MAX_TURNOVER_FILL_USD, parseTurnoverUsd } from "@/lib/turnover-volume";
import type { ReadyVenueSlug } from "@/lib/venue-status";

type ProtocolOption = { slug: ReadyVenueSlug; name: string; mark: string };
type Estimate = { slug: ReadyVenueSlug; volumeUsd: number };
type EstimateResult = { estimate: Estimate; data: TurnoverCost | null };

const PRESETS_USD = [100_000, 500_000, 1_000_000, 5_000_000];
const PAGE_SIZE = 20;
const LABEL = "block text-[13px] font-semibold leading-5 text-text-primary";
const CONTROL = "h-11 w-full border border-border bg-surface-2 text-[15px] text-text-primary sm:h-12";

const formatVolume = (amount: number) => formatUsd(amount, { decimals: Number.isInteger(amount) ? 0 : 2 });
const orderSize = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 4,
});

export function TurnoverCostV2({ protocols, executionBooks }: { protocols: ProtocolOption[]; executionBooks: ProtocolOption[] }) {
  const options = [...protocols, ...executionBooks];
  const [slug, setSlug] = useState<ReadyVenueSlug>("variational");
  const [volume, setVolume] = useState(DEFAULT_TURNOVER_USD.toLocaleString("en-US"));
  const [estimate, setEstimate] = useState<Estimate>({ slug, volumeUsd: DEFAULT_TURNOVER_USD });
  const [result, setResult] = useState<EstimateResult | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      setResult({ estimate, data: null });
      controller.abort();
    }, 20_000);

    fetch(`/api/venues/${estimate.slug}/turnover-cost?volumeUsd=${estimate.volumeUsd}`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error("Cost estimate unavailable");
        return response.json() as Promise<TurnoverCost>;
      })
      .then((data) => {
        if (!controller.signal.aborted) setResult({ estimate, data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ estimate, data: null });
      })
      .finally(() => window.clearTimeout(timeout));

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [estimate]);

  const protocol = options.find((option) => option.slug === slug);
  const estimatedProtocol = options.find((option) => option.slug === estimate.slug)?.name;
  const amount = parseTurnoverUsd(volume);
  const loading = result?.estimate !== estimate;
  const data = loading ? null : result.data;
  const query = search.trim().toLowerCase();
  const matching = data?.pairs.filter((pair) => pair.ticker.toLowerCase().includes(query) || pair.symbol.toLowerCase().includes(query)) ?? [];
  const start = page * PAGE_SIZE;
  const visible = matching.slice(start, start + PAGE_SIZE);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (amount === null) {
      setInvalid(true);
      event.currentTarget.querySelector("input")?.focus();
      return;
    }
    setVolume(amount.toLocaleString("en-US"));
    setSearch("");
    setPage(0);
    setEstimate({ slug, volumeUsd: amount });
  }

  return (
    <>
      <form onSubmit={submit} className="mt-5 border border-border bg-surface-1 p-4 sm:mt-9 sm:p-6">
        <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-[1fr_1.2fr_auto] lg:gap-5">
          <div>
            <label htmlFor="cost-protocol" className={LABEL}>Protocol</label>
            <div className="relative mt-2">
              {protocol && (
                <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 flex items-center">
                  <ProtocolMark slug={protocol.mark} name={protocol.name} size={24} radius={0} />
                </div>
              )}
              <select id="cost-protocol" value={slug} onChange={(event) => {
                const selected = options.find((option) => option.slug === event.target.value);
                if (selected) setSlug(selected.slug);
              }} className={`${CONTROL} appearance-none pl-12 pr-9`}>
                {protocols.map((option) => <option key={option.slug} value={option.slug}>{option.name}</option>)}
                <optgroup label="Broker execution books">
                  {executionBooks.map((option) => <option key={option.slug} value={option.slug}>{option.name}</option>)}
                </optgroup>
              </select>
              <span aria-hidden="true" className="pointer-events-none absolute right-4 top-1/2 size-2 -translate-y-2 rotate-45 border-b border-r border-text-muted" />
            </div>
          </div>
          <div>
            <label htmlFor="cost-volume" className={LABEL}>Total trading volume</label>
            <div className={`mt-2 flex items-center gap-3 px-3 focus-within:border-accent ${CONTROL} ${invalid ? "border-negative" : ""}`}>
              <span aria-hidden="true" className="font-mono-num text-text-muted">$</span>
              <input id="cost-volume" value={volume} onChange={(event) => { setVolume(event.target.value); setInvalid(false); }}
                inputMode="decimal" autoComplete="off" spellCheck={false} aria-invalid={invalid || undefined}
                aria-label="Total trading volume in USD"
                aria-describedby={invalid ? "cost-volume-error" : "cost-model"}
                className="pf-inline-input h-full min-w-0 flex-1 bg-transparent font-mono-num text-base" />
              <span aria-hidden="true" className="font-mono-num text-xs text-text-muted">USD</span>
            </div>
            {invalid && <p id="cost-volume-error" role="alert" className="mt-2 text-sm text-text-primary">Enter a positive USD amount with up to two decimal places.</p>}
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {PRESETS_USD.map((preset) => (
                <button key={preset} type="button" aria-pressed={amount === preset}
                  onClick={() => { setVolume(preset.toLocaleString("en-US")); setInvalid(false); }}
                  className="pf-transition min-h-9 border border-border px-2.5 font-mono-num text-xs text-text-muted hover:border-accent hover:text-text-primary aria-pressed:border-accent/50 aria-pressed:bg-accent/10 aria-pressed:text-text-primary">
                  {compactUsd(preset)}
                </button>
              ))}
            </div>
          </div>
          <button type="submit" disabled={loading && slug === estimate.slug && amount === estimate.volumeUsd}
            className="h-11 bg-accent px-7 text-[14px] font-bold text-bg hover:bg-accent-hover disabled:opacity-65 sm:col-span-2 sm:h-12 lg:col-span-1 lg:mt-7">
            {loading && slug === estimate.slug && amount === estimate.volumeUsd ? "Calculating…" : "Calculate cost"}
          </button>
        </div>
        <details className="mt-3 max-w-[75ch] text-[13px] leading-relaxed text-text-muted">
          <summary id="cost-model" className="w-fit cursor-pointer hover:text-text-primary">
            Four hedge fills · Up to {formatVolume(MAX_TURNOVER_FILL_USD)} per order
          </summary>
          <p className="mt-2">
            Volume includes two maker and two taker fills per cycle. The estimate assumes liquidity replenishes between cycles. Funding is excluded.
          </p>
        </details>
      </form>

      <section aria-labelledby="cost-results" className="mt-6 sm:mt-10">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3 sm:mb-4">
          <div>
            <h2 id="cost-results" className="text-[22px] font-bold tracking-[-0.018em] text-text-primary">Cost by pair</h2>
            <p className="mt-1 text-[13px] text-text-muted">
              {estimatedProtocol} · <span className="font-mono-num text-text-primary">{formatVolume(estimate.volumeUsd)}</span> turnover
            </p>
          </div>
          {data && data.pairs.length > 0 && (
            <input type="search" aria-label="Search pairs" placeholder="Search pairs…" value={search}
              onChange={(event) => { setSearch(event.target.value); setPage(0); }}
              className="h-10 w-full border border-border bg-surface-1 px-3 text-sm text-text-primary placeholder:text-text-muted sm:w-52" />
          )}
        </div>
        <div role="status" className="sr-only">
          {loading ? "Calculating pair costs." : data && `${data.pairs.length} pairs priced.`}
        </div>
        <div aria-busy={loading} className="border border-border bg-surface-1">
          {loading ? (
            <EmptyNote className="min-h-44">Estimating costs from saved market snapshots…</EmptyNote>
          ) : !data ? (
            <div className="flex min-h-44 flex-col items-center justify-center gap-3 p-4 text-center">
              <p role="alert" className="text-sm text-text-muted">Market data is unavailable right now.</p>
              <button type="button" onClick={() => setEstimate({ ...estimate })} className="min-h-9 border border-border px-3 text-sm font-semibold text-text-primary hover:border-accent">Try again</button>
            </div>
          ) : data.pairs.length === 0 ? (
            <EmptyNote className="min-h-44">No pairs have enough recent quote data for this order size.</EmptyNote>
          ) : (
            <>
              {!data.fresh && <p className="border-b border-border bg-warning/10 px-4 py-3 text-sm text-text-primary">Market snapshots are over three hours old. Costs may have changed.</p>}
              <table className="w-full table-fixed text-sm">
                <caption className="sr-only">Estimated execution costs in USD, highest to lowest</caption>
                <thead className="bg-surface-2 text-xs font-semibold text-text-muted">
                  <tr>
                    <th scope="col" className="w-[45%] px-4 py-3 text-left md:w-[28%] sm:px-6">Pair</th>
                    <th scope="col" className="hidden px-3 py-3 text-right md:table-cell">Fees</th>
                    <th scope="col" className="hidden px-3 py-3 text-right md:table-cell">Spread</th>
                    <th scope="col" className="hidden px-3 py-3 text-right md:table-cell">Slippage</th>
                    <th scope="col" aria-sort="descending" className="px-4 py-3 text-right sm:px-6 md:w-[24%]">
                      <span className="inline-flex items-center gap-2">
                        Estimated cost
                        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
                          <path d="M6 1v9M2.5 6.5 6 10l3.5-3.5" />
                        </svg>
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((pair) => (
                    <tr key={pair.symbol} className="border-t border-border align-middle hover:bg-surface-2/50">
                      <th scope="row" className="px-4 py-3 text-left font-semibold text-text-primary sm:px-6">
                        <span className="block break-words">{pair.ticker}</span>
                        {pair.olderQuote && <span className="block text-xs font-normal text-text-muted">Older quote</span>}
                      </th>
                      {[pair.feesUsd, pair.spreadUsd, pair.slippageUsd].map((value, index) => (
                        <td key={index} className="hidden break-words px-3 py-3 text-right font-mono-num text-text-muted md:table-cell">{formatUsd(value)}</td>
                      ))}
                      <td className="break-words px-4 py-3 text-right sm:px-6">
                        <span className="font-mono-num text-base font-medium text-text-primary">{formatUsd(pair.totalUsd)}</span>
                        {pair.observations === 1 && <span className="block text-xs text-text-muted">Single snapshot</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {visible.length === 0 && <EmptyNote className="min-h-28">No pairs match your search.</EmptyNote>}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 text-[13px] text-text-muted sm:px-6">
                <span aria-live="polite">{matching.length === 0 ? "0 pairs" : `${start + 1}–${start + visible.length} of ${matching.length} pairs`}</span>
                {matching.length > PAGE_SIZE && (
                  <div className="flex gap-2">
                    <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}
                      className="min-h-8 border border-border px-2.5 font-semibold text-text-primary hover:border-accent disabled:opacity-40">Previous</button>
                    <button type="button" disabled={start + PAGE_SIZE >= matching.length} onClick={() => setPage(page + 1)}
                      className="min-h-8 border border-border px-2.5 font-semibold text-text-primary hover:border-accent disabled:opacity-40">Next</button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
        {data?.asOf && (
          <p className="mt-3 text-xs leading-relaxed text-text-muted">
            {orderSize.format(data.fillUsd)} per order · 24h median where available · Latest priced quote {formatUtcDateTime(data.asOf)}
          </p>
        )}
      </section>
    </>
  );
}
