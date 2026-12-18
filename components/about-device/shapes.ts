// About Device: the /about-device family's geometry and tone contract, read by the loaded
// views and their skeletons. The numbers are the system's scale, restated rather than
// imported across route families:
//   104px pinned tile   40px metric row   52px disc   40px control   36px card

// -----------------------------------------------------------------------------
// The page's one state
// -----------------------------------------------------------------------------

/** The three states of the page. `unreachable` covers a failed and an empty response; the page says so once, not per card. */
export type AboutView = "loading" | "loaded" | "unreachable";

// -----------------------------------------------------------------------------
// Page shell
// -----------------------------------------------------------------------------

/** The route wrapper. Every container query on this page keys off `main`. */
export const PAGE_ROOT = "@container/main mx-auto flex flex-col gap-5 p-2";

/** The page header; spacing lives on the flex gap. */
export const PAGE_HEAD = {
  ROOT: "flex flex-col gap-5 @2xl/main:flex-row @2xl/main:items-end",
  TITLES: "flex max-w-[41rem] flex-col gap-1.5",
  TITLE: "text-3xl font-bold tracking-[-0.02em]",
  DESC: "text-on-surface-variant text-sm leading-relaxed text-pretty",
  ACTIONS: "flex flex-wrap items-center gap-2.5 @2xl/main:ml-auto",
} as const;

/** The lucide glyph inside an action pill. */
export const PILL_GLYPH = "size-4";

/** The one spin class, so a refreshing pill has a single spelling to reach. */
export const SPIN = "motion-safe:animate-spin";

/** The peer-card grid. `items-stretch` and the height locks let one card absorb its row-mate's slack, which is why `CARD_BODY` and `GROUP_FILL` exist. */
export const CARD_GRID =
  "grid grid-cols-1 items-stretch gap-5 *:h-full *:*:data-[slot=card]:h-full @3xl/main:grid-cols-2";

/** One grid cell — the motion wrapper the height lock reaches through. */
export const CARD_CELL = "flex min-w-0 flex-col";

// -----------------------------------------------------------------------------
// Band A — the identity tiles
// -----------------------------------------------------------------------------

/** The band header. `min-h` matches the chip's 22px box so the band does not breathe when the chip appears. */
export const BAND = {
  ROOT: "flex flex-col gap-1.5",
  HEAD: "flex min-h-[1.375rem] items-center gap-3 px-1 pb-0.5",
  LABEL: "text-on-surface-variant mr-auto text-xs font-semibold",
  /** The glyph inside the header chip, sized to its 12px text. */
  GLYPH: "size-3",
} as const;

/** The tile box. `ROOT` is pinned at 104px, never floored, so the skeleton handoff cannot jump. Nothing clips: eyebrow, value and caption truncate. */
export const TILE = {
  GRID: "grid grid-cols-1 gap-3.5 @xl/main:grid-cols-2 @5xl/main:grid-cols-4",
  ROOT: "flex h-[6.5rem] items-center gap-3.5 rounded-tile px-5 py-4",
  /** Mirrors ROOT's pinned height, for the skeleton. */
  HEIGHT: "h-[6.5rem]",
  /** The ONLY tile body. There is no `tone` prop anywhere to override it. */
  BODY: "bg-surface-container text-on-surface",
  DISC: "grid size-[3.25rem] flex-none place-items-center rounded-pill",
  /** The lucide glyph inside DISC — 26px, half the disc. */
  GLYPH: "size-[1.625rem]",
  /** The text column inside ROOT. */
  TEXT: "flex min-w-0 flex-1 flex-col gap-[3px]",
} as const;

/** Disc fills, the only colour in the band. Fill pairs, not container pairs: pale containers collapse under deuteranopia. */
export const DISC_TONE = {
  neutral: "bg-surface-container-high text-on-surface-variant",
  success: "bg-success text-success-foreground",
  warning: "bg-warning text-warning-foreground",
} as const;

export type DiscTone = keyof typeof DISC_TONE;

/** The tone transition for the internet tile's disc. Every custom property takes `var()`: the bare-var shorthand compiles to a declaration the browser discards while tsc and the build stay green. */
export const DISC_TRANSITION =
  "transition-[background-color,color] duration-[var(--duration-standard)] ease-[var(--ease-standard)]";

