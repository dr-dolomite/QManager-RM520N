// Ethernet Status: shared geometry and tone contract, imported by every view and skeleton.
// Restated from the cellular tile box, never imported across route families.
//
// The system's numbers: 104px pinned tile, 12px radius, 52px disc, 40px control, 16px card.
// Every tile body is `TILE.BODY` (no tone prop); only the link tile's disc changes colour.
// Radii map by shape role: card 16px (a peer, not `rounded-hero`), tile and group 12px, row 10px.

// -----------------------------------------------------------------------------
// Band A — the live link strip
// -----------------------------------------------------------------------------

/** The band header: label left, the unresponsive chip pushed right. `min-h` matches the chip's 22px box so the band cannot breathe when it appears. */
export const BAND = {
  HEAD: "flex min-h-[1.375rem] items-center gap-3 px-1 pb-0.5",
  /** "Link state" — the thing the chip is a property OF. */
  LABEL: "text-on-surface-variant mr-auto text-xs font-semibold",
  /** The glyph inside the header chip, sized to its 12px text. */
  GLYPH: "size-3",
} as const;

/** `ROOT` is pinned at 104px, not floored: floored tiles measured 95 to 118px against a 92px skeleton. Nothing clips, as eyebrow, value and caption truncate. */
export const TILE = {
  /** Grid wrapper. Container queries, never viewport breakpoints. */
  GRID: "grid grid-cols-1 gap-3.5 @xl/main:grid-cols-2 @5xl/main:grid-cols-4",
  ROOT: "flex h-[6.5rem] items-center gap-3.5 rounded-tile px-5 py-4",
  /** Mirrors ROOT's pinned height, for the skeleton. */
  HEIGHT: "h-[6.5rem]",
  DISC: "grid size-[3.25rem] flex-none place-items-center rounded-pill",
  BODY: "bg-surface-container text-on-surface",
  /** The text column inside ROOT. */
  TEXT: "flex min-w-0 flex-1 flex-col gap-[3px]",
  /** The lucide glyph inside DISC — 26px, half the disc. */
  GLYPH: "size-[1.625rem]",
} as const;

/** Disc fills, the only colour on this strip: fill pairs, never crossed with a container pair. Only the link tile switches at runtime. */
export const DISC_UP = "bg-success text-success-foreground";
export const DISC_DOWN = "bg-destructive text-destructive-foreground";
export const DISC_NEUTRAL = "bg-surface-container-high text-on-surface-variant";

/** The tone transition for the one disc that changes at runtime. Every custom property takes `var()`: Tailwind v4's bare-var shorthand compiles to a declaration the browser drops. */
export const DISC_TRANSITION =
  "transition-[background-color,color] duration-[var(--duration-standard)] ease-[var(--ease-standard)]";

/** The eyebrow above a tile's figure. */
export const EYEBROW =
  "text-on-surface-variant truncate text-[0.6875rem] font-semibold tracking-[0.02em]";

/** The figure: `tabular-nums` in the UI face, never mono, as none of these values is a verbatim identifier. `min-w-0` because the text child truncates. */
export const VALUE =
  "flex min-w-0 items-center gap-2 text-[1.375rem] font-bold leading-[1.1] tracking-[-0.015em] tabular-nums";

/** The truncating text child of a `VALUE` box. */
export const VALUE_TEXT = "truncate";

/** The caption under a figure. */
export const CAPTION = "text-on-surface-variant truncate text-xs";

/** The placeholder for a figure with no reading: an em dash, which needs no translation. */
export const VALUE_NONE = "—";

/** A failed read or a device with no controller: the band goes neutral rather than shimmering, and spans the grid so one message is not repeated four times. */
export const NOTICE_SPAN = "@xl/main:col-span-2 @5xl/main:col-span-4";
export const NOTICE_TITLE = "truncate text-lg font-semibold";

// -----------------------------------------------------------------------------
// Band B — the write card
// -----------------------------------------------------------------------------

/** A peer card, not the anchor. The important marker is required: twMerge reads an arbitrary shadow as a colour, so the primitive's `shadow-sm` would win. */
export const CARD_SHELL =
  "@container/card gap-5 rounded-card border-0 bg-surface py-6 shadow-[var(--shadow-whisper)]!";

/** Card padding: 28px, matching every sibling surface. */
export const CARD_PAD = "px-7";

/** `CardTitle` takes its size from the call site; this one wraps, so `leading-none` goes. */
export const CARD_TITLE = "min-w-0 text-lg leading-tight";

/** One tonal group holding the card's setting rows. */
export const ROW_GROUP = "flex flex-col gap-0.5 rounded-tile bg-surface-container p-1.5";

/** One setting row: a `min-h` floor, not a pin, as it has no skeleton mirror and the consequence sentence wraps on a narrow container. */
export const ROW = {
  ROOT: "flex min-h-[5rem] flex-col gap-3 rounded-field px-4 py-4 @2xl/card:flex-row @2xl/card:items-center @2xl/card:gap-4 @2xl/card:pl-[1.125rem]",
  /** `flex-1` is load-bearing: with `min-w-0` alone the column shrinks to zero against a `flex-none` control and the consequence wraps one word per line. */
  TEXT: "flex min-w-0 flex-1 flex-col gap-1",
  LABEL: "text-[0.9375rem] font-semibold",
  /** Required on every row: it says the link will drop and that you are on it. */
  CONSEQUENCE:
    "text-on-surface-variant text-[0.78125rem] leading-relaxed text-pretty",
  /** The control cluster. `@2xl/card:ml-auto` right-aligns only once side by side. */
  CONTROL: "flex flex-none items-center @2xl/card:ml-auto",
} as const;

/** The speed-limit Select trigger. It sits on `ROW_GROUP` (`surface-container`), so the call site passes `host="container"`. */
export const FIELD =
  "w-full text-[0.84375rem] font-medium @2xl/card:w-auto @2xl/card:min-w-[13.5rem]";

/** The glyph riding inside the trigger during the applying state. */
export const FIELD_GLYPH = "size-3.5";

/** The control box, mirrored by the LAN card's field and footer skeletons. */
export const CONTROL_HEIGHT = "h-10 pointer-coarse:h-11";

// -----------------------------------------------------------------------------
// Page shell
// -----------------------------------------------------------------------------

/** The route wrapper. Container queries key off `@container/main`. */
export const PAGE_ROOT = "@container/main mx-auto flex flex-col gap-5 p-2";

/** The two write cards, stacked until the page is wide enough to set them side by side. */
export const CARD_GRID = "grid grid-cols-1 items-stretch gap-4 @5xl/main:grid-cols-2";
