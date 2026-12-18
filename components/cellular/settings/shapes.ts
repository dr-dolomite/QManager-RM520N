import type { BadgeVariant } from "@/components/ui/badge";
import type { MaterialSymbolName } from "@/components/ui/material-symbol";

// Cellular settings: shared geometry and tone contract for the five routes under
// `/cellular/settings/` (basic settings, APN Management, Network Priority, IMEI Settings,
// Blocked Networks). Every consumer, skeletons included, imports from here (Skeleton-Mirror
// Rule); what is true of one page stays in that page's module.
//
// Radii map by shape role, not nearest number: card shell `rounded-card` (16px), row group
// `rounded-tile` (12px), promoted row `rounded-field`, chips and segments `rounded-pill`. A
// promoted row stays a step tighter than the group around it (Radius-Follows-Size).
//
// Tone: rows stay neutral at rest and while dirty. `DELTA_CHIP` ("SIM 1 -> SIM 2") is the one
// indicator of an unsaved edit, since a `bg-primary` pill already says it. The promote-on-dirty
// fill and its `_ON_FILL` control twins were retired 2026-08-30 (see
// docs/reference/cellular-settings-family.md, "Rows are neutral..."). No row carries a
// border; rows are separated by a hairline divider inside the group.

// -----------------------------------------------------------------------------
// Page + card shells
// -----------------------------------------------------------------------------

/** The route wrapper. Container queries key off `@container/main`. */
export const PAGE_ROOT = "@container/main mx-auto flex flex-col gap-6 p-2";

/**
 * A write column beside the read-only workbench that feeds it: the workbench generates an
 * identifier the user types into the write field, so both stay on screen.
 *
 * The row template is the fix, not `items-start`. With both tracks `auto`, a spanning item's
 * height is distributed across the tracks it spans, so a tall workbench opened a ~90px void
 * between "Device IMEI" and "Backup IMEI". `grid-rows-[auto_1fr]` sizes row 1 to the device
 * card alone, so the gap below it is exactly `gap-4`, and row 2 absorbs the surplus by
 * stretching the backup card.
 *
 * The height lock is safe here by arithmetic: with the workbench's prefix row retired the
 * columns land within a few tens of pixels. It spends residual slack on purpose (see
 * `CARD_BODY_FILL`); if a future row pushes one column well past the other, revisit it.
 * Scoped to `@4xl/main` with its spans; stacked, there is nothing to distribute.
 */
export const WORKBENCH_SPLIT =
  "grid grid-cols-1 gap-4 @4xl/main:grid-cols-[1.35fr_1fr] @4xl/main:grid-rows-[auto_1fr]";

/** Wraps a grid cell so the stretched row height reaches the `Card` inside it (DESIGN.md > Layout > "Equal heights are explicit"). */
export const CARD_CELL = "h-full *:data-[slot=card]:h-full";

/**
 * The body of a card height-locked to a taller sibling, plus the anchor for its slack. A
 * stretched card grows at the bottom, so `BODY` (on `CardContent`) claims the growth and
 * `TAIL` pushes the card's standing footnote to the bottom edge. Apply `TAIL` only to a
 * genuine card-level footnote.
 */
export const CARD_BODY_FILL = {
  BODY: "flex-1",
  TAIL: "mt-auto",
} as const;

/** A card on this surface. Peer role — no hero anchor here. */
export const CARD_SHELL =
  "@container/card gap-5 rounded-card border-0 bg-surface py-6 shadow-[var(--shadow-whisper)]";

/** Card padding: 28px, matching the sibling `/cellular/` surfaces. */
export const CARD_PAD = "px-7";

/**
 * A peer card's title: the Title step (18px) plus `min-w-0`. `CardTitle` ships no size, so
 * an unsized one inherits 16px and flattens the ramp. `min-w-0` lets a long title (Italian)
 * wrap inside the grid track instead of widening it; it wraps rather than truncating, so
 * `leading-none` goes.
 */
export const CARD_TITLE = "min-w-0 text-lg leading-tight";

// -----------------------------------------------------------------------------
// Band A — the live-state strip
// -----------------------------------------------------------------------------

/**
 * The four glance tiles that replaced the 826-line "Current Connection" hero. A settings
 * surface answers "what is this modem set to, and what happens if I touch this?", where the
 * hero led with AMBR, which no writable field can move. Geometry comes from
 * `components/cellular/tile-shape.ts` (the 104px pin, the 52px disc), and the tone rule from
 * `radio/summary-tiles.tsx` Gen 5: `BODY` is the only body fill and every hue lives on a
 * `DISC_*` key.
 *
 * One clock: every fact is read from the poller snapshot, so the freshness chip in `HEAD` is
 * honest for the band; the settings-GET rate ceiling is a separate band with its own
 * provenance line. The SIM tile overlaps the `sim_slot` control on purpose: the tile is the
 * slot the modem is on, the control the slot the user asked for, and during the ~35s apply
 * they disagree. The empty state is per tile (a modem with no carrier name is a successful
 * read); a failed read takes `NOTICE_*`.
 */
