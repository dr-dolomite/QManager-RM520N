// =============================================================================
// System Settings shared shapes: the geometry and tone constants every card, row and
// skeleton on /system-settings imports, so a skeleton never restates a number
// (Skeleton-Mirror Rule).
//
// The numbers are restated here, not imported from the cellular or local-network
// modules: the system shares its values, not a module.
//   104px pinned tile   12px radius   52px disc   40px control   16px card
//
// Radius roles: 16 card shell (`rounded-card`, every card a peer), 12 tile and row
// group, 10 row and field, 8 skeleton sliver, 999 day pill. `rounded-hero` is the
// one anchor card of a surface; here the anchor is the status band, so it survives
// only on the condition screen.
// =============================================================================

// -----------------------------------------------------------------------------
// Page shell
// -----------------------------------------------------------------------------

/** The route wrapper. Container queries key off `@container/main`. */
export const PAGE_ROOT = "@container/main mx-auto flex flex-col gap-5 p-2";

/** The page header. Spacing lives on the flex gap, not a trailing margin, so it composes. */
export const PAGE_HEAD = {
  ROOT: "flex flex-col gap-5 @3xl/main:flex-row @3xl/main:items-end",
  TITLES: "flex min-w-0 max-w-[41rem] flex-col gap-1.5",
  TITLE: "text-3xl font-bold tracking-[-0.02em]",
  DESC: "text-on-surface-variant text-sm leading-relaxed text-pretty",
  ACTIONS: "flex flex-wrap items-center gap-2.5 @3xl/main:ml-auto @3xl/main:flex-none @3xl/main:flex-nowrap",
} as const;

/** The lucide glyph inside an action pill. */
export const PILL_GLYPH = "size-4";

/**
 * The card grid. `items-stretch` plus the child height lock lets a card absorb its
 * row-mate's slack, which is why `CARD_BODY` and `CONDITION_PANEL.SCREEN` exist.
 */
export const CARD_GRID =
  "grid grid-cols-1 items-stretch gap-5 *:h-full *:*:data-[slot=card]:h-full @3xl/main:grid-cols-2";

/** One grid cell: the motion wrapper `CARD_GRID`'s height lock reaches through. */
export const CARD_CELL = "flex min-w-0 flex-col";

// -----------------------------------------------------------------------------
// Band A — the status band
// -----------------------------------------------------------------------------

/**
 * The band header: label left, the state chip pushed right. `min-h` matches the
 * chip's 22px box so the band does not shift when the chip appears.
 */
export const BAND = {
  HEAD: "flex min-h-[1.375rem] items-center gap-3 px-1 pb-0.5",
  LABEL: "text-on-surface-variant mr-auto text-xs font-semibold",
  /** The glyph inside the header chip, sized to its 12px text. */
  GLYPH: "size-3",
} as const;

/**
 * The tile box. `ROOT` is pinned at 104px, not floored, so the skeleton (which
 * wears `ROOT` itself) hands off to content without a jump. Nothing clips at the
 * pin: eyebrow, value and caption truncate. The grid reflows by its own minimum,
 * not by breakpoints.
 */
export const TILE = {
  // 15rem: at 190px the text column resolved to 107px and the clock figure truncated.
  GRID: "grid gap-3.5 grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]",
  ROOT: "flex h-[6.5rem] items-center gap-3.5 rounded-tile px-5 py-4",
  /** Mirrors ROOT's pinned height, for the skeleton. */
  HEIGHT: "h-[6.5rem]",
  BODY: "bg-surface-container text-on-surface",
  DISC: "grid size-[3.25rem] flex-none place-items-center rounded-pill",
  /** The glyph inside DISC — 26px, half the disc. */
  GLYPH: "size-[1.625rem]",
  /** The text column inside ROOT. */
  TEXT: "flex min-w-0 flex-1 flex-col gap-[3px]",
} as const;

/**
 * Disc fills, the only colour on this band. Fill pairs, not container pairs: pale
 * containers separate in 2 of 10 pairs under deuteranopia, fills in 10 of 10.
 */
