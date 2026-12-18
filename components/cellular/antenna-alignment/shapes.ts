// Antenna Alignment: geometry and tone contract, the single source for this route family
// and imported by the skeletons too (Skeleton-Mirror Rule).
//
// House convention: geometry is restated across sibling routes, never imported from one;
// only family-wide primitives are promoted to `components/cellular/`.
//
// Load-bearing, do not simplify:
//   * Never interpolate a Tailwind class (`@${step}/main:flex`): it compiles to no rule.
//   * Container queries only (`@container/main`); viewport widths are for the page gutter
//     and the shell alone.
//   * Every pinned height mirrors its root's resolved height and radius. A `min-h-` is not
//     a mirror (measured drift on this page's twin was 26px).

import type { MaterialSymbolName } from "@/components/ui/material-symbol";

/** The one small-caps key role on this surface, declared once and above its consumers so `as const` infers literals. */
export const KEY_LABEL =
  "shrink-0 text-xs font-semibold uppercase tracking-[0.09em] text-on-surface-variant";

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export const PAGE_SHELL = "@container/main mx-auto flex flex-col gap-5 p-2";
export const PAGE_TITLE = "text-3xl font-bold tracking-[-0.02em]";
export const PAGE_DESCRIPTION =
  "text-on-surface-variant text-sm leading-relaxed text-pretty";
export const PAGE_HEADER_BLOCK = "flex max-w-[41rem] flex-col gap-1.5";

/**
 * The two-column split. The console column must stretch (the grid default), so do not
 * add `items-start`: a sticky element travels inside its parent, and a shrunken parent
 * would leave nothing to travel. `CONSOLE.SHELL`'s `h-full` then fills the taller work
 * column, so Live Aim and Positions match.
 */
export const CONSOLE_SPLIT = "grid grid-cols-1 gap-5 @4xl/main:grid-cols-12";
/** `flex flex-col`, so the sticky wrapper inside has a flex parent to stretch into. */
export const CONSOLE_COLUMN = "flex flex-col @4xl/main:col-span-5";
export const WORK_COLUMN = "flex flex-col gap-5 @4xl/main:col-span-7";

/**
 * Receive Chains sits below the split at full width, not in the work column: there it
 * made that column 929px against the console's 403px and was the tallest card for a
 * documented footnote. Mobile order is unchanged: console, positions, chains.
 */
export const CHAINS_ROW = "flex flex-col";

// -----------------------------------------------------------------------------
// The console, the pinned aim instrument
// -----------------------------------------------------------------------------

/**
 * The two work-column cards, `rounded-card` (16px): the console owns this surface's one
 * `rounded-hero`. Imported by the skeleton too.
 */
export const CARD_SHELL =
  "h-full gap-5 rounded-card border-0 bg-surface px-6 py-6 shadow-[var(--shadow-whisper)]";
export const CARD_TITLE = "min-w-0 truncate text-lg font-semibold";
export const CARD_DESCRIPTION = "min-w-0 text-sm leading-relaxed text-pretty";
export const CARD_HEADER = "gap-1 px-0";
export const CARD_CONTENT = "flex flex-col gap-4 px-0";

export const CONSOLE = {
  /**
   * `flex-1`, so the wrapper fills `CONSOLE_COLUMN`'s stretched height. With `SHELL`'s
   * `h-full` this makes Live Aim match Positions exactly; `top-4` still pins the top edge.
   */
  STICKY: "flex-1 @4xl/main:sticky @4xl/main:top-4",
  SHELL:
    "h-full gap-5 rounded-hero border-0 bg-surface px-7 py-6 shadow-[var(--shadow-whisper)]",
  TITLE: "min-w-0 truncate text-lg font-semibold",
  DESCRIPTION: "min-w-0 text-sm leading-relaxed text-pretty",

  /** The composite numeral. Sized to its slot, per The Numeric rule. */
  SCORE: "text-[52px] font-semibold leading-none tabular-nums",
  SCORE_BOX: "h-[52px]",

  /** The composite meter, 8px like every bar in the product; it out-weighs the leg lanes by spanning the card's line. */
  METER_LANE: "relative flex h-2 items-center",
  /** The session peak. Positioned with `left` and never animated: a peak is a discrete event. */
  PEAK_TICK: "absolute top-[-2px] h-3 w-0.5 rounded-pill bg-on-surface-variant",

  /** One weighted leg. A 40px metric-row pill, per DESIGN.md > Metric rows. */
  LEG_ROW:
    "flex items-center gap-3 rounded-pill bg-surface-container px-4 py-2.5",
  LEG_KEY: KEY_LABEL,
  /** The 56px inline bar lane; an 8px bar centres in the same 20px line box, so the leg row stays 40px. */
  LEG_LANE: "w-14 shrink-0",
  LEG_VALUE: "w-[4.75rem] shrink-0 text-right text-[13px]/5 font-semibold tabular-nums",
  /**
   * The scoring weights. Kept because decomposability is what earns a 52px composite
   * numeral; demoted to a label because at value weight they read as a second reading.
   */
  LEG_WEIGHT: "ml-1.5 text-xs font-medium tabular-nums text-on-surface-variant",

  /** The small-caps label above the composite numeral. */
  EYEBROW: KEY_LABEL,
  /** Peak / updated-at / primary-chain. Free to wrap; never truncated. */
  CAPTION: "text-xs text-on-surface-variant",
} as const;