export const STRIP = {
  /** The band header. Label left, freshness chip pushed right by `mr-auto`. */
  HEAD: "flex items-center gap-3 px-1 pb-0.5",
  /** "Live state" — the thing the freshness chip is a property OF. */
  HEAD_LABEL: "text-on-surface-variant mr-auto text-xs font-semibold",
  /** The tile's text column, inside `TILE_SHAPE.ROOT`. */
  TEXT: "flex min-w-0 flex-1 flex-col gap-[3px]",
  EYEBROW:
    "text-on-surface-variant truncate text-[0.6875rem] font-semibold tracking-[0.02em]",
  /** The figure: `tabular-nums`, not `font-mono` (a slot number and a count are figures, Machine-Voice Rule). `min-w-0`, with truncation on the text child `VALUE_TEXT`. */
  VALUE:
    "flex min-w-0 items-center gap-2 text-[1.375rem] font-bold leading-[1.1] tracking-[-0.015em] tabular-nums",
  /** The same figure when it is an identifier the device emits verbatim (the APN, only): mono is wider, so it drops a step to keep a 21-character APN inside the 104px tile. */
  VALUE_MONO:
    "flex min-w-0 items-center gap-2 font-mono text-[1.125rem] font-bold leading-[1.1] tracking-[-0.01em]",
  /** The truncating text child of either VALUE box. */
  VALUE_TEXT: "truncate",
  CAPTION: "text-on-surface-variant truncate text-xs",
  /** Every tile body on this strip, with no `tone` prop: making the wrong thing unreachable beats a comment (see Gen 5 in `radio/summary-tiles.tsx`). */
  BODY: "bg-surface-container text-on-surface",
  /** The glyph inside `TILE_SHAPE.DISC`. */
  GLYPH: 28,
  /**
   * Disc fills, the only colour on the strip. Each is a fill pair (`bg-X` +
   * `text-X-foreground`), never crossed with a container pair. An unidentified radio
   * (`network.type === ""`) takes the neutral disc and never the 5G blue (Identity-Chip Rule).
   */
  DISC_NR: "bg-primary text-primary-foreground",
  DISC_LTE: "bg-lte text-lte-foreground",
  DISC_SPATIAL: "bg-spatial text-spatial-foreground",
  DISC_NEUTRAL: "bg-surface-container-high text-on-surface-variant",
  /** A failed read: the band keeps the family box and goes neutral, not a skeleton, which would promise data on its way. No freshness chip, since there is no reading for it to describe. */
  NOTICE_SPAN: "@xl/main:col-span-2 @5xl/main:col-span-4",
  NOTICE_TITLE: "truncate text-lg font-semibold",
} as const;

// -----------------------------------------------------------------------------
// Band A2 — the rate-ceiling disclosure
// -----------------------------------------------------------------------------

/**
 * AMBR, demoted from headline to a summary line with the per-bearer detail behind a
 * disclosure. The governing pair is always visible; the per-bearer table (a fact no control
 * here can change) opens on click. The band owns its own clock: the figures come from the
 * settings GET, read on mount and around a save, so the provenance line sits under them and
 * no chip claims liveness. The panel animates `grid-template-rows`, which `MotionConfig`
 * cannot see, so the consumer reads `useMotionReduced()` and drops `PANEL_MOTION`.
 */
export const RATE_CEILING = {
  ROOT: "overflow-hidden rounded-tile bg-surface-container",
  /**
   * The always-visible summary. A real `<button>`, so it is keyboard-reachable
   * and announces its own expanded state.
   */
  SUMMARY:
    "flex w-full items-center gap-3.5 bg-transparent px-5 py-4 text-left",
  /**
   * A 40px disc, one step below the strip's 52px: a summary line, not a tile. Downlink
   * rose, not an identity hue, because a rate ceiling belongs to no radio and painting it
   * after the governing radio would change colour on a handover.
   */
  DISC: "grid size-10 flex-none place-items-center rounded-pill",
  DISC_RATE: "bg-downlink text-downlink-foreground",
  /** The same disc on a FAILED read — neutral, never a hue over absent data. */
  DISC_NEUTRAL: "bg-surface-container-high text-on-surface-variant",
  GLYPH: 22,
  TEXT: "flex min-w-0 flex-1 flex-col gap-[3px]",
  EYEBROW:
    "text-on-surface-variant truncate text-[0.6875rem] font-semibold tracking-[0.02em]",
  /** The governing pair, and the tag naming which radio it belongs to. */
  VALUE:
    "flex min-w-0 flex-wrap items-center gap-2 text-[1.125rem] font-bold leading-[1.1] tracking-[-0.01em] tabular-nums",
  CHEVRON:
    "text-on-surface-variant ml-auto flex-none transition-transform duration-[var(--duration-standard)] ease-[var(--ease-standard)]",
  CHEVRON_OPEN: "rotate-180",
  /** The 0fr -> 1fr row. The row value is state, set at the call site; this carries the clock, dropped under reduced motion. */
  PANEL: "grid",
  PANEL_MOTION:
    "transition-[grid-template-rows] duration-[var(--duration-emphasized)] ease-[var(--ease-emphasized)]",
  /** `min-h-0` is what lets the 0fr row actually collapse. */
  PANEL_CLIP: "min-h-0 overflow-hidden",
  INNER: "grid grid-cols-1 gap-3.5 px-5 pb-5 @2xl/main:grid-cols-2",
  /**
   * One radio's block. `bg-surface` inside `bg-surface-container` steps back down to the
   * page ground, so two nested neutrals stay legible without a hairline. `rounded-field`
   * is a step tighter than the panel's `rounded-tile` (Radius-Follows-Size). Not an
   * identity fill, which would bring back the "large empty slab"; identity is an outline
   * `Tag` in the block header (Two-Form Rule), which survives grayscale.
   */
  BLOCK: "flex flex-col gap-2.5 rounded-field bg-surface p-4",
  /** The block heading, 14px bold: an 18px heading would compete with the figure the summary line above it leads with. */
  BLOCK_TITLE: "min-w-0 truncate text-sm font-bold",
  /** The in-force marker, pushed to the block header's end. */
  BLOCK_MARK: "ml-auto flex-none",
  /** The band's provenance sentence, and each block's own. */
  PROVENANCE: "text-on-surface-variant text-xs leading-[1.6] text-pretty",
  /** Mirrors the summary row's resolved height and radius: `py-4` either side over a 40px disc, taller than the eyebrow and value column (39px). */
  HEIGHT: "h-[4.5rem] rounded-tile",
} as const;
// -----------------------------------------------------------------------------
// The governing-block marker
// -----------------------------------------------------------------------------