export const DISC_TONE = {
  neutral: "bg-surface-container-high text-on-surface-variant",
  // `primary` says a facility is configured and running — never that it is
  // healthy, which is what `success` is for.
  primary: "bg-primary text-primary-foreground",
  success: "bg-success text-success-foreground",
  warning: "bg-warning text-warning-foreground",
  destructive: "bg-destructive text-destructive-foreground",
} as const;

export type DiscTone = keyof typeof DISC_TONE;

/**
 * The tone transition for a disc that changes at runtime. Every custom property
 * takes `var()`: the bare spelling compiles to a declaration the browser discards,
 * so it ships as no transition while tsc, eslint and the build stay green.
 */
export const DISC_TRANSITION =
  "transition-[background-color,color] duration-[var(--duration-standard)] ease-[var(--ease-standard)]";

/**
 * The eyebrow above a tile's figure. `uppercase` lives here, never in the locale
 * leaf: casing in content does not translate.
 */
export const EYEBROW =
  "text-on-surface-variant truncate text-[0.6875rem] font-semibold tracking-[0.02em] uppercase";

/**
 * The figure: `tabular-nums` in the UI face, never `font-mono` (Machine-Voice
 * Rule). `min-w-0` rather than `truncate` because this is a flex box, so the text
 * child truncates.
 */
export const VALUE =
  "flex min-w-0 items-center gap-2 text-[1.375rem] font-bold leading-[1.1] tracking-[-0.015em] tabular-nums";

/** The truncating text child of a `VALUE` box. */
export const VALUE_TEXT = "truncate";

/** The caption under a figure. ONE spelling. */
export const CAPTION = "text-on-surface-variant truncate text-xs";

/** The placeholder for a figure with no reading: an em dash, the same in all five locales. */
export const VALUE_NONE = "—";

// -----------------------------------------------------------------------------
// The cards
// -----------------------------------------------------------------------------

/**
 * The card shell: `rounded-card` and the whisper shadow, no hairline on a tonal
 * surface. The shadow is `!`-marked because `twMerge` reads an arbitrary shadow
 * value as a colour and cannot dedupe it against `card.tsx`'s `shadow-sm`; the
 * primitive would win on Tailwind's name sort.
 */
export const CARD_SHELL =
  "@container/card gap-5 rounded-card border-0 bg-surface py-6 shadow-[var(--shadow-whisper)]!";

/** Card padding: 28px, matching every sibling surface. */
export const CARD_PAD = "px-7";

/** The content box that fills a height-locked cell. */
export const CARD_BODY = "flex min-h-0 flex-1 flex-col";

/**
 * The card's title. `CardTitle` takes its size from the call site, so an unsized
 * one inherits 16px. It wraps rather than truncating, hence `leading-tight`.
 */
export const CARD_TITLE = "min-w-0 text-lg leading-tight";

/** `CardDescription` hardcodes a retired ink, so the ink is written here. */
export const CARD_DESC = "text-on-surface-variant text-sm";

/**
 * Dim ink on a tonal fill: inherit the container's `on-` ink, then step it back.
 * A role token here would be a fill role's ink with nothing under it.
 */
export const META_INK_ON_TONAL = "opacity-90";

/**
 * The in-card notice: a container and its own ink, as a pair. `BOX` carries no
 * fill, because the tone is the caller's (stale in `warning`, failed in
 * `destructive`).
 */
export const NOTICE = {
  BOX: "flex items-start gap-2.5 rounded-field px-4 py-3",
  STALE: "bg-warning-container text-on-warning-container",
  FAILED: "bg-destructive-container text-on-destructive-container",
  /** The leading glyph, nudged onto the first line's optical baseline. */
  GLYPH: "mt-0.5 size-4 flex-none",
  TEXT: "text-[0.8125rem] leading-relaxed text-pretty",
  /** A two-line notice: the sentence, then the machine text under it. */
  STACK: "flex min-w-0 flex-col gap-1",
  /** Backend text quoted inside a notice — machine voice, ink stepped back. */
  DETAIL: `font-mono text-xs leading-relaxed break-words ${META_INK_ON_TONAL}`,
} as const;

/** The timezone-apply warning, hanging under the row that caused it. */
export const TZ_NOTICE =
  "flex flex-col items-start gap-2 rounded-field px-4 pb-4";

