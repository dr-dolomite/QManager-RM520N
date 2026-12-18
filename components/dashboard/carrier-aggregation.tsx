// Carrier-aggregation card: a proportional bar of the active carriers and one tile per carrier.

"use client";

import * as React from "react";
import { useTranslation } from "react-i18next";

import { Badge } from "@/components/ui/badge";
import { MaterialSymbol } from "@/components/ui/material-symbol";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { SwapLabel } from "@/components/ui/swap-label";
import { TickingValue } from "@/components/ui/ticking-value";
import { TickGroup } from "@/components/ui/tick-group";
import { DUR } from "@/lib/motion";
import { cn } from "@/lib/utils";
import type { CarrierComponent, NetworkType } from "@/types/modem-status";
import {
  computeSegmentShares,
  isLeadRole,
  reconcileCarriers,
  releasedForMs,
  rsrpToPercent,
  summarise,
  type CarrierRole,
  type ResolvedCarrier,
} from "@/lib/carrier-aggregation";

import { CARD_DESC, CARD_TITLE, CA_SHELL } from "./shapes";

interface CarrierAggregationProps {
  carriers: CarrierComponent[];
  networkType: NetworkType;
  isLoading: boolean;
  /** True when the dashboard has stopped trusting its own data. The release
   *  clock must not run on snapshots the app is already disowning. */
  isStale: boolean;
  /**
   * Browser wall-clock ms at which the snapshot behind `carriers` arrived, from
   * `useModemStatus`: the release clock. A prop, not a render-time `Date.now()` (see
   * the reconcile call). `null` before the first snapshot lands.
   */
  receivedAtMs: number | null;
}

/**
 * Tone per carrier. Hue carries the radio family (blue = NR, violet = LTE);
 * fill strength carries primacy (strong tone leads its leg, container tone is
 * secondary). A released carrier drops to a neutral surface step and keeps its
 * place, so a drop reads as a gap rather than a redraw.
 */
function segmentTone(c: ResolvedCarrier): string {
  if (c.released) return "bg-surface-container-high text-on-surface-variant";
  if (c.technology === "NR") {
    return isLeadRole(c.role)
      ? "bg-primary text-primary-foreground"
      : "bg-primary-container text-on-primary-container";
  }
  return isLeadRole(c.role)
    ? "bg-lte text-lte-foreground"
    : "bg-lte-container text-on-lte-container";
}

/**
 * Shows a band label once the segment's content box can hold it. The class strings are
 * literal because Tailwind reads them from source. Widths measured at text-sm
 * font-semibold: 2 characters 17px, 3 characters 25 to 26px, 4 characters 35px; each
 * step adds a few px of slack. A longer label keeps the old 44px.
 */
function bandShowClass(band: string): string {
  if (band.length <= 2) return "@md/ca:@min-[1.25rem]/seg:block";
  if (band.length === 3) return "@md/ca:@min-[1.75rem]/seg:block";
  if (band.length === 4) return "@md/ca:@min-[2.25rem]/seg:block";
  return "@md/ca:@min-[2.75rem]/seg:block";
}

function tileTone(c: ResolvedCarrier): string {
  if (c.released) return "bg-surface-container-high text-on-surface-variant";
  return c.technology === "NR"
    ? "bg-primary-container text-on-primary-container"
    : "bg-lte-container text-on-lte-container";
}

/**
 * The role chip inverts its tile: the tile's ink becomes the chip's fill, which
 * keeps the measured contrast and stays legible when the container washes out in
 * sunlight. Not a `Badge` status variant: this identifies the carrier, and a status
 * container fill on a container-filled tile would lose the chip (Filled-Chip Rule).
 */
function roleChipTone(c: ResolvedCarrier): string {
  if (c.released) return "bg-on-surface-variant text-surface-container-high";
  return c.technology === "NR"
    ? "bg-on-primary-container text-primary-container"
    : "bg-on-lte-container text-lte-container";
}

/** Live carriers only: a released tile shows its release copy where the meter would be. */
function meterFillTone(c: ResolvedCarrier): string {
  return c.technology === "NR" ? "bg-primary" : "bg-lte";
}

/**
 * The card heading, drawn by all three branches (loading, empty, loaded). Both lines
 * are constants, so neither is skeletoned: this skeleton is also the fade-out
 * overlay, where a title placeholder would fade on top of the real title. The
 * children stay on the title line, not in a `CardAction`, so they wrap at phone
 * width beside the words they qualify.
 */
