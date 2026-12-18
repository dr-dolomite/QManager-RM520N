// TTL & MTU: shared geometry and tone contract, imported by every view and skeleton.
// Restated from the ethernet and traffic-engine families, never imported across route families.
//
// The system's numbers: 104px pinned tile, 12px radius, 52px disc, 40px control, 16px card.
// Every tile body is `TILE.BODY` (no tone prop). A disc changes tone only for a real functional
// state, and a TTL that is not being rewritten is the carrier's own value, so it stays neutral.
// Radii map by shape role: card 16px (a peer, not `rounded-hero`), tile and row group 12px, row 10px.

import type { BadgeVariant } from "@/components/ui/badge";

// -----------------------------------------------------------------------------
// Page shell
// -----------------------------------------------------------------------------

/** The route wrapper. Container queries key off `@container/main`. */
export const PAGE_ROOT = "@container/main mx-auto flex flex-col gap-5 p-2";

export const PAGE_HEAD = {
  ROOT: "flex flex-col gap-5 @3xl/main:flex-row @3xl/main:items-end",
  TITLES: "flex max-w-[41rem] flex-col gap-1.5",
  TITLE: "text-3xl font-bold tracking-[-0.02em]",
  DESC: "text-on-surface-variant text-sm leading-relaxed text-pretty",
  ACTIONS: "flex flex-wrap items-center gap-2.5 @3xl/main:ml-auto",
} as const;

// -----------------------------------------------------------------------------
// Band A — "In force on rmnet"
// -----------------------------------------------------------------------------

/** The band header: label left, one status chip pushed right. `min-h` matches the chip's 22px box so the band cannot breathe when it appears. */
export const BAND = {
  HEAD: "flex min-h-[1.375rem] items-center gap-3 px-1 pb-0.5",
  /** "In force on rmnet" — the thing the chip is a property OF. */
  LABEL: "text-on-surface-variant mr-auto text-xs font-semibold",
  /** The glyph inside the header chip, sized to its 12px text. */
  GLYPH: "size-3",
} as const;

/**
 * `ROOT` is pinned at 104px and the skeleton mirrors it by reference, as a floor cannot be a mirror.
 * Three columns: a fourth "on reboot" tile was cut, as its field is true on every device.
 */
export const TILE = {
  /** Container queries, never viewport breakpoints. */
  GRID: "grid grid-cols-1 gap-3.5 @xl/main:grid-cols-3",
  ROOT: "flex h-[6.5rem] items-center gap-3.5 rounded-tile px-5 py-4",
  /** Mirrors ROOT's pinned height, for the skeleton. */
  HEIGHT: "h-[6.5rem]",
  BODY: "bg-surface-container text-on-surface",
  DISC: "grid size-[3.25rem] flex-none place-items-center rounded-pill",
  /** The lucide glyph inside DISC — 26px, half the disc. */
  GLYPH: "size-[1.625rem]",
  TEXT: "flex min-w-0 flex-1 flex-col gap-[3px]",
  EYEBROW:
    "text-on-surface-variant truncate text-[0.6875rem] font-semibold tracking-[0.02em]",
  /** `tabular-nums` in the UI face, never mono: these are applied quantities, not verbatim identifiers. */
  VALUE:
    "flex min-w-0 items-center gap-2 text-[1.375rem] font-bold leading-[1.1] tracking-[-0.015em] tabular-nums",
  VALUE_TEXT: "truncate",
  CAPTION: "text-on-surface-variant truncate text-xs",
} as const;

/** The placeholder for a figure with no reading: an em dash, which needs no translation. Module level because the write cards use it too. */
export const VALUE_NONE = "—";

/** Disc fills, the only colour on this band: fill pairs, never crossed with a container pair. Keyed by tone, as the tiles share no state machine. */
export const DISC_TONE = {
  success: "bg-success text-success-foreground",
  warning: "bg-warning text-warning-foreground",
  destructive: "bg-destructive text-destructive-foreground",
  primary: "bg-primary text-primary-foreground",
  neutral: "bg-surface-container-high text-on-surface-variant",
} as const;

export type DiscTone = keyof typeof DISC_TONE;

/** The tone transition for the discs that change at runtime. Every custom property takes `var()`: Tailwind v4's bare-var shorthand compiles to a declaration the browser drops. */
export const DISC_TRANSITION =
  "transition-[background-color,color] duration-[var(--duration-standard)] ease-[var(--ease-standard)]";

/** The band's non-tile states: one tile spanning the grid in the family box, never a skeleton, which would promise data over a failed read. */
export const NOTICE_SPAN = "@xl/main:col-span-3";
export const NOTICE_TITLE = "truncate text-lg font-semibold";
/** The Retry pill inside a notice tile. 36px, one step under the `action` size. */
export const NOTICE_ACTION =
  "h-9 flex-none gap-2 px-4 text-[0.8125rem] font-semibold";