/**
 * One tonal group of a card's setting rows: `surface-container`, one step above the
 * card, with every field inside on `surface-container-high`. That ladder is what
 * makes a borderless field legible.
 */
export const ROW_GROUP =
  "flex flex-col gap-0.5 rounded-tile bg-surface-container p-1.5";

/** A card's slack absorber: the page grid locks the cell, the group grows. */
export const GROUP_FILL = "min-h-0 flex-1";

/** The heading over one of a card's row groups. The card's own title stays the card's. */
export const GROUP_LABEL = "text-on-surface-variant px-1 text-xs font-semibold";

/** A password row: label above a full-width field at every width. */
export const STACK_ROW = "flex flex-col gap-2.5 rounded-field px-4 py-4";

/**
 * One setting row. A `min-h` floor, not a pin: no skeleton mirrors a row, and its
 * consequence wraps to two lines on a narrow container.
 *
 * `TEXT` needs `flex-1`, not only `min-w-0`: with `min-w-0` alone the column
 * shrinks to zero against a `flex-none` control and the consequence wraps one word
 * per line, a several-hundred-pixel row that only appears once the control is wide.
 */
export const ROW = {
  ROOT: "flex min-h-[5rem] flex-col gap-3 rounded-field px-4 py-4 @2xl/card:flex-row @2xl/card:items-center @2xl/card:gap-4 @2xl/card:pl-[1.125rem]",
  /**
   * A row whose control is a rail: it never flips beside its label, so the rail has
   * a definite width (see `DAY_PILL.RAIL`). `ROOT` minus its flip utilities,
   * restated so no `twMerge` order decides the layout.
   */
  RAIL_ROOT: "flex min-h-[5rem] flex-col gap-3 rounded-field px-4 py-4",
  TEXT: "flex min-w-0 flex-1 flex-col gap-1",
  LABEL: "text-[0.9375rem] font-semibold",
  /** The consequence sentence. Required on a row that makes a decision. */
  CONSEQUENCE:
    "text-on-surface-variant text-[0.78125rem] leading-relaxed text-pretty",
  /** The control cluster. `@2xl/card:ml-auto` right-aligns only side by side. */
  CONTROL: "flex flex-none items-center @2xl/card:ml-auto",
} as const;

/** A row's label and its unsaved marker, paired tighter than the row's gap. */
export const LABEL_LINE = "flex items-center gap-2";

/** The control height (40px, 44px on a coarse pointer), mirrored by the skeleton placeholders. */
const FIELD_HEIGHT = "h-10 pointer-coarse:h-11";

/**
 * A control that spans its row until the card is wide enough to sit it beside the
 * label. `ROW.CONTROL` is `flex-none`, so the fill has to be asked for.
 */
export const CONTROL_FILL = "w-full @2xl/card:w-auto";

/** The receipt strip under a card's rows, and its skeleton. */
export const RECEIPT_ROW = "flex justify-end px-1";

/**
 * The field's resting width above the row flip. `SKELETON.*.FIELD` bakes it in,
 * because `ROW.CONTROL` is `flex-none` and a bare `w-full` placeholder there
 * resolves to zero.
 */
export const FIELD_WIDTH = "@2xl/card:w-auto @2xl/card:min-w-[13.5rem]";

/**
 * The family's one focus ring: 3px of full-strength `--ring` over a 2px
 * page-coloured gap. Half strength composited to 1.968:1 against its worst ground,
 * under SC 1.4.11's 3:1; the gap keeps it visible on a `bg-primary` control, where
 * `--ring` is the fill's own colour.
 */
export const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

/**
 * The 44px coarse-pointer target, as a pseudo-element overlay rather than a layout
 * box, so the control keeps its painted size and its row keeps its baseline. Same
 * technique as `SWITCH_TARGET` in tower-locking's module.
 *
 * The password eye toggle paints 32x32, under the floor, and cannot grow.
 */
export const COARSE_TARGET =
  "relative before:absolute before:-inset-x-3 before:-inset-y-3.5 before:content-['']";

/**
 * The family's field voice and width; shape and fill come from the primitive.
 * Every field here sits in `ROW_GROUP`, so call sites pass `host="container"`.
 */