// `CONSOLE.LEG_KEY` has no fixed width: the weight annotation renders inside the key
// element, so "RSRP 60%" would overflow any width narrow enough to be worth setting.

/**
 * The condensed readout that pins once the full console scrolls away. Mobile only: from
 * `@4xl/main` the console itself is sticky and this never mounts. A separate element,
 * not a collapsing console, because a collapse animates height and this crossfades on
 * opacity and translate.
 *
 * The fill is a solid container step, never an alpha wash or blur. The wrapper is `h-0`:
 * a zero-height sticky element placed first pins for the whole scroll and adds no
 * layout. The bar stays inset and pill-shaped because a pinned readout is a meter.
 */
export const CONDENSED = {
  ROOT: "sticky top-0 z-20 h-0 @4xl/main:hidden",
  /**
   * An opaque shade behind the pill, spanning the gutter and the gap above it, so the
   * page does not scroll through a transparent band over the readout. It carries the
   * crossfade too, so ground and bar arrive as one object.
   */
  SHADE: "-mx-2 bg-background px-2 pt-2 pb-2 transition-opacity duration-(--duration-standard) ease-standard",
  /**
   * `surface-container-high`, one step above the slot rows, with the console's key
   * label: at `bg-surface-container` it matched a position row and read as a slot
   * that had come loose.
   */
  BAR: "flex h-16 items-center gap-3 rounded-pill bg-surface-container-high px-5 shadow-[var(--shadow-whisper)]",
  KEY: KEY_LABEL,
  HIDDEN: "pointer-events-none opacity-0",
  SHOWN: "opacity-100",
  SCORE: "shrink-0 text-[28px] font-semibold leading-none tabular-nums",
  LANE: "min-w-0 flex-1",
} as const;

// -----------------------------------------------------------------------------
// Positions
// -----------------------------------------------------------------------------

/**
 * Three comparison rows at every width, not a grid of tiles: a card that shows
 * nothing until used should not take 39% of a phone page, and rows compare by bar
 * length on one 0-100 scale.
 */
export const SLOT = {
  STACK: "flex flex-col gap-3",
  ROOT: "flex h-16 items-center gap-3 rounded-pill px-4 transition-colors duration-(--duration-standard) ease-standard",
  HEIGHT: "h-16",
  NEUTRAL: "bg-surface-container text-on-surface",
  /** The winning position. Highlight-by-Container, never a ring around a block. */
  BEST: "bg-primary-container text-on-primary-container",
  /** For a raw `<input>`, not `Input`: the primitive's `md:text-sm` is a viewport step on a container-query surface. */
  /**
   * A shell around the input, so the page's one text field looks editable: the shell
   * owns fill, radius, height and focus ring, an `edit` glyph marks it, and the
   * `<input>` inside is transparent and unstyled.
   */
  LABEL_SHELL:
    "flex h-11 w-[5.5rem] shrink-0 items-center gap-1.5 rounded-field bg-surface-container-high px-3 focus-within:ring-[3px] focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background",
  LABEL_FIELD:
    "min-w-0 flex-1 border-0 bg-transparent p-0 text-[13px] font-semibold focus-visible:outline-none",
  LABEL_STATIC: "w-[5.5rem] shrink-0 truncate text-[13px] font-semibold",
  /**
   * Ramp ink applies on a neutral row only. On the winning row the score inherits
   * `on-primary-container`: `--quality-N` is computed against a card ground, and quality
   * there is carried by bar length and the `sr-only` verdict.
   */
  SCORE: "w-[3.25rem] shrink-0 text-right text-[28px] font-semibold leading-none tabular-nums",
  LANE: "min-w-0 flex-1",
  CAPTION: "text-xs",
  /** 44px, the coarse-pointer floor. Every slot-level action uses this. */
  ICON_TARGET: "size-11 shrink-0",
  /** Sample progress is dots, never a fill — a bar would make a count look measured. */
  DOT: "size-2 rounded-pill transition-colors duration-(--duration-standard) ease-standard",
} as const;