/** The tile eyebrow. The caps live here, not in the copy: `text-transform` is locale-aware and a no-op in zh-CN. */
export const EYEBROW =
  "text-on-surface-variant truncate text-[0.6875rem] font-semibold uppercase tracking-[0.02em]";

/** The tile figure, tabular-nums in the UI face. */
export const VALUE =
  "truncate text-[1.375rem] font-bold leading-[1.1] tracking-[-0.015em] tabular-nums";

/** The figure for a machine string such as a firmware build id. 17px because the mono face runs wider and would truncate. */
export const VALUE_MONO =
  "truncate font-mono text-[1.0625rem] font-semibold leading-[1.1] tracking-[-0.01em]";

/** The caption under a tile figure. ONE spelling. */
export const CAPTION = "text-on-surface-variant truncate text-xs";

/** The placeholder for a value the device does not report; an em dash reads as absence in all five locales. */
export const VALUE_NONE = "—";

/** The band's failure notice. `min-h` matches the tile pin so a failed read does not collapse the page by 104px. */
export const NOTICE = {
  ROOT: "flex min-h-[6.5rem] flex-col items-start gap-3.5 rounded-tile bg-surface-container px-5 py-[1.125rem] @xl/main:flex-row @xl/main:items-center",
  TEXT: "flex min-w-0 flex-1 flex-col gap-0.5",
  TITLE: "text-base font-semibold",
  /** The endpoint that answered, quoted in the machine voice. */
  SUB: "text-on-surface-variant text-[0.8125rem] leading-relaxed text-pretty",
  DETAIL: "font-mono",
} as const;

// -----------------------------------------------------------------------------
// The two peer cards
// -----------------------------------------------------------------------------

/**
 * The peer card shell: `rounded-card`, the whisper shadow, no hairline. The `!` marker must
 * sit inside this literal: `card.tsx` ships `shadow-sm`, tailwind-merge reads an arbitrary
 * shadow as a colour so both survive, and the primitive wins the sort.
 */
export const CARD_SHELL =
  "@container/card gap-5 rounded-card border-0 bg-surface py-6 shadow-[var(--shadow-whisper)]!";

/** Card padding: 28px, matching every sibling surface. */
export const CARD_PAD = "px-7";

/** The card's slack absorber, paired with `GROUP_FILL` on the body inside. */
export const CARD_BODY = "flex min-h-0 flex-1 flex-col";

/** The card title. It wraps rather than truncating, so no `leading-none`. */
export const CARD_TITLE = "min-w-0 text-lg leading-tight";

/** The description ink, passed at every call site: `CardDescription` hardcodes the retired `text-muted-foreground`. */
export const CARD_DESC = "text-on-surface-variant text-sm leading-relaxed";

/** The stack of labelled groups. `flex-1` is the ONE region that absorbs slack. */
export const GROUPS = "flex min-h-0 flex-1 flex-col gap-4";

/** One labelled cluster of metric rows. */
export const GROUP = "flex flex-col gap-1.5";

/** A group's caps label — Local, WWAN, Public, 3GPP release. */
export const GROUP_LABEL =
  "text-on-surface-variant px-1 text-[0.6875rem] font-semibold uppercase tracking-[0.09em]";

/** The rows themselves. The fill is on each ROW, so this stays transparent. */
export const ROW_LIST = "flex flex-col gap-1.5";

/** One metric row: a 40px pill, key left, value right. Pinned, not floored, because the skeleton mirrors it and nothing inside wraps. */
export const ROW = {
  ROOT: "flex h-10 items-center justify-between gap-3 rounded-pill bg-surface-container px-4",
  /** Mirrors ROOT's pinned height, for the skeleton. */
  HEIGHT: "h-10",
  KEY: "text-on-surface-variant text-[0.8125rem] font-semibold leading-5 whitespace-nowrap",
  VALUE:
    "min-w-0 truncate text-right text-[0.8125rem] font-semibold leading-5 tabular-nums",
  /** Identifiers the device emits verbatim (firmware, IMEI, addresses) go in the mono face. */
  VALUE_MONO: "font-mono font-medium",
  /** A value the device does not report: the em dash, in the quieter ink. */
  VALUE_NONE: "text-on-surface-variant",
} as const;