export const FIELD = `w-full text-[0.84375rem] font-medium ${FIELD_WIDTH}`;

/** The glyph riding inside a field or trigger. */
export const FIELD_GLYPH = "size-3.5";

/**
 * The day-of-week rail on Scheduled Reboot. Fill carries selection. `OFF` is
 * `surface-container-high`, the field rung for a `ROW` inside `ROW_GROUP`. The
 * coarse-pointer bump reaches the 44px target.
 *
 * The rail is an auto-fit grid, not a wrapping flex row: `flex-wrap` with `flex-1`
 * divides the full width among only the pills that wrapped (measured at 820px: Fri
 * and Sat were 2.4x their peers). A track list fixes every column at one width.
 *
 * `auto-fit` needs a definite width, so the rail rides `ROW.RAIL_ROOT`. Inside the
 * `flex-none` `ROW.CONTROL` it resolves to one track (measured at an 832px card:
 * `50.77px`) and seven pills become seven rows. `w-full` lives here so the constant
 * carries its own definiteness.
 */
const DAY_PILL_HEIGHT = "h-9 pointer-coarse:h-11";

export const DAY_PILL = {
  RAIL: "grid w-full items-center gap-1.5 grid-cols-[repeat(auto-fit,minmax(2.75rem,1fr))]",
  HEIGHT: DAY_PILL_HEIGHT,
  ROOT: `${DAY_PILL_HEIGHT} min-w-0 rounded-pill px-2 text-[0.8125rem] font-semibold transition-[background-color,color] duration-[var(--duration-standard)] ease-[var(--ease-standard)]`,
  ON: "bg-primary text-primary-foreground",
  OFF: "bg-surface-container-high text-on-surface-variant",
} as const;

/**
 * The unsaved marker beside a row's label. It reserves its box: a clean row still
 * renders it under `CLEAN`, so a row turning dirty moves nothing. `invisible`, not
 * an opacity, so a saved row's marker also leaves the accessibility tree.
 */
export const DELTA = {
  ROOT: "text-[0.6875rem] font-semibold uppercase tracking-[0.06em] text-primary",
  CLEAN: "invisible",
} as const;

/**
 * One layer of the autosave receipt. The two share a grid cell, so the strip
 * is max(idle, saving) wide per locale and a save reflows nothing.
 */
export const SAVE_LAYER =
  "col-start-1 row-start-1 flex items-center justify-end gap-1.5 text-on-surface-variant text-xs font-medium transition-opacity duration-[var(--duration-quick)] ease-out";

/**
 * A status chip on a promoted row. `Badge variant="info"` resolves to
 * `bg-primary-container`, the row's own fill, so a stock chip dissolves.
 * Re-grounded on the row's ink at the alpha that measures 1.41:1 fill vs ground
 * (1.39:1 on a plain card). Same technique as `CONDITION_TONE.action`.
 */
export const CHIP_ON_TONAL = "bg-on-primary-container/20";

// -----------------------------------------------------------------------------
// Conditions
// -----------------------------------------------------------------------------

/**
 * What lets a `ConditionScreen` fill a height-locked card: `SCREEN` on the screen's
 * `className`, `CARD_BODY` on the `CardContent`. `min-h-0` lets the flex child
 * absorb rather than overflow.
 */
export const CONDITION_PANEL = {
  SCREEN: "min-h-0 flex-1 justify-center",
} as const;

/**
 * The state block's geometry, restated because `components/cellular/condition-screen.tsx`
 * renders a Material glyph and this is a lucide route (Icon-Boundary Rule). Colour
 * comes from that module's `CONDITION_TONE`, keyed onto `ConditionTone`, so a tone
 * without a role fails the build.
 */
export const CONDITION = {
  ROOT: "flex flex-col items-center gap-3.5 rounded-hero px-8 py-10 text-center",
  DISC: "grid size-14 flex-none place-items-center rounded-pill",
  /** The lucide glyph inside DISC — 26px, half the disc. */
  GLYPH: "size-[1.625rem]",
  TITLE: "text-xl font-semibold tracking-[-0.01em]",
  /** Title and body pair tighter than the block's own gap. */
  TEXT: "flex flex-col gap-1.5",
  /** No ink wash: the token is already measured against its container. */
  BODY: "max-w-[44ch] text-sm leading-relaxed text-pretty",
  /** The retry affordance's geometry; its fill is the tone's `action`. */
  ACTION: "mt-2 h-10 pointer-coarse:h-11 gap-2 rounded-pill px-6 text-sm font-semibold",
} as const;