/**
 * Which rate block governs the bearer the modem is using. LTE AMBR governs `LTE` and
 * `5G-NSA` (NSA's NR leg has no AMBR of its own); NR5G AMBR governs `5G-SA` only. Both
 * blocks render, so the one in force needs a marker, and it must not be a hue alone or a
 * status role (`success` would claim health; governance is not health). It is a glyph plus a
 * word in two shapes, a filled chip against plain text, which survives grayscale. The chip
 * wears its block's radio fill pair, the only filled radio hue in the disclosure. The idle
 * block says so in words too, so absence is not the signal.
 */
export const GOVERNING_MARK = {
  CHIP: "inline-flex h-[1.375rem] flex-none items-center gap-1.5 rounded-pill px-2.5 text-[0.6875rem] font-semibold",
  ON_LTE: "bg-lte text-lte-foreground",
  ON_NR: "bg-primary text-primary-foreground",
  /** The non-governing state: no chip, no fill, the block's own ink dimmed. */
  IDLE: "inline-flex flex-none items-center gap-1.5 text-[0.6875rem] font-semibold opacity-90",
  GLYPH: 13,
} as const;

/** Glyphs. Both already in the font subset — this change adds no glyph. */
export const GOVERNING_GLYPH = {
  governing: "check_circle",
  idle: "do_not_disturb_on",
} as const satisfies Record<string, MaterialSymbolName>;

// -----------------------------------------------------------------------------
// The per-slot SIM chip (dual-slot readout)
// -----------------------------------------------------------------------------

/**
 * One physical SIM slot in the live-state strip's SIM tile caption: which slot, and the tail
 * of the card in it. It renders the slot the tile is not about: the tile states the slot the
 * modem is switched to (poller), this chip what is in the other (settings GET). The sources
 * may disagree for the ~35s a slot apply takes, so the ACTIVE leg is live code. Built to
 * `GOVERNING_MARK`'s rule, not a status role: a standby SIM or an empty slot is a
 * configuration, not a fault. The operative peer is a filled chip with its own glyph against
 * plain text with another, so the pair survives grayscale. The fill pair declares its own
 * ink. The peer slot always renders, so absence is not the signal; nothing renders only when
 * `dual_slot` is absent from the GET.
 */
export const SLOT_CHIP = {
  /** The slot the modem is switched to. */
  ACTIVE:
    "inline-flex h-[1.375rem] flex-none items-center gap-1.5 rounded-pill bg-primary px-2.5 text-[0.6875rem] font-semibold text-primary-foreground",
  /** Every other slot: no chip, no fill, the column's quieter ink. */
  IDLE: "text-on-surface-variant inline-flex flex-none items-center gap-1.5 text-[0.6875rem] font-semibold",
  /** The masked ICCID tail: a raw device identifier, so `font-mono`, and `tabular-nums` so two slots' tails align. */
  ICCID: "font-mono tabular-nums",
  GLYPH: 13,
} as const;

/** Glyphs for a slot chip. Presence and activity share one glyph slot: a 13px chip has room for one mark, and the tail text states occupancy in words. */
export const SLOT_GLYPH = {
  /** Switched to, card present. */
  active: "check_circle",
  /** Card present, standing by. */
  present: "sim_card",
  /** No ICCID reported for this slot. */
  empty: "sim_card_alert",
} as const satisfies Record<string, MaterialSymbolName>;

/** The glyph inside a `size="action"` button, named so Blocked Networks' `17` (three sites) and `14` (one) are two roles, not four sizes. */
export const PILL_ACTION_GLYPH = 17;

/**
 * A 24px icon button inside a readout pill (the copy-this-value affordance). It cannot be a
 * coarse-pointer `size-11` icon action, which would be taller than the pill; an inset
 * `::before` overlay gives a 44px hit area that overhangs the pill invisibly while the
 * control stays 24px. Its hover tint takes the `quick` clock through `var()`: Tailwind v4
 * compiles a bare-var duration arbitrary to an invalid `transition-duration` the browser
 * drops, so every arbitrary custom property here takes `var()`.
 */
export const READOUT_ICON_ACTION = [
  "relative grid size-6 flex-none place-items-center rounded-pill",
  "text-on-surface-variant transition-colors duration-[var(--duration-quick)] ease-[var(--ease-standard)]",
  "before:absolute before:-inset-2.5 before:content-['']",
  "hover:text-on-surface focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
].join(" ");

