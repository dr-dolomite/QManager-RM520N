// Frequency Locking: shared geometry and tone contract (shapes, tones, skeleton mirrors),
// modelled on tower-locking and band-locking. Strings are restated, not imported: a surface
// takes no dependency on a sibling route's module graph.
//
// This surface is an allow list. The page answers, top to bottom: (1) the live strip, the
// carriers on air each offering to join the list (a carrier in the list wears a primary
// ring, one outside it an amber ring); (2) the two lock cards, one per AT lock parameter
// (`lte_earfcn_lock` up to 2 channels, `nr5g_earfcn_lock` up to 32 ARFCN/SCS pairs), each with
// its own Apply and Clear. A listed channel the radio is on shows a live dot, one it is not
// on an amber outline.
//
// Five things that must not drift:
//   1. Never render the AT command. A hand-written string cannot stay in sync with
//      `lock.sh` (the comp's had three wrong tokens: `lte_freq_lock` does not exist, the
//      count must equal the entry count, values join with colons). Render the modem's
//      read-back, which also feeds the slot rows.
//   2. There is no persistence and no timestamp. `AT+QNWCFG` has no save key (`save_ctrl` is
//      a tower-lock feature) and no config file records when a lock was applied, so a
//      "stored on modem" chip or a "held 3 h" readout would invent state.
//   3. No number on the reconnect cost. "About five seconds" was borrowed from `AT+QNWLOCK`
//      and never measured; a number in copy is a claim about the device. Say "briefly".
//   4. Channel frequency, not band centre. `channelFrequencyLabel` computes the real
//      downlink frequency (EARFCN 1300 is 1815.0 MHz, not B3's "1800"), so a wrong digit
//      shows; a band-level figure would not change. Never use `lib/band-frequency.ts` here.
//   5. The gate is one-directional and ours. `frequency/lock.sh` refuses while a tower lock
//      is active (QManager's CGI refuses, not the modem, so never write "the modem
//      refuses"). `tower/lock.sh` has no frequency check, so a tower lock silently wipes a
//      live frequency lock. Hence `lockPosture`'s `blocked` state, and rows and tiles drawn
//      from read-back.
//
// The tonal ramp has four steps: `globals.css` defines `surface`, `surface-container` and
// `surface-container-high` only (no `-low`, no `-highest`, and the outline token is
// `outline`). Tailwind drops an unknown token silently, so an invented step renders as a
// transparent panel. Nesting, outermost first: background (page), surface (a section
// card, the hero), surface-container (a panel inside one), surface-container-high (a tile
// inside a panel).

import type { BadgeVariant } from "@/components/ui/badge";
import type { MaterialSymbolName } from "@/components/ui/material-symbol";
import { formatFrequency, getDLFrequency } from "@/lib/earfcn";

// -----------------------------------------------------------------------------
// Page shell
// -----------------------------------------------------------------------------

/** Page root. Container queries against `@container/main`, never a viewport. */
export const PAGE_SHELL = "@container/main mx-auto flex flex-col gap-5 p-2";

/**
 * The two-up lock-card grid and the cell that equalises heights. `CARD_CELL` is the house
 * idiom for side-by-side cards. The `Card` stays height-free so a card whose data has not
 * landed matches its row-mate. The LTE (2 slots) and NR (up to 32) cards are asymmetric, so
 * both end in `CARD_FOOT`, whose `mt-auto` collects the slack behind the actions.
 */
export const CARD_GRID = "grid grid-cols-1 gap-4 @3xl/main:grid-cols-2";
export const CARD_CELL = "h-full *:data-[slot=card]:h-full";

/** Peer card in the grid: role radius at the call site, no border, no shadow. */
export const CARD_SHELL = "rounded-card border-0 shadow-none";
export const CARD_PAD = "px-5 @lg/card:px-6";

// -----------------------------------------------------------------------------
// The live strip — "Right now"
// -----------------------------------------------------------------------------

/** The anchor card on this surface, so `rounded-hero` (Radius-Follows-Size Rule). It holds the verdict and the carriers on air. */
export const HERO = {
  /** `py-0` cancels `Card`'s own `py-6`, which would double `BODY`'s vertical padding. */
  ROOT: "rounded-hero border-0 bg-surface py-0 shadow-none",
  /** Tighter vertically than horizontally: the two children are already padded panels. */
  BODY: "flex flex-col gap-3.5 px-5 py-4 @lg/card:px-6 @lg/card:py-5",
  HEAD: "flex flex-wrap items-center gap-2.5",
  TITLE: "text-base leading-normal font-semibold",
} as const;

// -----------------------------------------------------------------------------
// Carriers on air
// -----------------------------------------------------------------------------

