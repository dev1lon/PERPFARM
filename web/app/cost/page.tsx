import type { Metadata } from "next";
import { SiteHeaderV2 } from "@/components/v2/SiteHeaderV2";
import { TurnoverCostV2 } from "@/components/v2/TurnoverCostV2";
import { isExecutionOnlyVenue, TRUE_NORTH_EXECUTION_VENUES } from "@/lib/truenorth-execution";
import { protocolName, READY_VENUE_SLUG_LIST } from "@/lib/venue-status";

export const metadata: Metadata = {
  title: "Cost — PerpFarm",
  description: "Rank pairs by the estimated cost of reaching a target trading volume on a perp protocol.",
};

const protocols = READY_VENUE_SLUG_LIST.flatMap((slug) => {
  const name = protocolName(slug);
  return name && !isExecutionOnlyVenue(slug) ? [{ slug, name, mark: slug }] : [];
});
const executionBooks = TRUE_NORTH_EXECUTION_VENUES.map(({ slug, name }) => ({
  slug,
  name: `TrueNorth · ${name}`,
  mark: "truenorth",
}));

export default function CostPage() {
  return (
    <>
      <SiteHeaderV2 current="/cost" />
      <div className="mx-auto max-w-[1240px] px-5 pb-20 pt-6 sm:px-10 sm:pt-14">
        <h1 className="text-[38px] font-bold leading-none tracking-[-0.03em] text-text-primary sm:text-[56px]">Cost</h1>
        <p className="mt-2 max-w-[54ch] text-[15px] leading-relaxed text-text-muted sm:mt-3 sm:text-[17px]">
          Compare what it would cost to reach your trading volume on each pair.
        </p>
        <TurnoverCostV2 protocols={protocols} executionBooks={executionBooks} />
      </div>
    </>
  );
}