/** The glyph inside a `READOUT_ICON_ACTION`, sized to the 13px value beside it. */
export const READOUT_ICON_GLYPH = 16;

/**
 * The compact action that rides inside a `TonalBanner`'s copy. A `size="action"` pill would
 * out-weigh the sentence and push the banner past the card row above it; 32px on the Label
 * step is the shorter twin and keeps the pill radius. Promoted because the same string was
 * typed three times (twice on APN Management, once on the settings index); the third site
 * adds `underline-offset-4` and is not swept in.
 */
export const BANNER_ACTION = "h-8 px-3 text-xs font-semibold";

/**
 * The action row below a `ConditionScreen`, inside the same card. Centred, because a
 * right-aligned action under a centred block reads as belonging to something else; stacked
 * below `@lg/card` so a phone gets full-width targets (the primary action is destructive).
 */
export const CONDITION_ACTIONS =
  "flex flex-col gap-2.5 @lg/card:flex-row @lg/card:justify-center";

/**
 * An inline text link inside a `CardDescription`. `--primary` is the only hue that acts, so
 * a link is brand-inked; the pill focus ring keeps it consistent with every other focusable
 * thing here.
 */
export const INLINE_LINK =
  "text-primary inline-flex items-center gap-1 rounded-pill font-medium underline underline-offset-4 focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none";

/** The glyph inside an `INLINE_LINK` — sized to the 14px body it rides on. */
export const INLINE_LINK_GLYPH = 14;

/**
 * A standing footnote beneath a card: a fact about how the feature works that is always
 * true. Not a `TonalBanner`, which is its state ("the tint is the message"); a
 * permanently tinted block is wallpaper in a role reserved for states. It sits on the
 * neutral container step with `ConditionScreen`'s neutral disc pair. `text-sm`, not the
 * consequence step: a standalone paragraph, and DESIGN.md's Don'ts name 13px prose outside
 * a dense metric row.
 */
export const CARD_FOOTNOTE = {
  ROOT: "flex items-start gap-3 rounded-tile bg-surface-container px-4 py-3.5",
  DISC: "bg-surface-container-high text-on-surface-variant grid size-8 flex-none place-items-center rounded-pill",
  GLYPH: 18,
  BODY: "text-on-surface-variant min-w-0 text-sm leading-relaxed text-pretty",
} as const;

// -----------------------------------------------------------------------------
// The settings row group (the Pixel Settings pattern)
// -----------------------------------------------------------------------------

/**
 * One tonal group holding hairline-separated setting rows. `p-1.5` is the group padding that
 * lets a promoted row inset visibly instead of reading as the group changing colour.
 */
export const ROW_GROUP = {
  ROOT: "flex flex-col gap-0.5 rounded-tile bg-surface-container p-1.5",
  /** The hairline between two rows, inset from the group edge so it is not a full-bleed rule. Hidden next to a promoted row. */
  DIVIDER: "mx-4 h-px bg-surface-container-high",
} as const;

/**
 * One setting row. The delta chip ("SIM 2 -> SIM 1") rides the label's line inside
 * `LABEL_ROW`, `invisible` and zero-width on a clean row, so on every row this surface
 * renders it adds nothing to the height in either state. The residual: the label may wrap
 * (`min-w-0`, never truncated), so the longest Italian label ("Rilevamento sostituzione SIM a
 * caldo", ~270px) beside the ~120px chip in a text column under ~400px, a phone only, can
 * gain a line on promotion.
 *
 * `ROOT` takes a `min-h` floor, not a fixed height, because the consequence wraps on narrow
 * containers. Derived: label row 22 + gap 4 + consequence 20 = 46, plus `py-4` x2 = 78 -> 5rem.
 */
export const SETTING_ROW = {
  ROOT: "flex min-h-[5rem] flex-col gap-3 rounded-field px-4 py-4 @2xl/card:flex-row @2xl/card:items-center @2xl/card:gap-4 @2xl/card:pl-[1.125rem]",
  /** Mirrors ROOT's resolved floor, for the skeleton. */
  HEIGHT: "h-[5rem]",
  /**
   * The label + consequence column. `flex-1` is load-bearing: with `min-w-0` alone it
   * shrinks to zero against a `flex-none` control and the consequence wraps one word per
   * line (a ~500px row), which only shows when the control happens to be wide. `gap-1` is the
   * whole distance between a title and its sentence; the group's hairlines separate decisions.
   */
  TEXT: "flex min-w-0 flex-1 flex-col gap-1",
  /**
   * The label's own line, carrying the delta chip. `min-h` matches
   * `SETTING_ROW_DIRTY.DELTA_CHIP`'s height so the row cannot breathe when the chip appears,
   * and `items-center` puts the pill on the optical centre of the line box.
   */
  LABEL_ROW: "flex min-h-[1.375rem] min-w-0 items-center gap-2",
  LABEL: "text-[0.9375rem] font-semibold",
  /** The one-line consequence, required on every row: it makes a row a decision rather than a field. */
  CONSEQUENCE:
    "text-on-surface-variant text-[0.78125rem] leading-relaxed text-pretty",
  /** The control cluster. `@2xl/card:ml-auto` right-aligns only once side by side. */
  CONTROL: "flex flex-none items-center @2xl/card:ml-auto",
} as const;