// -----------------------------------------------------------------------------
// Skeletons
// -----------------------------------------------------------------------------

/**
 * Line boxes — a rendered line's HEIGHT, never its font size. A line of
 * 15px/normal occupies 22px, and 22px is what stands in for it.
 */
const LINE = {
  /** `CARD_TITLE` (18px/tight) and `ROW.LABEL` (15px/normal) both land here. */
  LABEL: "h-[1.375rem] rounded-inline",
  /** `ROW.CONSEQUENCE` at 12.5px/relaxed. */
  CONSEQUENCE: "h-[1.25rem] rounded-inline",
  /** `EYEBROW` at 11px. */
  EYEBROW: "h-[1.0625rem] rounded-inline",
  /** `VALUE` at 22px with 1.1 leading. */
  VALUE: "h-[1.5rem] rounded-inline",
  /** `CAPTION` at 12px. */
  CAPTION: "h-[1.125rem] rounded-inline",
} as const;

/**
 * Placeholders read their geometry from the loaded view's own constants, so a
 * height cannot drift. A row skeleton wears the real `ROW_GROUP` and `ROW.ROOT`, so
 * its height resolves to the real row's. That only holds if the line count matches:
 * a one-line stand-in for a consequence that wraps to two under-states the row by
 * ~21px, and a missing action row under-states the card by its height plus the gap
 * (hence `CONSEQUENCE_2` and the action slivers). The Passwords card has no GET, so
 * it has no skeleton.
 */
export const SKELETON = {
  /** The status band: three tiles, worn inside the real `TILE.ROOT`. */
  TILE: {
    DISC: "size-[3.25rem] flex-none rounded-pill",
    EYEBROW: LINE.EYEBROW,
    VALUE: LINE.VALUE,
    CAPTION: LINE.CAPTION,
  },
  /** Time & Units: three rows, each a label, a consequence and a field. */
  TIME: {
    LABEL: LINE.LABEL,
    CONSEQUENCE: LINE.CONSEQUENCE,
    /** The second line the timezone consequence wraps to at real widths. */
    CONSEQUENCE_2: LINE.CONSEQUENCE,
    FIELD: `${FIELD_HEIGHT} w-full rounded-field ${FIELD_WIDTH}`,
    /** The Save row. Absent from the skeleton, the card jumps by a control height plus its gap. */
    ACTION: `${FIELD_HEIGHT} w-36 rounded-pill`,
  },
  /** Scheduled Reboot: three rows, plus the seven-pill day rail. */
  REBOOT: {
    LABEL: LINE.LABEL,
    CONSEQUENCE: LINE.CONSEQUENCE,
    /** Row 1's consequence wraps to two lines at real card widths. */
    CONSEQUENCE_2: LINE.CONSEQUENCE,
    /** The On/Off pill in row 1's control box, at its natural width. */
    PILL: `${FIELD_HEIGHT} w-36 rounded-pill`,
    /** The autosave receipt strip: a 16px line, shorter than a consequence. */
    RECEIPT: "h-4 w-32 rounded-inline",
    FIELD: `${FIELD_HEIGHT} w-full rounded-field ${FIELD_WIDTH}`,
    /** Wears a `DAY_PILL.RAIL` cell, so it tracks the grid, not a flex basis. */
    DAY: `${DAY_PILL_HEIGHT} min-w-0 rounded-pill`,
    /** The modem-clock reading in the last row. */
    CLOCK: "h-5 w-52 rounded-inline",
  },
  /** Tracked SIMs: the count row in the Device & Units card. */
  SIMS: {
    LABEL: LINE.LABEL,
    ID: LINE.CONSEQUENCE,
    CHIP: "h-[1.375rem] w-20 rounded-pill",
    /** The inline Clear action. */
    ACTION: `${FIELD_HEIGHT} w-28 rounded-pill`,
  },
} as const;