/** Where the public addresses came from, and what an em dash means. */
export const PROVENANCE = "text-on-surface-variant px-1 text-xs text-pretty";

/** A card with nothing to show. It fills (`flex-1`) because the page grid locks the pair to one height. */
export const EMPTY = {
  ROOT: "flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 rounded-tile bg-surface-container px-3 py-[1.625rem] text-center",
  DISC: "grid size-11 flex-none place-items-center rounded-pill bg-surface-container-high text-on-surface-variant",
  GLYPH: "size-5",
  TITLE: "text-[0.9375rem] font-semibold",
  BODY: "text-on-surface-variant max-w-[34ch] text-[0.8125rem] leading-relaxed text-pretty",
} as const;

// -----------------------------------------------------------------------------
// The About QManager band
// -----------------------------------------------------------------------------

/** The full-width band: a peer card's shell, including the `!` whisper. */
export const WIDE = {
  ROOT: "flex flex-col gap-[1.125rem] rounded-card border-0 bg-surface px-7 py-[1.625rem] shadow-[var(--shadow-whisper)]!",
  INNER:
    "flex flex-col gap-[1.125rem] @2xl/main:flex-row @2xl/main:items-start @2xl/main:gap-[1.625rem]",
  /** The 72px plate the product mark sits on. */
  MARK_DISC:
    "grid size-[4.5rem] flex-none place-items-center rounded-pill bg-surface-container",
  MARK: "size-10",
  TEXT: "flex min-w-0 flex-1 flex-col gap-2.5",
  TITLE_ROW: "flex flex-wrap items-center gap-2",
  TITLE: "text-lg font-semibold",
  BODY: "text-on-surface-variant max-w-[70ch] text-sm leading-relaxed text-pretty",
  /** The copyright line: the same body, stepped back rather than re-coloured. */
  LEGAL: "text-on-surface-variant max-w-[70ch] text-sm leading-relaxed opacity-85",
  ACTIONS: "flex flex-wrap gap-2.5 pt-0.5",
  /** The trailing external-link glyph on an outbound pill. */
  EXT_GLYPH: "size-3.5",
} as const;

// -----------------------------------------------------------------------------
// Skeletons
// -----------------------------------------------------------------------------

/** Placeholders read the loaded view's own constants. The row counts mirror the loaded cards (eight in Modem, six in Addresses); a missing row under-states a card by 46px. */
export const SKELETON = {
  /** The band: four boxes wearing the tile's own pin. */
  TILE: `${TILE.HEIGHT} rounded-tile`,
  /** One metric row, wearing the row's own pin. */
  ROW: `${ROW.HEIGHT} rounded-pill`,
  /** How many rows each card stands in for. */
  MODEM_ROWS: 8,
  ADDRESS_ROWS: 6,
} as const;

// -----------------------------------------------------------------------------
// The Credits dialog
// -----------------------------------------------------------------------------

/** Sized by constraint. The marker beats the primitive's responsive max-width; `min()` keeps its mobile inset. */
export const CREDITS = {
  ROOT: "flex w-full max-w-[min(34rem,calc(100%-2rem))]! flex-col gap-[1.125rem] rounded-card p-[1.625rem]",
  /** The right padding reserves the primitive's absolutely-placed close button. */
  HEAD: "flex flex-col gap-1 pr-7 text-left",
  TITLE: "text-lg leading-tight font-semibold",
  DESC: "text-on-surface-variant text-sm leading-relaxed text-pretty",
  LIST: "flex flex-col gap-2",
  /** One credited party: a link row, 64px floor so a longer translation cannot clip. */
  ROW: "flex min-h-16 items-center gap-3.5 rounded-field bg-surface-container px-4 py-2.5 transition-[background-color] duration-[var(--duration-quick)] ease-quick hover:bg-surface-container-high focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring",
  TEXT: "flex min-w-0 flex-1 flex-col gap-px",
  NAME: "text-sm font-semibold",
  ROLE: "text-on-surface-variant text-xs text-pretty",
} as const;