/**
 * The line a write card shows instead of its rows when the modem was never read: one quiet
 * sentence in one row's slot. The loading branch is `isLoading || !draft || !settings`, and
 * on a failed read `settings` stays `null`, so both cards held a skeleton forever, a promise
 * of data that is broken. It is quiet, not a second alarm: the route shell already renders
 * the `destructive` `TonalBanner` with retry, so this says only why this card has nothing, in
 * no role colour. A later failed re-read keeps the previous snapshot and the banner says it
 * may be stale. It composes `SETTING_ROW.ROOT`'s box and `CONSEQUENCE`'s ink, so it cannot
 * drift from the rows it replaces.
 */
export const CARD_NOTICE = `${SETTING_ROW.ROOT} ${SETTING_ROW.CONSEQUENCE}`;

/**
 * Tone for a row holding an unsaved edit. The row no longer promotes: `DELTA_CHIP` is the
 * sole indicator (see the header's tone note). `CONSEQUENCE_ON_FILL` survives as ink on
 * `primary-container` for a permanent accent block (`imei-tools-card.tsx`'s check-digit
 * cell); its name does not imply a dirty row.
 */
export const SETTING_ROW_DIRTY = {
  /** Ink for text sitting on a permanent `bg-primary-container` block. */
  CONSEQUENCE_ON_FILL:
    "text-[0.78125rem] leading-relaxed text-pretty opacity-90",
  /**
   * The "before -> after" chip. Machine voice: literal setting values, so `font-mono`
   * here and nowhere else in the row. It rides the label's line inside
   * `SETTING_ROW.LABEL_ROW` and renders on a clean row too, `invisible` (zero width).
   * `flex-none`, so it never shrinks to a half-width wrong pending value.
   */
  DELTA_CHIP:
    "inline-flex h-[1.375rem] w-fit flex-none items-center rounded-pill bg-primary px-2.5 font-mono text-[0.6875rem] font-semibold text-primary-foreground",
} as const;

/** The type every control on this surface speaks in. */
const CONTROL_TEXT = "text-[0.84375rem] font-medium";

/**
 * Layout and voice for a `SelectTrigger`; shape and fill come from the primitive.
 * Inside a `ROW_GROUP` pass `host="container"` (The Field-Step Rule).
 */
export const SELECT_TRIGGER = `${CONTROL_TEXT} w-full @2xl/card:w-auto`;

/** The machine voice: mono and tracked for a verbatim device identifier, with the placeholder back in the interface voice. */
const FIELD_VOICE = [
  "font-mono tracking-[0.06em] tabular-nums",
  "placeholder:font-sans placeholder:tracking-normal",
].join(" ");

/**
 * An `<Input>` on this surface. Compose with a width; `host="container"` inside a `ROW_GROUP`.
 * The `md:` size restates the primitive's own `md:text-sm`, which an unprefixed size cannot displace.
 */
export const FIELD_SHELL = `${SELECT_TRIGGER} md:text-[0.84375rem] ${FIELD_VOICE} aria-invalid:ring-[3px] aria-invalid:ring-destructive/40`;

/** The field's own cluster: full width while the row is stacked, natural width from `@2xl/card`, the step `SETTING_ROW` turns on, so both change shape together. */
export const FIELD_CLUSTER =
  "flex w-full items-center gap-2.5 @2xl/card:w-auto";

/**
 * The "12/15" digit counter beside a fixed-length identifier field. Sans, not mono: the field
 * is the device's verbatim string, the count is the interface speaking about it
 * (Machine-Voice Rule). `tabular-nums` stops reflow past 9.
 */
export const FIELD_COUNTER =
  "text-on-surface-variant flex-none text-[0.78125rem] tabular-nums";

/**
 * An identifier field whose actions ride inside it: one row, one box ("Check a number").
 * Folded in, copy and "Look up online" bracket the value instead of reading as a section
 * toolbar. The box is the canon field drawn by hand and sits on the card, so its fill is
 * `surface-container`. The focus ring is on the shell (`has-[input:focus-visible]`), because
 * the input is transparent and a ring on it would trace a rectangle through the box. The lead
 * label hides below `@md/card` (the step `BREAKDOWN.GRID` uses): a 15-digit mono identifier,
 * a labelled pill and a copy target will not fit a phone. `aria-label` is unconditional.
 */
export const CHECK_GROUP = {
  ROOT: [
    "h-10 pointer-coarse:h-11 rounded-field border border-transparent bg-surface-container",
    "flex w-full items-center gap-1 pr-3 pl-1",
    "has-[input:focus-visible]:ring-[3px] has-[input:focus-visible]:ring-ring has-[input:focus-visible]:ring-offset-2 has-[input:focus-visible]:ring-offset-background",
  ].join(" "),
  /** The value itself: transparent, unringed, and the only thing that grows. */
  INPUT: [
    CONTROL_TEXT,
    FIELD_VOICE,
    "min-w-0 flex-1 bg-transparent px-2.5 outline-none",
    "disabled:cursor-not-allowed disabled:opacity-50",
  ].join(" "),
  /**
   * The leading action: 32px inside the 40px shell, inset 4px at left. It stays 32px on a
   * coarse pointer (shell 44px); the overlay below buys the 44px target. Ink is
   * `text-primary-on-surface`: `text-primary` on `surface-container-high` is 4.18:1 in dark
   * mode, under the 4.5:1 floor. The `hover:` restatement stops `ghost`'s
   * `hover:text-accent-foreground` changing the ink.
   */
  LEAD: [
    "relative h-8 pointer-coarse:h-8 flex-none gap-1.5 px-3",
    "text-[0.78125rem] font-semibold",
    "text-primary-on-surface hover:text-primary-on-surface",
    // The 44px target is an inset overlay, not a taller pill: `ICON_ACTION`'s `size-11` would
    // burst the shell. It grows down, up and left, never right, so it does not overhang the
    // input beside it. 6px is the shell's dead space above and below the 32px lead at 44px.
    "before:absolute before:-inset-y-[6px] before:-left-1 before:right-0 before:content-['']",
  ].join(" "),
  /** The glyph inside `LEAD`, sized to the 12.5px label beside it. */
  LEAD_GLYPH: 15,
  /** Hides the lead's label where the row cannot afford it. */
  LEAD_LABEL: "hidden @md/card:inline",
} as const;