/** Status-chip tones keyed onto `BadgeVariant`, so a state without a chip role fails the build. `muted` is deliberate: the carrier's own values are the default, not a failure. */
export type TtlMtuState = "custom" | "default";

export const STATE_BADGE: Record<TtlMtuState, BadgeVariant> = {
  custom: "success",
  default: "muted",
};

/** The glyph inside a status chip, 12px; it is what separates the two states in light mode. */
export const CHIP_GLYPH = "size-3";

// -----------------------------------------------------------------------------
// Band B — the two write cards
// -----------------------------------------------------------------------------

/** A peer card, not the anchor. The important marker is required: twMerge reads an arbitrary shadow as a colour, so the primitive's `shadow-sm` would win. */
export const CARD_SHELL =
  "@container/card gap-5 rounded-card border-0 bg-surface py-6 shadow-[var(--shadow-whisper)]!";

/** Card padding: 28px, matching every sibling surface. */
export const CARD_PAD = "px-7";

/** `CardTitle` takes its size from the call site; this one wraps, so `leading-tight` travels with the size. */
export const CARD_TITLE = "min-w-0 text-lg leading-tight font-semibold";

/** The card body under the header. */
export const CARD_BODY = "flex flex-col gap-3";

/** One tonal group holding a card's setting rows: one fill step above the card, with the control one step above again, so a borderless field keeps an edge. */
export const ROW_GROUP =
  "flex flex-col gap-0.5 rounded-tile bg-surface-container p-1.5";

/** One setting row: a `min-h` floor, not a pin, as it has no skeleton mirror and the consequence sentence wraps. */
export const ROW = {
  ROOT: "flex min-h-[5rem] flex-col gap-3 rounded-field px-4 py-4 @2xl/card:flex-row @2xl/card:items-center @2xl/card:gap-4 @2xl/card:pl-[1.125rem]",
  /** `flex-1` is load-bearing: with `min-w-0` alone the column shrinks to zero against a `flex-none` control. */
  TEXT: "flex min-w-0 flex-1 flex-col gap-1",
  /** Label and its delta chip share one line; the chip reserves its slot. */
  LABEL_LINE: "flex min-w-0 flex-wrap items-center gap-2",
  LABEL: "text-[0.9375rem] font-semibold",
  /** Required on every row: it carries the hop-counting and path-MTU warnings. */
  CONSEQUENCE:
    "text-on-surface-variant text-[0.78125rem] leading-relaxed text-pretty",
  /** The control cluster. `@2xl/card:ml-auto` right-aligns only once side by side. */
  CONTROL: "flex flex-none items-center @2xl/card:ml-auto",
  /** What a row's skeleton stands in for: the floor, by reference, as close as a mirror gets without clipping a wrapped sentence. */
  HEIGHT: "h-[5rem]",
  /** Dims a held row's text, not the row: opacity compounds, so a dimmed row around a `disabled:opacity-50` control would fall under the legibility floor. */
  HELD: "opacity-60",
} as const;

/** The number fields. They sit on `ROW_GROUP` (`surface-container`), so each call site passes `host="container"`. */
export const FIELD =
  "font-medium text-[0.875rem] tabular-nums @2xl/card:w-[9.5rem]";

/** The invalid state as an inset ring, not a border, so the box does not move while you type. The token is named, never an alpha of it. */
export const FIELD_INVALID =
  "shadow-[inset_0_0_0_2px_var(--destructive)] focus-visible:ring-destructive/30";

/** The pending-change chip, e.g. `64 → 65`. Rendered `invisible` when clean, not removed, so a row going dirty moves nothing. */
export const DELTA = {
  ROOT: "text-on-surface-variant inline-flex items-center gap-1 rounded-pill bg-surface-container-high px-2 py-0.5 text-[0.6875rem] font-semibold tabular-nums",
  /** Applied when `from === to`. Reserves the slot without drawing it. */
  CLEAN: "invisible",
  ARROW: "opacity-70",
} as const;

/** The footer status line: why Apply is blocked (destructive ink, never a fill), else the unsaved count, else empty. */
export const PROVENANCE = "text-on-surface-variant px-1 text-xs";
export const PROVENANCE_BLOCKED = "text-destructive-on-surface px-1 text-xs";

/** The footer action height, on its own so the footer skeleton mirrors it by reference. */
export const ACTION_HEIGHT = "h-10 pointer-coarse:h-11";

/** The `CardFoot` ghost Discard's hover fill; its shape is `size="action"`. */
export const DISCARD = "hover:bg-surface-container";