function AggregationHeading({ children }: { children?: React.ReactNode }) {
  const { t } = useTranslation("dashboard");
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3.5">
        <CardTitle className={CARD_TITLE}>{t("ca.title")}</CardTitle>
        {children}
      </div>
      {/* An explicit ink class because the primitive hardcodes a retired one. */}
      <CardDescription className={CARD_DESC}>
        {t("ca.description")}
      </CardDescription>
    </div>
  );
}

/**
 * Shared by the loading branch and the crossfade overlay, so both render one
 * geometry (Skeleton-Mirror Rule).
 */
function AggregationSkeleton() {
  return (
    <Card className={CA_SHELL}>
      <AggregationHeading>
        <Skeleton className="h-8 w-40 rounded-pill" />
        <Skeleton className="ml-auto h-8 w-36" />
      </AggregationHeading>
      {/* Matches the chain's own responsive height, or the page reflows 16px
          at phone width the moment data lands. */}
      <Skeleton className="h-8 w-full rounded-tile @md/ca:h-12" />
      {/* The tile is 96px: py-3 (24), a 24px chip row, a 16px caption row, a 16px meter row and two gap-2 (16). Keep in step with the loaded tile. */}
      <div className="grid grid-cols-1 gap-3 @md/ca:grid-cols-2 @3xl/ca:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-24 rounded-tile" />
        ))}
      </div>
    </Card>
  );
}