/**
 * Inline validation copy on a plain card. `--destructive` is the strong fill; tinted error
 * text on a card is the `--{role}-on-surface` slot, the most common contrast failure in this
 * system and worst in dark mode. `FieldError` hardcodes `text-destructive`, so this is passed
 * as a `className` override: `field.tsx` is shared with unconverted surfaces.
 */
export const INLINE_ERROR = "text-destructive-on-surface";

/** A hairline rule between sections INSIDE a card, not between rows. */
export const SECTION_DIVIDER = "h-px bg-surface-container-high";

/**
 * The heading of a section INSIDE a card. It reads at `SETTING_ROW.LABEL`'s size but is its
 * own export, so a change aimed at one row label cannot retune it.
 */
export const SECTION_LABEL = "text-[0.9375rem] font-semibold";

/**
 * Progressive disclosure: the 0fr -> 1fr grid row, since a height cannot be animated with
 * the transform-and-opacity vocabulary the canon allows (as `RATE_CEILING.PANEL`). The parent
 * animates `grid-template-rows` and the child clips. `emphasized` is right here because a
 * container is changing size. Reduced motion is carried by `motion-safe`. The row VALUE
 * belongs at the call site: it is state, not geometry.
 */
export const REVEAL = {
  ROOT: "grid motion-safe:transition-[grid-template-rows] motion-safe:duration-[var(--duration-emphasized)] motion-safe:ease-[var(--ease-emphasized)]",
  OPEN: "grid-rows-[1fr]",
  CLOSED: "grid-rows-[0fr]",
  /** `min-h-0` is what lets the 0fr row actually collapse. */
  CLIP: "min-h-0 overflow-hidden",
} as const;

/**
 * The three cells an IMEI decomposes into: type allocation code, serial, check digit. The
 * breakpoint is costed against the workbench card (~40% of the content column), where the
 * old `@2xl/card` step never fired; `@md/card` (448px) clears an 8-digit TAC in 13px mono
 * (Grid-Step-Costing Rule).
 */
export const BREAKDOWN = {
  GRID: "grid grid-cols-1 gap-1.5 @md/card:grid-cols-3",
  CELL: "flex flex-col gap-0.75 rounded-field px-4 py-3",
  /** The two derived-from-nobody cells: neutral ground. */
  CELL_NEUTRAL: "bg-surface-container",
  /**
   * The check digit, the only part the machine derives and the part the Luhn test judges.
   * A neutral fill plus an inset ring, with the verdict also printed as text so colour never
   * carries it alone.
   */
  CELL_VALID: "ring-2 ring-inset ring-success",
  CELL_INVALID: "ring-2 ring-inset ring-destructive",
} as const;

// -----------------------------------------------------------------------------
// The apply footer (`apply-foot.tsx`)
// -----------------------------------------------------------------------------

/** Placeholder pills for an `ApplyFoot` while the card loads. */
export const APPLY_FOOT_SKELETON = {
  DISCARD: "h-10 pointer-coarse:h-11 w-24 rounded-pill",
  SAVE: "h-10 pointer-coarse:h-11 w-36 rounded-pill",
} as const;

/**
 * The step ledger the footer status becomes while applying. A slot change holds the modem
 * ~35s (radio cycle, up to ten read-backs, an 8s recovery wait), and a spinning button reads
 * as a hang. Progress is dots plus a spinner, never a fill bar (Loader-and-Dots Rule).
 */
export const APPLY_LEDGER = {
  ROOT: "flex flex-wrap items-center gap-x-4 gap-y-1",
  STEP: "flex items-center gap-2",
  DOT: "size-1.5 flex-none rounded-pill",
  DOT_PENDING: "bg-outline",
  DOT_ACTIVE: "bg-primary",
  DOT_DONE: "bg-success",
} as const;

// -----------------------------------------------------------------------------
// The read-only "What the modem reports now" card
// -----------------------------------------------------------------------------

/** A fact row, label left and value right. No dot separators between facts (No-Dot-Separator Rule); `VALUE_GROUP` spaces them. */
export const READOUT_ROW = {
  LIST: "flex flex-col gap-1",
  ROOT: "flex min-h-10 items-center gap-3 rounded-pill bg-surface-container px-4 py-2",
  LABEL: "text-on-surface-variant flex-none text-[0.8125rem]",
  /** Multiple facts in one value cell, spaced rather than punctuated. */
  VALUE_GROUP: "ml-auto flex min-w-0 items-center gap-2.5",
  /** Machine strings: identifiers, MCCMNC, slot names. */
  VALUE_MONO: "font-mono text-[0.8125rem] font-semibold tabular-nums truncate",
  /** Human-authored labels never take mono, but this slot also carries changing figures (a slot number, a CA breakdown); `tabular-nums` belongs on any figure that ticks. */
  VALUE_TEXT: "text-[0.8125rem] font-semibold tabular-nums truncate",
  /** Mirrors ROOT's resolved height AND radius for the skeleton. */
  HEIGHT: "h-10 rounded-pill",
  /**
   * Two-up rows for a strip with more facts than one column holds. Not a tile grid: five
   * `1fr` tiles truncated a full APN (21 chars) and IPv6 (up to 39). Rows truncate one long
   * tail instead.
   */
  GRID: "grid grid-cols-1 gap-1 @2xl/card:grid-cols-2 @2xl/card:gap-x-2.5",
} as const;

