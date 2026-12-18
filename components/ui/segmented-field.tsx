// Segmented pill group that falls back to a Select on narrow cards.

"use client";

import * as React from "react";
import { motion } from "motion/react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { transitionStandard } from "@/lib/motion";
import { cn } from "@/lib/utils";

// A pill group above the card breakpoint, a Select below it. Icon-set-agnostic: the
// caller renders the check glyph through the required `glyph` prop (DESIGN.md > Icons).
//
// The fill is one `motion.span` that shares a `layoutId`, so Motion tweens its box between
// segments of unequal width and nothing animates `width` (DESIGN.md > Transform-Only).
// The `layoutId` comes from a module counter read once per mount: `useId` repeats for two
// routes of the same shape, and the thumb then flies in from the old route's thumb.
// The wrapper is a `layoutRoot`, so the thumb is measured against its own track and a card
// that shifts on the page does not slide it.
//
// Every segment reserves the check glyph, hidden with `GLYPH_RESERVED` and never with
// `display` or a conditional render. Rendering it only on the active segment changed both
// ends of the animation mid-flight (the glyph plus `gap-2` is 24px, 21.7px at the old `gap-1.5` when this was measured; measured first
// frame `translate3d(-266.99px, 0, 0) scale(1.13606, 1)`, a 14% stretch).
// There is no first-paint guard on purpose: the per-instance `layoutId` fixed the fling it
// guarded against, and `initial={false}` governs enter animations, not layout projection
// (DESIGN.md > The Non-Load-Bearing Rule).
//
// Below the breakpoint the Select is the control, not a degraded fallback, because
// shrinking segments under a 44px touch target is not an option. `breakpoint="never"`
// keeps the pill group at every width for 2-3 short options (On/Off, Low/Normal/High).

export interface SegmentedOption<T extends string> {
  value: T;
  /** Already-translated label. This component does no lookups. */
  label: string;
  disabled?: boolean;
  /** The label reads as a quantity, not a word — `tabular-nums`. */
  numeric?: boolean;
}

/**
 * Track + segment geometry for the pill group that replaces a Select on
 * binary and three-way choices. See the header comment for the animation
 * rules this shape exists to satisfy.
 */
export const SEGMENTED = {
  /** 4px track around a 32px segment: 40px overall, one height with the field. */
  TRACK: "flex rounded-pill bg-surface-container-high p-1",
  /** 36px on a coarse pointer, so the track meets the 44px touch floor. */
  SEGMENT:
    "relative h-8 pointer-coarse:h-9 gap-2 rounded-pill px-4 text-[0.84375rem] font-medium text-on-surface-variant hover:bg-transparent hover:text-on-surface data-[state=on]:bg-transparent data-[state=on]:font-semibold data-[state=on]:text-primary-foreground disabled:pointer-events-none disabled:opacity-50",
  /** The travelling fill. */
  THUMB: "absolute inset-0 rounded-pill bg-primary",
  /** Label sits above the thumb. */
  LABEL: "relative",
  /** The numeric variant of `LABEL` — a reported quantity, not a word. */
  LABEL_NUMERIC: "relative tabular-nums",
  /** Glyph size inside a segment. */
  GLYPH: 16,
  /**
   * The check glyph on the ACTIVE segment.
   *
   * The check reinforces selection non-chromatically, so the choice survives
   * grayscale and sunlight washout — the fill alone is never allowed to be the
   * only carrier.
   */
  GLYPH_ACTIVE:
    "relative opacity-100 scale-100 transition-[opacity,transform] duration-[var(--duration-quick)] ease-[var(--ease-quick)]",
  /** The glyph on an INACTIVE segment: in the box, invisible. `opacity` and `scale` only (see the header). */
  GLYPH_RESERVED:
    "relative opacity-0 scale-[0.6] transition-[opacity,transform] duration-[var(--duration-quick)] ease-[var(--ease-quick)]",
} as const;

/**
 * Below this container width the segmented control is replaced by a Select.
 * `never` means the pill group renders at every width — reserved for a row
 * whose options are few enough and short enough that the fallback is never
 * needed (On/Off, Low/Normal/High).
 */
const SEGMENTED_BREAKPOINTS = {
  never: {
    GROUP: "flex",
    SELECT: "hidden",
    /** Natural width, never stretched or squeezed: 2–3 short segments always fit. */
    WRAP: "flex w-auto shrink-0",
  },
  sm: {
    GROUP: "hidden @sm/card:flex",
    SELECT: "flex w-full @sm/card:hidden",
    WRAP: "flex w-full @sm/card:w-auto",
  },
  lg: {
    GROUP: "hidden @lg/card:flex",
    SELECT: "flex w-full @lg/card:hidden",
    /** The wrapper: full width in stacked-row mode, natural width side by side. */
    WRAP: "flex w-full @lg/card:w-auto",
  },
  xl: {
    GROUP: "hidden @xl/card:flex",
    SELECT: "flex w-full @xl/card:hidden",
    WRAP: "flex w-full @xl/card:w-auto",
  },
  "2xl": {
    GROUP: "hidden @2xl/card:flex",
    SELECT: "flex w-full @2xl/card:hidden",
    WRAP: "flex w-full @2xl/card:w-auto",
  },
  "5xl": {
    GROUP: "hidden @5xl/card:flex",
    SELECT: "flex w-full @5xl/card:hidden",
    WRAP: "flex w-full @5xl/card:w-auto",
  },
} as const;