export const CAMPED = {
  ROOT: "flex min-w-0 flex-col gap-2.5 rounded-tile bg-surface-container px-4 py-3.5",
  /** Auto-fit so 1–3 carriers fill the panel without a dead third column. */
  GRID: "grid grid-cols-1 gap-3 @xl/main:grid-cols-2 @4xl/main:grid-cols-3",
} as const;

/**
 * A carrier tile. `MATCH` marks a carrier already inside the allow list. The ring is
 * `--primary`, not amber or `--success`: the Fill-Over-Stroke Rule forbids a coloured
 * stroke on a tonal container, and band and tower locking use the same inset primary
 * ring. Amber rings a carrier outside the list, and a listed channel the radio is not on.
 */
export const CARRIER_TILE = {
  ROOT: "flex flex-col gap-2 rounded-field bg-surface-container-high p-3.5 transition-[box-shadow] duration-[var(--duration-standard)] ease-standard",
  MATCH: "shadow-[inset_0_0_0_2px_var(--primary)]",
  /** On air, but outside a lock list the modem is holding: the lock is not in use. */
  WARN: "shadow-[inset_0_0_0_2px_var(--warning)]",
  HEAD: "flex items-center gap-2",
  /**
   * Channel number: the tile's headline. 22px is a literal on purpose: the Numeric step
   * is not a fixed ramp, so a `tabular-nums` figure takes its size from its slot. A short
   * numeric label, so Rethink Sans, not mono (Machine-Voice Rule).
   */
  VALUE: "text-[22px]/none font-semibold tabular-nums",
  VALUE_LABEL: "text-xs text-on-surface-variant",
  META: "text-xs tabular-nums text-on-surface-variant",
  /** The add/locked affordance in the tile's top-right. */
  ACTION: "ms-auto flex size-7 items-center justify-center",
  ACTION_FREE: "bg-primary-container text-on-primary-container",
  ACTION_HELD: "bg-primary-container text-on-primary-container",
  ACTION_OFF: "bg-surface-container text-on-surface-variant opacity-60",
} as const;

/** The dashed explainer tile that fills the carrier grid's spare cell. */
export const CARRIER_NOTE_TILE =
  "flex flex-col justify-center gap-1.5 rounded-field border border-dashed border-outline p-3.5 text-on-surface-variant";

// -----------------------------------------------------------------------------
// Slot rows — the list entries themselves
// -----------------------------------------------------------------------------

export const SLOT = {
  LIST: "flex flex-col gap-2",
  /** Filled row: a channel is staged or locked here. */
  ROW: "flex min-h-[3.625rem] flex-wrap items-center gap-x-3 gap-y-2 rounded-field bg-surface-container px-4 py-3 transition-[box-shadow] duration-[var(--duration-standard)] ease-standard",
  /** Locked on the modem, but the radio is not on this channel. */
  UNUSED: "shadow-[inset_0_0_0_2px_var(--warning)]",
  /** The "Slot N" label with a reserved dot slot, so labels line up. */
  INDEX_ROW: "flex w-16 flex-none items-center gap-1.5",
  DOT_SLOT: "relative grid size-2 flex-none place-items-center",
  DOT: "size-2 rounded-pill bg-success",
  DOT_PING: "absolute inset-0 rounded-pill bg-success animate-live-ping",
  /** Empty row: dashed, quieter, same height so the list does not jump. */
  ROW_EMPTY:
    "flex min-h-[3.625rem] flex-wrap items-center gap-x-3 gap-y-2 rounded-field border border-dashed border-outline px-4 py-3",
  INDEX: "text-xs font-semibold text-on-surface-variant",
  /** The staged channel; the numeric step is sized to the row (see `CARRIER_TILE.VALUE`). */
  VALUE: "text-[15px] font-semibold tabular-nums",
  META: "text-xs text-on-surface-variant",
  HINT: "text-[13px] text-on-surface-variant text-pretty",
  /** Trailing remove button. */
  DROP:
    "flex size-7 flex-none items-center justify-center rounded-pill bg-surface-container-high text-on-surface-variant",
} as const;

/** Input inside a slot row; shape and fill come from the primitive. */
export const SLOT_INPUT =
  "min-w-0 flex-1 text-[13px] tabular-nums";

/**
 * The "Use current" control. Kept live while a tower lock blocks Apply, because
 * prefilling helps a user migrate off the lock; only Apply is gated. With no carrier to
 * copy it is disabled with the reason on it, not enabled and then toasted.
 */
export const PILL_USE_CURRENT =
  "h-8 flex-none gap-1.5 px-3 text-xs font-semibold";