// -----------------------------------------------------------------------------
// Network Priority — the reorderable rank list
// -----------------------------------------------------------------------------

/**
 * One draggable priority row. Geometry follows `SETTING_ROW` but is shorter: it carries no
 * control, so the floor that clears a pill would leave it hollow. dnd-kit's KeyboardSensor is
 * wired and the handle is a focusable button with an `sr-only` label.
 */
export const REORDER_ROW = {
  ROOT: "flex items-center gap-3.5 rounded-field px-3 py-3.5",
  /** The handle's box, split from its behaviour so the skeleton shares it. The 44px coarse bump is required: 32px is under the touch floor. */
  HANDLE_BOX:
    "flex size-8 flex-none items-center justify-center rounded-pill [@media(pointer:coarse)]:size-11",
  /** The handle: the box plus its control behaviour. `touch-none` is the consumer's, beside dnd-kit's activator ref (gesture routing, not shape). */
  HANDLE:
    "flex size-8 flex-none cursor-grab items-center justify-center rounded-pill text-on-surface-variant hover:bg-surface-container-high active:cursor-grabbing focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none [@media(pointer:coarse)]:size-11",
  HANDLE_GLYPH: 20,
  TEXT: "flex min-w-0 flex-1 flex-col gap-0.75",
  LABEL: "text-[0.9375rem] font-semibold",
  /** The label's resolved line box (15px at 1.5 leading). Skeleton sizes are line boxes, never font sizes. */
  LABEL_LINE: "h-[1.40625rem]",
  CONSEQUENCE:
    "text-on-surface-variant text-[0.78125rem] leading-relaxed text-pretty",
  /** The consequence's resolved line box — 12.5px x `leading-relaxed` (1.625). */
  CONSEQUENCE_LINE: "h-[1.26953rem]",
  /** The trailing chip cluster ("Serving now"). */
  META: "flex flex-none items-center gap-2",
  /**
   * Lifted while dragging. `bg-surface` is load-bearing: a resting row paints no fill, so
   * the shadow would be drawn around a transparent box. No higher tonal step exists, so the
   * shadow is justified here.
   */
  DRAGGING:
    "relative z-10 bg-surface opacity-80 shadow-[0_12px_28px_-8px_oklch(0.19_0.032_258/0.35)]",
} as const;

/**
 * The skeleton for one `REORDER_ROW`. The wrapper, handle box and text column are
 * `REORDER_ROW`'s and the slivers take the label's and consequence's line boxes, so the
 * height resolves to the real row's (73.81px measured) instead of being asserted. A skeleton
 * cannot know how far the copy wraps; the one-line row is the exact floor. Slivers use
 * `rounded-pill`, which wins the custom-radius `cn()` coin-flip that `rounded-md` lost.
 */
export const REORDER_ROW_SKELETON = {
  HANDLE: "size-5 rounded-pill",
  RANK: "size-[1.875rem] flex-none rounded-pill",
  LABEL: "w-[7.5rem] max-w-full rounded-pill",
  CONSEQUENCE: "w-[13rem] max-w-full rounded-pill",
} as const;

/**
 * The rank numeral, in the radio family's hue (it replaces `RAT_COLORS`, which spent
 * functional green and red on identity: Functional-Color Promise). WCDMA takes a neutral
 * because the three identity hues are spoken for (Source-Color Rule). Each entry is a full
 * fill pair. `tabular-nums` in sans: the rank changes while dragged.
 */
export const RANK_PILL = {
  ROOT: "grid size-[1.875rem] flex-none place-items-center rounded-pill text-[0.8125rem] font-semibold tabular-nums",
  NR5G: "bg-primary text-primary-foreground",
  LTE: "bg-lte text-lte-foreground",
  NEUTRAL: "bg-surface-container-high text-on-surface-variant",
} as const;

/** Radio-family tone for a rank pill, keyed by the modem's own RAT token. */
export const RAT_RANK_TONE: Record<string, string> = {
  NR5G: RANK_PILL.NR5G,
  LTE: RANK_PILL.LTE,
  WCDMA: RANK_PILL.NEUTRAL,
};

// -----------------------------------------------------------------------------
// The single-select choice list (Carrier Profile / MBN)
// -----------------------------------------------------------------------------

/**
 * Mutually exclusive options with the selected one promoted. No radio circles: the glyphs are
 * not in the font subset, and a `primary-container` block survives grayscale. `SCROLL_CAP`
 * keeps twenty-plus MBN bundles from pushing the save action off the card; it is in rem so it
 * scales with text.
 */
