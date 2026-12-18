// Rows of the public overview's band card: the carrier meter rows, the aggregate fallback
// row and the metric toggle.

"use client";

import { useEffect, useId, useState } from "react";
import { motion } from "motion/react";
import { useMotionReduced } from "@/components/motion-preference";

import { Tag } from "@/components/ui/tag";
import { cn } from "@/lib/utils";
import {
  rowCascadeDelay,
  transitionMeterFill,
  transitionStandard,
} from "@/lib/motion";
import {
  getSignalQuality,
  normalizeMetricValue,
  signalToProgress,
  type SignalQuality,
} from "@/types/modem-status";
import type { PublicOverviewBand } from "@/types/public-overview";

import {
  BAND_METRICS,
  BAND_METRIC_THRESHOLDS,
  isNrBand,
  minusSign,
  qualityBarClass,
  qualityValueClass,
  type BandMetric,
  type TranslateFn,
} from "./tone";

// The row geometry, shared with the skeleton so the handoff is a pure crossfade
// with zero layout shift (Motion Guide recipe 03).
const CHIP_W = "w-[2.625rem]"; // 42px
const METER_H = "h-[0.4375rem]"; // 7px
const VALUE_W = "w-[4.125rem]"; // 66px
export const ROW_GAP = "gap-[0.6875rem]"; // 11px
export const ROW_STACK_GAP = "gap-2"; // 8px
export const BAND_ROW_SHAPE = { CHIP_W, METER_H, VALUE_W } as const;

// The active toggle pill travels (Motion Guide recipe 09/02): one motion.span with a shared
// layoutId in the active segment. The id is instance-scoped via `useId`, and `settled`
// stops the pill sliding in from nowhere on first paint.

export function SegmentedMetricToggle({
  value,
  onChange,
  t,
}: {
  value: BandMetric;
  onChange: (metric: BandMetric) => void;
  t: TranslateFn;
}) {
  const instanceId = useId();
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setSettled(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div
      role="group"
      aria-label={t("overview.metrics.toggle_aria")}
      className="bg-surface-container flex flex-none gap-[0.1875rem] rounded-pill p-[0.1875rem]"
    >
      {BAND_METRICS.map((metric) => {
        const active = metric === value;
        return (
          <button
            key={metric}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(metric)}
            className={cn(
              // 11px, not the comp's 10px — same floor as EYEBROW_CLASS.
              "relative rounded-pill px-[0.6875rem] py-[0.3125rem] text-[0.6875rem] font-semibold tracking-[0.06em] uppercase",
              "transition-colors duration-[var(--duration-quick)] ease-out",
              "focus-visible:ring-primary focus-visible:ring-2 focus-visible:outline-none",
              active ? "text-primary-foreground" : "text-on-surface-variant",
            )}
          >
            {active && (
              <motion.span
                layoutId={`${instanceId}-metric-pill`}
                className="bg-primary absolute inset-0 rounded-pill"
                transition={settled ? transitionStandard : { duration: 0 }}
                aria-hidden="true"
              />
            )}
            {/* Inactive labels read by role pair — `on-surface-variant` vs the
                primary fill's own ink — not by opacity. Container-Pair Rule. */}
            <span className="relative">{t(`overview.metrics.${metric}`)}</span>
          </button>
        );
      })}
    </div>
  );
}

// Recipe 07: scaleX from 0 on first paint only. A poll-driven retarget settles on the
// everyday curve, never a re-grow from zero or an animated `width`. The delay takes the row
// step by reference (`rowCascadeDelay()`), which also buys the shared ROW_CASCADE_MAX_INDEX
// cap.

function QualityMeter({
  percent,
  barClass,
  entranceIndex,
}: {
  /**
   * Fill length, or `null` for "no reading": the track alone, no fill element. Not `0`,
   * which would draw a tinted bar saying "measured something terrible" (DESIGN.md >
   * Quality bars). Paired with a `null` `barClass`.
   */
  percent: number | null;
  barClass: string | null;
  /** Stagger slot for the first-paint fill, or null once the card is painted. */
  entranceIndex: number | null;
}) {
  const reduceMotion = useMotionReduced();
  const firstPaint = entranceIndex != null && !reduceMotion;
  const hasReading = percent != null && barClass != null;

  return (
    <div
      className={cn(
        "bg-surface-container-high min-w-0 flex-1 overflow-hidden rounded-pill",
        METER_H,
      )}
    >
      {hasReading && (
        <motion.div
          className={cn(
            "h-full origin-left rounded-pill",
            "transition-colors duration-[var(--duration-standard)] ease-[var(--ease-standard)]",
            barClass,
          )}
          initial={firstPaint ? { scaleX: 0 } : false}
          animate={{ scaleX: percent / 100 }}
          transition={
            reduceMotion
              ? { duration: 0 }
              : firstPaint
                ? {
                    ...transitionMeterFill,
                    delay: rowCascadeDelay(entranceIndex),
                  }
                : transitionStandard
          }
        />
      )}
    </div>
  );
}

