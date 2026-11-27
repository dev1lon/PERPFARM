import { NextResponse, type NextRequest } from "next/server";
import { publicMessage } from "@/lib/api-error";
import { snapshotCacheControl } from "@/lib/cache";
import { loadTurnoverCost } from "@/lib/turnover-cost";
import { parseTurnoverUsd } from "@/lib/turnover-volume";
import { isReadyVenue } from "@/lib/venue-status";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!isReadyVenue(slug)) {
    return NextResponse.json({ error: "Cost estimates are unavailable for this protocol." }, { status: 404 });
  }
  const volumeUsd = parseTurnoverUsd(request.nextUrl.searchParams.get("volumeUsd") ?? "");
  if (volumeUsd === null) {
    return NextResponse.json({ error: "Enter a positive USD amount with up to two decimal places." }, { status: 400 });
  }
  try {
    return NextResponse.json(await loadTurnoverCost(slug, volumeUsd), {
      headers: { "Cache-Control": snapshotCacheControl({ browser: true }) },
    });
  } catch (error) {
    return NextResponse.json({ error: publicMessage(error, "Market data is unavailable right now. Try again in a minute.") }, { status: 502 });
  }
}