// -----------------------------------------------------------------------------
// Receive chains — the diagnostic footnote
// -----------------------------------------------------------------------------

/** 2-up on a phone, 4-up on a wide surface. */
export const PORT = {
  /**
   * 4-up from `@3xl`, safe only because this card spans the full page width (see
   * `CHAINS_ROW`). Cost a grid step against the narrowest cell it produces where the
   * card lives, not against the page width: in the 7-of-12 work column a 4-up block
   * left ~91px inside and the bar lane collapsed.
   */
  GRID: "grid grid-cols-2 gap-2.5 @2xl/main:gap-3.5 @3xl/main:grid-cols-4",
  ROOT: "flex h-40 flex-col gap-2 rounded-tile bg-surface-container px-3.5 py-3.5 @2xl/main:px-4",
  HEIGHT: "h-40",
  NAME: "min-w-0 truncate text-sm font-semibold",
  RX: "inline-flex shrink-0 items-center rounded-pill bg-surface-container-high px-2 py-0.5 text-xs font-semibold uppercase tracking-[0.09em] text-on-surface-variant",

  /**
   * A metric is a baseline row of key + value with the bar full width beneath, as
   * `radio/active-bands-card.tsx` does. Stacked, all four bars start and end at the
   * same x, so their lengths compare.
   */
  METRIC: "flex flex-col gap-1",
  METRIC_HEAD: "flex items-baseline justify-between gap-2",
  KEY: KEY_LABEL,
  /** Pinned so a bar, a caption and a "not reported" line share one band; it tracks the bar's height. */
  LANE: "flex h-2 items-center",
  VALUE: "shrink-0 text-right text-[13px]/5 font-semibold tabular-nums",
} as const;

// -----------------------------------------------------------------------------
// Controls
// -----------------------------------------------------------------------------

/** 44px icon-only target. The coarse-pointer floor wins over the 40px pill. */
export const ICON_TARGET = "size-11 shrink-0";
export const SEGMENTED_ITEM =
  "h-8 pointer-coarse:h-9 gap-1.5 rounded-pill px-4 text-[0.84375rem] font-medium";

// -----------------------------------------------------------------------------
// Glyph sizes — three, not five
// -----------------------------------------------------------------------------

export const GLYPH = {
  /** Inside a Badge or Tag. */
  CHIP: 12,
  /** Inline beside a label, and inside an icon-only control. */
  INLINE: 16,
  /** On a pill action or a segmented item. */
  ACTION: 18,
} as const;

// -----------------------------------------------------------------------------
// Voices
// -----------------------------------------------------------------------------

/** A figure: a measurement or short numeric label. Never `font-mono`. */
export const FIGURE = "tabular-nums";

// -----------------------------------------------------------------------------
// Tone maps — keyed onto exported types, never onto class strings
// -----------------------------------------------------------------------------

/** Keyed on `MaterialSymbolName`, so a glyph missing from the font subset fails the build. */
export const SLOT_GLYPH = {
  directional: "explore",
  omni: "location_on",
} as const satisfies Record<"directional" | "omni", MaterialSymbolName>;

/**
 * `radar`, not a record dot: it is already in the font subset. A name outside the
 * subset fails the build through `satisfies`, which is the point.
 */
export const RECORD_GLYPH = {
  idle: "radar",
  recording: "progress_activity",
  recorded: "check_circle",
  best: "trophy",
  clear: "delete",
  cancel: "close",
} as const satisfies Record<string, MaterialSymbolName>;

// -----------------------------------------------------------------------------
// Skeleton mirrors, sized to the loaded element's line box
// -----------------------------------------------------------------------------

export const SKELETON_SHAPE = {
  SCORE: "h-[52px] w-28 rounded-inline",
  CHIP: "h-[1.625rem] w-24 rounded-pill",
  METER: "h-2 w-full rounded-pill",
  LEG_ROW: "h-10 w-full rounded-pill",
  SLOT_ROW: "h-16 w-full rounded-pill",
  PORT_BLOCK: "h-40 w-full rounded-tile",
  TITLE: "h-7 w-40 rounded-inline",
  /** A description that holds one line at every width. */
  LINE: "h-5 w-56 rounded-inline",
  /** The second line of a wrapping description; one `LINE` would under-draw the header by ~20px. */
  LINE_WRAP: "h-5 w-40 rounded-inline",
} as const;