/** The modem-clock figure: a reading, so the UI face with tabular numerals. */
export const CLOCK_VALUE = "text-[0.9375rem] font-semibold tabular-nums";

/**
 * Pill tab rail, active tab filled `primary`. The `dark:` repeats are load-bearing: the
 * primitive's own `dark:` ink/fill out-rank bare utilities.
 */
export const TAB_RAIL = {
  LIST_TWO_UP:
    "grid h-auto w-full grid-cols-2 gap-1 rounded-pill bg-surface-container p-1",
  TRIGGER: [
    "h-9 rounded-pill border-0 px-4 text-sm font-medium pointer-coarse:h-11",
    "text-on-surface-variant hover:text-on-surface dark:text-on-surface-variant dark:hover:text-on-surface",
    "data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none",
    "dark:data-[state=active]:bg-primary dark:data-[state=active]:text-primary-foreground",
    "[transition:color_var(--duration-standard)_var(--ease-standard),background-color_var(--duration-standard)_var(--ease-standard),box-shadow_var(--duration-quick)_ease-out]",
  ].join(" "),
} as const;

// -----------------------------------------------------------------------------
// Config Backup / Restore (ported from QManager v0.1.34)
// -----------------------------------------------------------------------------

/**
 * The section picker: a labelled group per family of settings, each a
 * `ROW_GROUP` of checkbox rows. A checkbox row is a choice, so it carries a
 * second line only when the mutex holds it or restoring it has a consequence.
 */
export const PICK = {
  /** The group's section label, sitting on the card's column edge. */
  LABEL: "text-on-surface-variant px-1 text-xs font-semibold",
  ROW: "flex min-h-11 cursor-pointer items-center gap-3 rounded-field px-3.5 py-2.5 has-[button:disabled]:cursor-default",
  TEXT: "flex min-w-0 flex-1 flex-col gap-0.5",
  NAME: "text-sm font-medium",
  /** Why a row is held, or what restoring it does. */
  WHY: "text-on-surface-variant text-xs leading-relaxed text-pretty",
  /** The group count beside an accordion trigger's label. */
  COUNT: "text-on-surface-variant ml-auto pr-2 text-xs font-medium tabular-nums",
} as const;

/** The match line under the confirm field: ink on the neutral group. */
export const MATCH = {
  ROOT: "flex items-center gap-1.5 text-xs font-medium",
  OK: "text-success-on-surface",
  BAD: "text-destructive-on-surface",
  GLYPH: "size-3.5 flex-none",
} as const;

/**
 * The restore card's one inner container while no backup is open: a centred
 * empty state that also absorbs the row's slack.
 */
export const DROP = {
  ROOT: "flex min-h-0 flex-1 flex-col items-center justify-center gap-3.5 rounded-tile bg-surface-container px-6 py-10 text-center",
  /** Neutral disc: an empty state names no role. */
  DISC: "grid size-14 flex-none place-items-center rounded-pill bg-surface-container-high text-on-surface-variant",
  GLYPH: "size-[1.625rem]",
  TITLE: "text-base font-semibold",
  BODY: "text-on-surface-variant max-w-[36ch] text-sm text-pretty",
} as const;

/** Receipt rows (key left, value right) describing an opened backup. */
export const RECEIPT = {
  ROW: "flex min-h-11 items-center justify-between gap-4 rounded-field px-4 py-2.5",
  KEY: "text-on-surface-variant text-sm",
  VALUE: "min-w-0 truncate text-right text-sm font-semibold tabular-nums",
} as const;

/** An IMEI quoted in a confirm line: an opaque string, so mono. */
export const IMEI_TEXT = "font-mono text-[0.8125rem] font-medium whitespace-nowrap";

/**
 * The Sequenced Pipeline Dialog: a status hero, a determinate fill and a
 * one-level step ledger.
 */