export function CarrierAggregationComponent({
  carriers,
  networkType,
  isLoading,
  isStale,
  receivedAtMs,
}: CarrierAggregationProps) {
  const { t } = useTranslation("dashboard");

  // Release history lives here because the backend keeps none: a dropped SCC just
  // stops appearing. Retention is this client's own observation and resets on reload.
  //
  // While stale the chain freezes: a failed AT read empties carrier_components
  // wholesale, so a long stall would announce "released" for carriers that never left.
  //
  // The release clock is the snapshot's arrival time from `useModemStatus`, not a
  // render-time `Date.now()`. A render stamp advances on re-renders that are not
  // polls (the `handoff` state), which could carry a carrier across the 6s grace
  // threshold with no new data. Render stays a pure function of props
  // (`react-hooks/purity`). It stays browser wall clock: the poller's own `timestamp`
  // would compare the modem's clock against ours. Before the first snapshot there is
  // nothing to reconcile, so the chain holds, as it does when stale.
  //
  // State adjusted during render once per arrival (RM551E v0.1.34), so no ref is
  // read during render; a new `receivedAtMs` reconciles the chain exactly once.
  const [chain, setChain] = React.useState<{
    at: number | null;
    previous: ResolvedCarrier[];
    resolved: ResolvedCarrier[];
  }>({ at: null, previous: [], resolved: [] });
  const now = receivedAtMs;
  if (!isStale && now !== null && now !== chain.at) {
    setChain({
      at: now,
      previous: chain.resolved,
      resolved: reconcileCarriers(chain.resolved, carriers, networkType, now),
    });
  }
  const resolved = chain.resolved;

  const summary = summarise(resolved, networkType);
  const shares = computeSegmentShares(resolved.map((c) => c.bandwidth_mhz));

  // A carrier is "entering" only if the card already drew a chain without it, derived
  // from `chain.previous` so a discarded render cannot mark a segment new. Four
  // segments arriving together belong to the skeleton crossfade; one arriving beside
  // three is the radio adding a carrier, and only that grows.
  const previousKeys = new Set(chain.previous.map((c) => c.key));
  const hasDrawnChain = chain.previous.length > 0;

  // Skeleton handoff (Motion Guide recipe 03). The overlay lives for one
  // `quick` and then unmounts; nothing downstream depends on it, so a missed
  // timer degrades to an ordinary instant swap rather than a stuck skeleton.
  const [handoff, setHandoff] = React.useState(false);
  const wasLoading = React.useRef(isLoading);
  React.useEffect(() => {
    const landed = wasLoading.current && !isLoading;
    wasLoading.current = isLoading;
    if (!landed) return;

    setHandoff(true);
    const id = window.setTimeout(() => setHandoff(false), DUR.quick * 1000);
    return () => window.clearTimeout(id);
  }, [isLoading]);

  const roleLabel = React.useCallback(
    (c: ResolvedCarrier): string => {
      if (c.released) return t("ca.role.released");
      const map: Record<CarrierRole, string> = {
        pcc: t("ca.role.pcc", { tech: c.technology }),
        "nr-anchor": t("ca.role.anchor"),
        scc: t("ca.role.scc", { tech: c.technology }),
      };
      return map[c.role];
    },
    [t],
  );

  /**
   * The crossfade shell. Every branch returns through here so the skeleton fades out
   * on top of whatever replaced it. An overlay, not a sibling: siblings would size to
   * the taller of the two and collapse at the end, so the real content owns the
   * card's height from its first frame.
   */
  const shell = (body: React.ReactNode) => (
    <div className="relative">
      <div className={cn(handoff && "ca-content-in")}>{body}</div>
      {/* `[&>*]:h-full`: at its natural height the outgoing skeleton overhangs the card
          by however many carriers the radio lacks. */}
      {handoff && (
        <div
          aria-hidden
          className="ca-skeleton-out pointer-events-none absolute inset-0 [&>*]:h-full"
        >
          <AggregationSkeleton />
        </div>
      )}
    </div>
  );

  if (isLoading) {
    return shell(<AggregationSkeleton />);
  }

  if (resolved.length === 0) {
    return shell(
      <Card className={CA_SHELL}>
        <AggregationHeading />
        <Empty className="py-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              {/* Explicit 24px: `empty.tsx`'s icon variant sizes `svg` via a
                  class utility, and MaterialSymbol sets fontSize inline, which
                  no class can override. */}
              <MaterialSymbol name="cell_tower" size={24} />
            </EmptyMedia>
            <EmptyTitle>{t("ca.empty_title")}</EmptyTitle>
            <EmptyDescription className="max-w-xs text-pretty">
              {t("ca.empty_description")}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </Card>,
    );
  }

  // Name every leg that is up: EN-DC alone is not aggregation, but "LTE-CA active"
  // beside a live NR segment would describe half the radio.
  const statusKey = summary.nrCa && summary.lteCa
    ? "ca.status.both"
    : summary.nrCa
      ? "ca.status.nr_ca"
      : summary.lteCa
        ? summary.endc
          ? "ca.status.endc_lte_ca"
          : "ca.status.lte_ca"
        : summary.endc
          ? "ca.status.endc"
          : "ca.status.none";

  const aggregating = summary.nrCa || summary.lteCa || summary.endc;
  const hasReleased = resolved.some((c) => c.released);

  return shell(
    <Card className={CA_SHELL}>
      {/* One tick cascade for the card: the aggregate figure, then each tile's RSRP.
          CSS grid places row-major, so document order stays reading order at every
          tile-grid breakpoint and `TickGroup` needs no direction handling. Distinct
          from the meter cascade: `--meter-index` staggers the fill arrival on first
          paint (60ms steps), this staggers the value dip on every poll (40ms steps). */}
      <TickGroup>
        {/* ── Header ── */}
        <AggregationHeading>
          {/* Two clocks (chip-swap recipe): the Badge morphs the fill over `standard`
              while glyph and label crossfade over `quick`. Keyed on what the chip says,
              not its variant: two released counts share the fill but not the statement. */}
          <Badge
            variant={hasReleased ? "warning" : aggregating ? "success" : "muted"}
            className="px-3 py-1.5"
          >
            <SwapLabel
              swapKey={
                hasReleased ? `released-${summary.releasedCount}` : statusKey
              }
              className="gap-1"
            >
              {/* `size={12}` is explicit: Badge sizes `[&>svg]`, a direct child, and the
                  crossfade wrapper puts the glyph one level deeper; MaterialSymbol also
                  sets fontSize inline, which no class overrides. */}
              {hasReleased ? (
                <MaterialSymbol name="warning" size={12} filled />
              ) : aggregating ? (
                <MaterialSymbol name="check_circle" size={12} filled />
              ) : (
                <MaterialSymbol name="do_not_disturb_on" size={12} filled />
              )}
              {/* A release must show in the words: an amber fill over "NR-CA active" is
                  colour carrying a meaning the sentence denies. */}
              {hasReleased
                ? t("ca.status.released", { count: summary.releasedCount })
                : t(statusKey)}
            </SwapLabel>
          </Badge>

          <span className="ml-auto inline-flex items-baseline gap-2">
            {/* On a drop, show what remains against what it was, so it reads as a loss. */}
            <TickingValue
              value={summary.totalMhz}
              className="text-xl font-semibold"
            >
              {summary.totalMhz}
              {hasReleased && (
                <span className="text-on-surface-variant">
                  {" / "}
                  {summary.previousTotalMhz}
                </span>
              )}
            </TickingValue>
            {/* A lone carrier has a bandwidth, not an aggregate. */}
            <span className="text-xs font-semibold text-on-surface-variant">
              {aggregating ? t("ca.aggregated") : t("ca.bandwidth")}
            </span>
          </span>
        </AggregationHeading>

        {/* ── Proportional chain ──
            Width is the one property allowed to animate: here the width is the data,
            and a scaleX would distort the labels inside each segment. */}
        {/* Narrow containers drop to a bare proportion bar: at phone width a 10%
            segment is ~23px, less than its own horizontal padding, so the labels
            would clip to nothing. The stacked tiles below carry every label.
            Each segment is a named size container, and a label shows only when the
            segment's content box can hold it (a band label by its own length, 20 to
            36px; "400 MHz" 56px), so a small carrier shows less at any share and any
            bar width. */}
        <div className="flex h-8 gap-1 @md/ca:h-12 @md/ca:gap-1.5" role="list">
          {resolved.map((c, i) => (
            <div
              key={c.key}
              role="listitem"
              aria-label={t("ca.segment_label", {
                band: c.band,
                role: roleLabel(c),
                bw: c.bandwidth_mhz,
              })}
              title={`${c.band} (${roleLabel(c)}, ${c.bandwidth_mhz} MHz)`}
              style={{ width: `${shares[i]}%` }}
              className={cn(
                "ca-segment @container/seg flex min-w-0 flex-col justify-center gap-px overflow-hidden rounded-tile py-1.5 whitespace-nowrap @md/ca:px-3.5",
                // Grows in only when the radio added this carrier; the inline width stays the truth.
                hasDrawnChain && !previousKeys.has(c.key) && "ca-segment-enter",
                segmentTone(c),
              )}
            >
              <span
                className={cn(
                  "hidden text-sm tabular-nums leading-[1.1] font-semibold",
                  bandShowClass(c.band),
                )}
              >
                {c.band}
              </span>
              {/* No alpha on the ink: a released segment's pair measures 6.2:1
                  and 85% opacity drops it under AA. It recedes by being smaller,
                  not by being faded. */}
              <span className="hidden text-xs font-medium tabular-nums @md/ca:@min-[3.5rem]/seg:block">
                {c.bandwidth_mhz > 0 ? `${c.bandwidth_mhz} MHz` : t("ca.bw_unknown")}
              </span>
            </div>
          ))}
        </div>

        {/* ── Per-carrier tiles ──
            Container-queried: the deck's fixed 4-column grid is desktop-only, and
            this dashboard is read on a phone beside the modem. */}
        <div className="grid grid-cols-1 gap-3 @md/ca:grid-cols-2 @3xl/ca:grid-cols-4">
          {resolved.map((c, i) => {
            const pct = rsrpToPercent(c.rsrp);
            // `now` is non-null here: a non-empty `resolved` needs a reconcile, which needs an
            // arrival time. The fallback only keeps the type honest.
            const minutes = Math.floor(releasedForMs(c, now ?? 0) / 60000);

            return (
              <div
                key={c.key}
                className={cn(
                  "flex flex-col gap-2 rounded-tile px-3.5 py-3 transition-colors duration-(--duration-standard) ease-standard",
                  tileTone(c),
                )}
              >
                <div className="flex items-center justify-between gap-2.5">
                  <span className="text-base font-semibold tabular-nums">
                    {c.band}
                  </span>
                  {/* The role is text, never colour alone: it survives glare and greyscale. */}
                  <span
                    className={cn(
                      "shrink-0 rounded-pill px-2.5 py-1 text-xs font-semibold",
                      roleChipTone(c),
                    )}
                  >
                    {roleLabel(c)}
                  </span>
                </div>

                <div className="flex gap-3.5 text-xs font-medium tabular-nums">
                  <span>PCI {c.pci ?? "—"}</span>
                  <span>
                    {c.technology === "NR" ? "ARFCN" : "EARFCN"} {c.earfcn ?? "—"}
                  </span>
                </div>

                {c.released ? (
                  <p className="text-xs font-medium">
                    {minutes < 1
                      ? t("ca.released_moments")
                      : t("ca.released_minutes", { count: minutes })}
                  </p>
                ) : (
                  <div className="flex items-center gap-2.5">
                    <div className="h-[7px] flex-1 overflow-hidden rounded-pill bg-surface">
                      {/* scaleX, not width: width would relayout every meter on each poll.
                          `--meter-index` staggers arrival across the grid (60ms,
                          `.ca-meter` in globals.css); the inline transform stays the
                          resting scale. */}
                      <div
                        className={cn(
                          "ca-meter h-full origin-left rounded-pill",
                          meterFillTone(c),
                        )}
                        style={
                          {
                            transform: `scaleX(${pct / 100})`,
                            "--meter-index": i,
                          } as React.CSSProperties
                        }
                      />
                    </div>
                    {/* The card's most live figure. The dip separates "re-reported this poll"
                        from "frozen since you opened the tab". */}
                    <TickingValue
                      value={c.rsrp}
                      className="text-xs font-semibold"
                    >
                      {c.rsrp != null ? `${c.rsrp} dBm` : "—"}
                    </TickingValue>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </TickGroup>
    </Card>
  );
}

export default CarrierAggregationComponent;