export const CHOICE_ROW = {
  SCROLL_CAP: "max-h-[17rem] overflow-y-auto",
  ROOT: "flex w-full items-center gap-3 rounded-field px-4 py-3 text-left transition-[background-color,color] duration-[var(--duration-standard)] ease-[var(--ease-standard)] focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none",
  REST: "hover:bg-surface-container-high",
  SELECTED: "bg-primary-container text-on-primary-container",
  /** Mirrors ROOT's resolved height for the skeleton. */
  HEIGHT: "h-[3.25rem]",
  TEXT: "flex min-w-0 flex-1 flex-col gap-0.5",
  /** Bundle names are machine strings read back from firmware. */
  NAME: "font-mono text-[0.84375rem] font-semibold truncate",
  /** The live state ("running since last boot"), which can differ from the drafted row. Sets no ink and dims whatever the row carries. */
  CAPTION: "text-[0.71875rem] opacity-90",
  GLYPH: 18,
} as const;

// -----------------------------------------------------------------------------
// Data Rate Limits (AMBR)
// -----------------------------------------------------------------------------

/**
 * The inside of one radio's rate block, the bearer list only; the container is
 * `RATE_CEILING.BLOCK`. The block is neutral and identity is an outline `Tag` in its header
 * (Two-Form Rule).
 */
export const AMBR_BLOCK = {
  /** The bearer/DNN name. Machine string. */
  APN: "font-mono text-[0.84375rem] font-medium truncate",
  /**
   * One entry: the bearer name on its own line, its two rate chips under it. A row did not
   * fit: the pair (~238px) overflowed a 222-262px content box and squeezed `APN`. `RATES`
   * wraps its second chip on a phone.
   */
  ROW: "flex flex-col gap-2",
  RATES: "flex flex-wrap gap-2",
  /** Heading and governing marker on one line. */
  HEADER: "flex items-center gap-2",
  /** The NSA gloss and other one-line notes inside a block. It sets no ink and dims whatever the block carries, so it fits a neutral block and a filled one. */
  NOTE: "text-[0.71875rem] leading-relaxed text-pretty opacity-90",
  /** The entry list. `gap-2.5` because a multi-PDN device shows two rows. */
  LIST: "flex flex-col gap-2.5",
} as const;

/**
 * A single down/up rate chip. Direction is the colour, not the radio, on its own axis:
 * Downlink Rose (hue 341) and Uplink Cyan (hue 200), the one window clearing the 40-degree
 * floor against every taken hue. The arrow glyph is the second channel (tonal pairs collapse
 * under deuteranopia in dark mode). The fill is the role's own pair, never an alpha wash;
 * consumers must not also set an ink class.
 */
export const RATE_CHIP = {
  ROOT: "inline-flex h-[1.875rem] items-center gap-1.5 rounded-pill px-3 font-mono text-[0.8125rem] font-semibold tabular-nums",
  ON_DOWNLOAD: "bg-downlink text-downlink-foreground",
  ON_UPLOAD: "bg-uplink text-uplink-foreground",
  GLYPH: 15,
} as const;

/** The empty state for a radio with no reported rates. The comp's "LTE only on this site since 06:41" had no data source, so only the verifiable sentence remains. */
export const EMPTY_BLOCK = {
  ROOT: "flex flex-col items-center gap-1.5 rounded-tile bg-surface-container px-4 py-5 text-center",
  GLYPH: 26,
  TITLE: "text-sm font-semibold",
  BODY: "text-on-surface-variant max-w-[19rem] text-[0.78125rem] leading-relaxed text-pretty",
} as const;

// -----------------------------------------------------------------------------
// Tone maps
// -----------------------------------------------------------------------------

/**
 * SIM presence, from the poller's `.sim.status`. Every state has its own glyph, since
 * `success-container` and `warning-container` are 1.03:1 apart. `not_inserted` is `muted`:
 * an empty slot is a deliberate configuration. Keyed onto `BadgeVariant`, so a new state
 * without a role fails the build.
 */
export const SIM_STATUS_BADGE: Record<
  string,
  { variant: BadgeVariant; glyph: MaterialSymbolName }
> = {
  ready: { variant: "success", glyph: "check_circle" },
  pin_required: { variant: "warning", glyph: "sim_card_alert" },
  puk_required: { variant: "warning", glyph: "lock" },
  not_inserted: { variant: "muted", glyph: "sim_card" },
  error: { variant: "destructive", glyph: "error" },
  unknown: { variant: "muted", glyph: "help" },
};

/** Glyph size inside a dense chip. */
export const BADGE_GLYPH_SIZE = 12;

/** APN card and Carrier Profile card as desktop peers locked to one height (Symmetric-Pair Rule). */
export const APN_PAIR = {
  GRID: "grid grid-cols-1 gap-4 @4xl/main:grid-cols-2",
  /** Carries the grid row's stretch into each Card; the APN card sits one box deeper behind the override fieldset. */
  CELL: "h-full [&>fieldset]:h-full [&_[data-slot=card]]:h-full",
} as const;

/** Live verdict a readout row carries: glyph plus ink, never a chip, so only a mismatch finds the eye. */
export const APN_VERDICT = {
  GLYPH: 16,
  MATCH: "text-success-on-surface",
  DRIFT: "text-warning-on-surface",
  QUIET: "text-on-surface-variant",
  /** The one sentence a mismatch earns, under the readout list. */
  NOTE: "flex items-start gap-2 px-1 text-warning-on-surface text-[0.78125rem] leading-relaxed text-pretty",
} as const;