// -----------------------------------------------------------------------------
// The empty list
// -----------------------------------------------------------------------------

export const EMPTY = {
  ROOT: "flex flex-1 flex-col items-center justify-center gap-2 rounded-tile border border-dashed border-outline p-6 text-center",
  TITLE: "text-sm font-semibold",
  BODY: "text-xs text-on-surface-variant text-balance",
} as const;

// -----------------------------------------------------------------------------
// Notices
// -----------------------------------------------------------------------------

/** Inline notice inside a card: a block, never a chip, so a filled amber chip and callout do not collide in one column. */
export const NOTICE = {
  ROOT: "flex items-start gap-2.5 rounded-field px-4 py-3",
  TEXT: "text-xs/relaxed text-pretty",
} as const;

export const NOTICE_TONE: Record<
  "warning" | "neutral" | "info",
  { root: string; glyph: MaterialSymbolName; filled: boolean }
> = {
  warning: {
    root: "bg-warning-container text-on-warning-container",
    glyph: "warning",
    filled: true,
  },
  neutral: {
    root: "bg-surface-container text-on-surface-variant",
    glyph: "info",
    filled: false,
  },
  info: {
    root: "bg-primary-container text-on-primary-container",
    glyph: "info",
    filled: false,
  },
};

/** The quiet third action. Matches tower locking's scale. */
export const PILL_QUIET = "h-9 px-3.5 text-xs font-semibold";

/** Badge glyph size. Material Symbols need an explicit `size` at every site. */
export const BADGE_GLYPH_SIZE = 12;

// -----------------------------------------------------------------------------
// Tone maps
// -----------------------------------------------------------------------------

export type LockPosture = "locked" | "unlocked" | "blocked" | "unknown";

/**
 * The "Experimental" chip is a fact, neither fault nor health, so it is a filled `info`
 * badge (Fact-Is-Info). Amber would mean three things on this page, and the topmost never
 * changes. The real risk (a lock onto an unsupported band can crash-dump the modem,
 * `lock.sh:10`) is told in the lock cards and confirmation dialogs, where it can be acted on.
 */
export const EXPERIMENTAL_BADGE = {
  variant: "info" as BadgeVariant,
  glyph: "science" as MaterialSymbolName,
};

// -----------------------------------------------------------------------------
// Posture helpers
// -----------------------------------------------------------------------------

/**
 * Derive a leg's posture. `blocked` outranks `locked`: while a tower lock is active this
 * page cannot write, so "Locked" would offer an edit `lock.sh` refuses. `unknown` is a real
 * state: a null `modemState` means `status.sh` has not answered.
 */
export function lockPosture(
  modemState: { locked: boolean } | null,
  towerLockActive: boolean,
): LockPosture {
  if (towerLockActive) return "blocked";
  if (!modemState) return "unknown";
  return modemState.locked ? "locked" : "unlocked";
}

/**
 * The real downlink centre frequency of a channel, formatted (TS 36.101 §5.7, TS 38.104
 * §5.4.2.1, via `lib/earfcn.ts`). `null` off a known raster, so callers omit the clause.
 * See rule 4 in the header.
 */
export function channelFrequencyLabel(
  channel: number | null,
  technology: "LTE" | "NR",
): string | null {
  const mhz = getDLFrequency(channel, technology);
  return mhz === null ? null : formatFrequency(mhz);
}

/** Whether a polled carrier is inside the allow list. Compares channel only: a frequency lock takes no PCI. */
export function isChannelAllowed(
  channel: number | null,
  allowed: readonly number[],
): boolean {
  return channel !== null && allowed.includes(channel);
}

// -----------------------------------------------------------------------------
// Skeleton mirrors
// -----------------------------------------------------------------------------

/**
 * Loaded geometry, restated once so the skeletons mirror it by import rather than by
 * estimate. Sizes are the loaded element's line box, not its font size: a skeleton sized
 * to the glyph reflows when real text lands.
 */
export const SKELETON_SHAPE = {
  /** `CardTitle` (17px/600) and `CardDescription` (13px) line boxes. */
  TITLE: "h-6 w-40 rounded-inline",
  DESC: "h-5 w-56 rounded-inline",
  /** A slot row, mirroring `SLOT.ROW`'s min-height exactly. */
  SLOT_ROW: "h-[3.625rem] w-full rounded-field",
  /** A carrier tile, mirroring `CARRIER_TILE.ROOT`: pad, head row, gap, the 22px channel figure, pad. */
  CARRIER: "h-[5.375rem] w-full rounded-field",
  /** An action pill at the action Button size's height. */
  ACTION: "h-10 pointer-coarse:h-11 w-32 rounded-pill",
} as const;