export function BandRow({
  band,
  reachable,
  metric,
  t,
  entranceIndex,
}: {
  band: PublicOverviewBand;
  reachable: boolean;
  metric: BandMetric;
  t: TranslateFn;
  entranceIndex: number | null;
}) {
  // `overview.sh:48` forwards `carrier_components[].sinr` verbatim, which on LTE is
  // AT+QCAINFO's raw RSSNR (251 where the real SINR is 8 dB). `getSignalQuality()` refuses to
  // rate it, but the number and the meter read `value` directly, so the boundary is here too.
  const value = normalizeMetricValue(
    metric === "rsrp" ? band.rsrp : band.sinr,
    metric,
  );
  const thresholds = BAND_METRIC_THRESHOLDS[metric];
  const quality: SignalQuality = reachable
    ? getSignalQuality(value, thresholds)
    : "none";
  const textClass = qualityValueClass(quality, reachable);
  // Colour and length are decided once, together, so an unread carrier never gets a
  // zero-length tinted fill.
  const barClass = qualityBarClass(quality, reachable);
  const percent = barClass != null ? signalToProgress(value, thresholds) : null;

  return (
    <div className={cn("flex items-center", ROW_GAP)}>
      {/* Identity tag: which radio, never how healthy. A `Tag`, not a filled `Badge` (Two-Form
          Rule). The 11px step is the pre-auth eyebrow and must survive the merge with the
          `Tag`'s own `text-xs`. */}
      <Tag
        variant={isNrBand(band.band) ? "nr" : "lte"}
        className={cn(
          "flex-none rounded-pill px-0 py-1 font-mono text-[0.6875rem] font-semibold",
          CHIP_W,
        )}
      >
        {band.band}
      </Tag>
      <QualityMeter
        percent={percent}
        barClass={barClass}
        entranceIndex={entranceIndex}
      />
      {/* QUALITY value — tinted by this carrier's own reading, not the aggregate. */}
      <span
        className={cn(
          "flex-none text-right text-xs font-semibold tabular-nums",
          "transition-colors duration-[var(--duration-standard)] ease-[var(--ease-standard)]",
          VALUE_W,
          textClass,
        )}
      >
        {value != null
          ? t(`overview.metrics.${metric}_value`, {
              [metric]: minusSign(value),
            })
          : t("overview.field.empty")}
        {/* Adjacent ramp stops sit below the 0.05 CVD separation floor, so bar length tells
            them apart, and a screen reader has no length. The word is the ramp's non-visual
            half. An untinted dash has no verdict to announce. */}
        {barClass != null && (
          <span className="sr-only"> {t(`overview.quality.${quality}`)}</span>
        )}
      </span>
    </div>
  );
}

/**
 * Aggregate fallback row, shown when the poller reports no carrier components. The identity
 * slot holds a neutral metric label, because there is no single radio to name.
 */
export function AggregateBandRow({
  metric,
  value,
  reachable,
  entranceIndex,
  t,
}: {
  metric: BandMetric;
  value: number | null;
  reachable: boolean;
  entranceIndex: number | null;
  t: TranslateFn;
}) {
  // The caller passes the metric alone; label, thresholds and suffix follow from it.
  const label = t(`overview.metrics.${metric}`);
  const thresholds = BAND_METRIC_THRESHOLDS[metric];
  const quality: SignalQuality = reachable
    ? getSignalQuality(value, thresholds)
    : "none";
  const textClass = qualityValueClass(quality, reachable);
  const barClass = qualityBarClass(quality, reachable);
  const percent = barClass != null ? signalToProgress(value, thresholds) : null;

  return (
    <div className={cn("flex items-center", ROW_GAP)}>
      {/* `neutral`, not a filled chip: this sits in the slot of the outline identity tags,
          and a lone filled pill would read as a different kind of thing. */}
      <Tag
        variant="neutral"
        className={cn(
          "flex-none px-0 py-1 text-center font-mono text-[0.6875rem] font-semibold",
          CHIP_W,
        )}
      >
        {label}
      </Tag>
      <QualityMeter
        percent={percent}
        barClass={barClass}
        entranceIndex={entranceIndex}
      />
      <span
        className={cn(
          "flex-none text-right text-xs font-semibold tabular-nums",
          VALUE_W,
          textClass,
        )}
      >
        {value != null
          ? t(`overview.metrics.${metric}_value`, {
              [metric]: minusSign(value),
            })
          : t("overview.field.empty")}
        {barClass != null && (
          <span className="sr-only"> {t(`overview.quality.${quality}`)}</span>
        )}
      </span>
    </div>
  );
}