export type SegmentedBreakpointStep = keyof typeof SEGMENTED_BREAKPOINTS;

/**
 * Literal strings only. Tailwind's scanner only compiles class names it finds
 * verbatim in source, so a template string like `` @${step}/card:flex `` would
 * produce NO rule — the pill group would silently vanish at every width. If a
 * step is added, its three strings must be spelled out above, never
 * interpolated.
 */
export const segmentedBreakpoint = (
  step: SegmentedBreakpointStep = "2xl",
) => SEGMENTED_BREAKPOINTS[step];

/** The fallback Select trigger's voice and width; it rides a container row, so `host="container"`. */
const DEFAULT_SELECT_TRIGGER =
  "text-[0.84375rem] font-medium w-full px-4 @2xl/card:w-auto";

export interface SegmentedFieldProps<T extends string> {
  value: T;
  onValueChange: (value: T) => void;
  options: readonly SegmentedOption<T>[];
  /** Accessible name — the row's label. Required; these controls have no visible <label>. */
  ariaLabel: string;
  disabled?: boolean;
  /**
   * The card container step the pill-group / Select switch keys off
   * (default `"2xl"`). `"never"` keeps the pill group at every width — see
   * the header comment. See `segmentedBreakpoint()` for the rest of the steps.
   */
  breakpoint?: SegmentedBreakpointStep;
  className?: string;
  /**
   * Renders the check glyph reserved on every segment. Required so this file
   * stays free of any one icon set — a lucide route passes lucide's
   * `CheckIcon`, a Material Symbols route passes `MaterialSymbol`. Called once
   * per segment with the class string (`SEGMENTED.GLYPH_ACTIVE` or
   * `.GLYPH_RESERVED`) the caller's icon element must carry.
   */
  glyph: (className: string) => React.ReactNode;
  /** Overrides the fallback Select's trigger classes. Defaults to the canon field (40px, 44px on a coarse pointer). */
  selectTriggerClassName?: string;
}

/** Per-mount id source for the thumb's `layoutId` — see the header comment. */
let segmentedInstanceSeq = 0;

export function SegmentedField<T extends string>({
  value,
  onValueChange,
  options,
  ariaLabel,
  disabled = false,
  breakpoint = "2xl",
  className,
  glyph,
  selectTriggerClassName,
}: SegmentedFieldProps<T>) {
  const [instanceId] = React.useState(() => `segmented-${++segmentedInstanceSeq}`);
  const bp = segmentedBreakpoint(breakpoint);

  const activeLabel =
    options.find((option) => option.value === value)?.label ?? "";

  return (
    <motion.div layout layoutRoot className={cn(bp.WRAP, className)}>
      <ToggleGroup
        type="single"
        value={value}
        // Radix emits "" when the active item is clicked again. A settings row
        // has no empty state, so the deselect is swallowed rather than allowed
        // to write an invalid value.
        onValueChange={(next) => next && onValueChange(next as T)}
        spacing={1}
        disabled={disabled}
        aria-label={ariaLabel}
        className={cn(SEGMENTED.TRACK, bp.GROUP)}
      >
        {options.map((option) => {
          const isActive = option.value === value;
          return (
            <ToggleGroupItem
              key={option.value}
              value={option.value}
              disabled={option.disabled}
              aria-disabled={option.disabled || undefined}
              className={SEGMENTED.SEGMENT}
            >
              {isActive ? (
                <motion.span
                  layoutId={`${instanceId}-segmented-thumb`}
                  className={SEGMENTED.THUMB}
                  transition={transitionStandard}
                  aria-hidden="true"
                />
              ) : null}
              {/* RENDERED ON EVERY SEGMENT, hidden on the inactive ones. See
                  the header comment for why the box has to be reserved. */}
              {glyph(isActive ? SEGMENTED.GLYPH_ACTIVE : SEGMENTED.GLYPH_RESERVED)}
              <span
                className={option.numeric ? SEGMENTED.LABEL_NUMERIC : SEGMENTED.LABEL}
              >
                {option.label}
              </span>
            </ToggleGroupItem>
          );
        })}
      </ToggleGroup>

      <Select
        value={value}
        // Radix's hidden native select bubbles "" when the value moves before its options register.
        onValueChange={(next) => next && onValueChange(next as T)}
        disabled={disabled}
      >
        <SelectTrigger
          aria-label={ariaLabel}
          host={selectTriggerClassName ? undefined : "container"}
          className={cn(selectTriggerClassName ?? DEFAULT_SELECT_TRIGGER, bp.SELECT)}
        >
          <SelectValue>{activeLabel}</SelectValue>
        </SelectTrigger>
        <SelectContent className="rounded-tile">
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </motion.div>
  );
}

export default SegmentedField;