export const PIPELINE = {
  HERO: "flex flex-col items-center gap-3 py-1 text-center",
  /** The role's STRONG fill, keyed by `PIPELINE_TONE`. */
  DISC: "grid size-14 flex-none place-items-center rounded-pill transition-[background-color,color] duration-[var(--duration-standard)] ease-[var(--ease-standard)]",
  GLYPH: "size-7",
  /** Reserves two lines so advancing a step never resizes the dialog. */
  TEXT: "flex min-h-[2.875rem] flex-col justify-center gap-0.5",
  HEADLINE: "text-base font-semibold tracking-[-0.005em]",
  SUB: "text-on-surface-variant text-sm tabular-nums",
  TRACK: "h-2 w-full overflow-hidden rounded-pill bg-surface-container-high",
  FILL: "h-full w-full origin-left rounded-pill",
  LEDGER: "flex max-h-72 flex-col gap-0.5 overflow-y-auto rounded-tile bg-surface-container p-1.5",
  STEP: "flex min-h-10 items-center gap-2.5 rounded-field px-3 py-2 transition-[background-color,color] duration-[var(--duration-standard)] ease-[var(--ease-standard)]",
  /** Highlight-by-Container: the running step is promoted one step. */
  STEP_RUNNING: "bg-primary-container text-on-primary-container",
  STEP_GLYPH: "size-4 flex-none",
  STEP_TEXT: "flex min-w-0 flex-1 flex-col",
  STEP_NAME: "truncate text-sm font-medium",
  /** Ignored / dropped counts under a step's name. */
  STEP_NOTE: "truncate text-xs",
  STEP_DETAIL: "max-w-[45%] flex-none truncate text-xs",
} as const;

export type PipelineTone = "info" | "success" | "warning" | "destructive";

export const PIPELINE_TONE: Record<PipelineTone, { disc: string; fill: string }> = {
  info: { disc: "bg-primary text-primary-foreground", fill: "bg-primary" },
  success: { disc: "bg-success text-success-foreground", fill: "bg-success" },
  warning: { disc: "bg-warning text-warning-foreground", fill: "bg-warning" },
  destructive: {
    disc: "bg-destructive text-destructive-foreground",
    fill: "bg-destructive",
  },
};

/** The create card's picker while the supported-section list loads. */
export const BACKUP_SKELETON = {
  /** Worn inside a real `PICK.ROW`, so the row resolves to its own height. */
  BOX: "size-4 flex-none rounded-inline",
  NAME: "h-5 w-40 max-w-full rounded-inline",
  LABEL: "h-[1.125rem] w-24 rounded-inline",
  /** Rows the skeleton draws: the Connection group, which opens first. */
  ROWS: 6,
} as const;

// -----------------------------------------------------------------------------
// Adaptive Polling
// -----------------------------------------------------------------------------

/** Two columns on a wide card; the On/Off row spans both because it governs the rest. */
export const POLLING_GRID = {
  GROUP: "@5xl/card:grid @5xl/card:grid-cols-2",
  SPAN: "@5xl/card:col-span-2",
} as const;

/** A narrow numeric field with a trailing unit. */
export const SECONDS_FIELD = {
  WRAP: "relative w-full @2xl/card:w-36",
  INPUT: "pr-9 text-[0.84375rem] font-medium tabular-nums",
  UNIT: "text-on-surface-variant pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-xs font-medium",
} as const;

export const SKELETON_POLLING = {
  LABEL: LINE.LABEL,
  CONSEQUENCE: LINE.CONSEQUENCE,
  PILL: `${FIELD_HEIGHT} w-full rounded-pill @2xl/card:w-36`,
  FIELD: `${FIELD_HEIGHT} w-full rounded-field @2xl/card:w-36`,
  ACTION: `${FIELD_HEIGHT} w-28 rounded-pill`,
} as const;

// -----------------------------------------------------------------------------
// Web Port
// -----------------------------------------------------------------------------

/** The two port rows always stack: the card is half width on Device Access. */
export const PORT_GRID = "grid grid-cols-1 content-start gap-0.5";

export const PORT_FIELD =
  "w-full text-[0.84375rem] font-medium tabular-nums @2xl/card:w-28";

export const SKELETON_WEB_PORT = {
  LABEL: LINE.LABEL,
  CONSEQUENCE: LINE.CONSEQUENCE,
  FIELD: `${FIELD_HEIGHT} w-full rounded-field @2xl/card:w-28`,
  ACTION: `${FIELD_HEIGHT} w-28 rounded-pill`,
} as const;
