// Recent Activities: the dashboard's event log card, with its clip arithmetic and arrival push.

"use client";

import * as React from "react";
import { motion, type Variants } from "motion/react";
import { useTranslation } from "react-i18next";

import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  MaterialSymbol,
  type MaterialSymbolName,
} from "@/components/ui/material-symbol";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { SwapLabel } from "@/components/ui/swap-label";
import { useRecentActivities } from "@/hooks/use-recent-activities";
import {
  computeUnresolved,
  eventKey,
  isFresh,
  presentEvent,
  type EventGlyph,
  type EventPresentation,
} from "@/lib/event-presentation";
import {
  STAGGER_STEP_ROWS,
  staggerRowItem,
  transitionEmphasized,
  transitionStandard,
} from "@/lib/motion";
import { CARD_DESC, CARD_SHELL, CARD_TITLE, CLOCK_TICK_MS } from "./shapes";
import { cn } from "@/lib/utils";
import type { NetworkEvent } from "@/types/modem-status";

// The rows are the transcript and the header chip is the verdict, and they may disagree: a
// recovered failure from ten minutes ago still shows its red row while the chip reads "All
// clear", because it is over.
//
// Row weight is age: a row is drawn in its tonal container for its first hour, then settles
// onto the plain surface keeping only its coloured disc, unless the condition it reports is
// still unresolved (lib/event-presentation.ts).
//
// The anatomy is Motion Guide recipe 04 (Alert arrival): a solid disc, the message as the
// primary line, a machine-voice timestamp under it. The event-type label is gone because
// the message already names the event and the disc its kind; the `activities.events.*`
// locale keys stay for the Monitoring events page.

// --- Row geometry ------------------------------------------------------------
// The clip height is arithmetic, so hard-code it and show the work. A row is py-3 (24) +
// message leading-5 (20) + caption leading-4 (16) = 60px, with no gap between the two
// lines: their own leading keeps them apart (3px around the 14px message, 2px around the
// 12px caption). The size-7 disc (28px) sits inside the 36px text column and never sets the
// height. Line heights are pinned because a clip edge computed from a ratio drifts.
//
// Rule of 4: the row was 11px of padding plus a 2px gap, also 60px. py-3 with that gap would be
// 62, and the plan's 64 (py-3 plus gap-1) makes LIST_MAX_H 352 against Device Metrics' 340px,
// which turns this card into the trio's driver (see VISIBLE_ROWS). Dropping the gap keeps
// 60, so ROW_H, ROW_ADVANCE, LIST_MAX_H and the skeleton stay valid.
const ROW_H = 60;
const ROW_GAP = 8; // gap-2
/** How far the history travels when a new head pushes it down. */
const ROW_ADVANCE = ROW_H + ROW_GAP; // 68

/** How many rows the card shows; everything below derives from it.
 *
 *  Five on purpose. The trio's cards are `h-full`-locked to the tallest, Device Metrics,
 *  whose content is 340px against this list's 332px, and this card cannot absorb slack. A
 *  sixth row (ROW_ADVANCE = 68px) overshoots the hole and makes this card the driver:
 *  measured at 1280px, the trio grew 486 -> 500.3px. The header description closed the rest
 *  of the gap (30.8-76.3px before it); what remains is at most one text line that no copy can
 *  drive to zero, because the `CardAction` chip narrows this description's column. */
const VISIBLE_ROWS = 5;
/** Five rows and the four gaps between them. The sixth row rendered below sits
 *  under this edge on purpose. */
const LIST_MAX_H = VISIBLE_ROWS * ROW_H + (VISIBLE_ROWS - 1) * ROW_GAP; // 332
/** The visible rows plus one that exists only to be pushed into the clip.
 *  Must stay exactly VISIBLE_ROWS + 1: with no spare row the bottom row is
 *  pulled into view at the start of the push and then vanishes at the end
 *  instead of sliding under the edge. */
const RENDER_COUNT = VISIBLE_ROWS + 1;

/** Ligature names: `MaterialSymbol` takes the glyph's name and the font substitutes it. The
 *  closed `MaterialSymbolName` union stops a name missing from the build-time subset
 *  rendering as a literal word. */
const GLYPHS: Record<EventGlyph, MaterialSymbolName> = {
  success: "check_circle",
  warning: "warning",
  error: "cancel",
  handoff: "swap_horiz",
  // A SIM is a chip (Material's `memory`); a credit card on a modem dashboard reads as billing.
  sim: "memory",
  radio: "cell_tower",
  profile: "badge",
  neutral: "info",
};

/**
 * The history group carries both the push and the mount cascade, because a motion child
 * that declares its own `initial`/`animate` stops variant propagation. "settled" is the
 * mount entry (no push, children cascade in); "pushed" is the arrival entry (the group
 * starts one row high, and children define no "pushed" variant so they sit at rest).
 */
const historyGroup: Variants = {
  settled: { y: 0 },
  pushed: { y: -ROW_ADVANCE },
  visible: {
    y: 0,
    transition: {
      ...transitionEmphasized,
      staggerChildren: STAGGER_STEP_ROWS,
      // The head row is item 0 of the mount cascade but lives outside this
      // group, so the group's children start one step late to keep the
      // rhythm even. Without it the head and the second row arrive together.
      delayChildren: STAGGER_STEP_ROWS,
    },
  },
};

/** Unix-seconds now, refreshed on its own clock. */
function useNowSec(): number {
  const [now, setNow] = React.useState(() => Math.floor(Date.now() / 1000));
  React.useEffect(() => {
    const id = setInterval(
      () => setNow(Math.floor(Date.now() / 1000)),
      CLOCK_TICK_MS,
    );
    return () => clearInterval(id);
  }, []);
  return now;
}

/** Locale-aware relative time, local rather than a change to `formatTimeAgo` (three live
 *  call sites in the watchdog cards, hard-coded English); the thresholds mirror it. `now` is
 *  passed in so this and the freshness gate share one clock reading: two `Date.now()` calls
 *  can straddle the hour and print "1h ago" on a row still drawn as fresh. */
function useTimeAgo() {
  const { t } = useTranslation("dashboard");
  return React.useCallback(
    (timestamp: number, nowSec: number): string => {
      // The modem writes the timestamp and the browser supplies `now`, so this subtracts two
      // machines' clocks; with an unset RTC and no NTP or NITZ it can be negative, hence the
      // clamp (types/modem-status.ts:769 has the same one).
      const diff = Math.max(0, nowSec - timestamp);
      if (diff < 60) return t("activities.time.just_now");
      if (diff < 3600)
        return t("activities.time.minutes", { count: Math.floor(diff / 60) });
      if (diff < 86400)
        return t("activities.time.hours", { count: Math.floor(diff / 3600) });
      return t("activities.time.days", { count: Math.floor(diff / 86400) });
    },
    [t],
  );
}

// --- Row ---------------------------------------------------------------------

interface EventRowProps {
  event: NetworkEvent;
  presentation: EventPresentation;
  timeAgo: string;
  severityWord: string;
}

function EventRow({
  event,
  presentation,
  timeAgo,
  severityWord,
}: EventRowProps) {
  const glyphName = GLYPHS[presentation.glyph];
  // Fill tracks the disc, not the row's age: `presentEvent` splits its disc on this same
  // predicate (solid role colour for the chromatic tones, a surface step for routine). Keying
  // on tone keeps an aged warning's full amber disc carrying a filled glyph, like `DISC_FILL`.
  const glyphFilled = presentation.tone !== "routine";

  return (
    <div
      className={cn(
        // items-center: the disc is a self-contained object that centres against the whole
        // text column; at items-start it reads as a bullet.
        "flex items-center gap-3 rounded-tile px-3.5 py-3",
        // The settle from tonal to neutral happens without the user or the radio doing
        // anything, so it gets the everyday curve and no more: a row going quiet, never an
        // event arriving.
        "transition-colors duration-(--duration-standard) ease-standard",
        presentation.containerClass,
      )}
    >
      {/* Recipe 04's icon disc. `discClass` pairs fill and glyph ink, so this element picks no
          colour of its own; the disc does not expire, which keeps an aged row legible by kind.
          A 16px glyph in a 28px disc holds the reference's 0.58 ratio. */}
      <span
        aria-hidden
        className={cn(
          "grid size-7 shrink-0 place-items-center rounded-pill",
          "transition-colors duration-(--duration-standard) ease-standard",
          presentation.discClass,
        )}
      >
        <MaterialSymbol name={glyphName} size={16} filled={glyphFilled} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Tone is carried by the disc and the fill, which a screen reader cannot see; dark-mode
            success and destructive containers measure about 1.00:1 apart. Spoken first. */}
        <span className="sr-only">{severityWord}</span>
        <span
          className={cn(
            "truncate text-sm leading-5 font-medium",
            presentation.messageClass,
          )}
        >
          {event.message}
        </span>
        {/* The machine voice: a relative time is device-clock output but also prose, and mono
            makes the caption a different kind of line from the message without another colour
            or size step. */}
        <span
          className={cn(
            "text-xs leading-4 tabular-nums",
            presentation.metaClass,
          )}
        >
          {timeAgo}
        </span>
      </div>
    </div>
  );
}


/** Skeleton rows are the exact height of a real row and as many as the list shows, so the
 *  handoff moves nothing. The count derives from VISIBLE_ROWS: as a literal it once outlived
 *  a row-count change, and a six-row skeleton handing off to five rows dropped the card 68px. */
function ActivitiesSkeleton() {
  return (
    <div className="flex flex-col gap-2">
      {Array.from({ length: VISIBLE_ROWS }).map((_, i) => (
        <Skeleton
          key={i}
          className="rounded-tile"
          style={{ height: ROW_H }}
        />
      ))}
    </div>
  );
}

// --- Main --------------------------------------------------------------------

const RecentActivitiesComponent = () => {
  const { t } = useTranslation("dashboard");
  const { events, isLoading, error } = useRecentActivities();
  const timeAgo = useTimeAgo();
  // One clock reading per render, shared by the label and the freshness gate.
  const nowSec = useNowSec();

  // Computed over the full array, never the sliced five: a recovery already past the clip
  // edge still resolves the failure below it.
  const unresolved = React.useMemo(() => computeUnresolved(events), [events]);

  const unresolvedCount = unresolved.size;
  const worstIsError = React.useMemo(() => {
    for (const i of unresolved) {
      if (events[i]?.severity === "error") return true;
    }
    return false;
  }, [unresolved, events]);

  // "Genuinely new head" is read off a ref committed after render, so a discarded render can
  // never arm the arrival animation.
  const head = events[0];
  const headKey = head ? eventKey(head) : null;
  const previousHeadKey = React.useRef<string | null>(null);
  const hasArrival =
    previousHeadKey.current !== null &&
    headKey !== null &&
    headKey !== previousHeadKey.current;

  React.useEffect(() => {
    previousHeadKey.current = headKey;
  });

  const chipTone = unresolvedCount === 0 ? "quiet" : worstIsError ? "error" : "warning";
  const chipGlyph: MaterialSymbolName =
    chipTone === "quiet"
      ? "check_circle"
      : chipTone === "error"
        ? "cancel"
        : "warning";

  // The chip reports a verdict, so it appears only once there is something to judge: while
  // loading or failing, "All clear" would be claimed on an empty array (Saved-State Honesty
  // Rule). Loading gets a skeleton at the chip's geometry; the error path gets nothing.
  const renderHeader = (action: React.ReactNode) => (
    <CardHeader className="px-0">
      <CardTitle className={CARD_TITLE}>{t("activities.title")}</CardTitle>
      {/* An explicit ink class because the primitive hardcodes a retired one. It lives here so
          every state carries it and the skeleton, empty and error states keep the card's height. */}
      <CardDescription className={CARD_DESC}>
        {t("activities.description")}
      </CardDescription>
      {action ? <CardAction>{action}</CardAction> : null}
    </CardHeader>
  );

  const chip = (
    <Badge
      variant={
        chipTone === "quiet"
          ? "muted"
          : chipTone === "error"
            ? "destructive"
            : "warning"
      }
      className="px-3 py-1.5"
    >
      {/* Two clocks: the Badge's cva morphs the fill over `standard`; glyph and label crossfade
          over `quick` through `SwapLabel`, keyed on what the chip says, not its variant (two
          unresolved counts share the amber fill but are different statements). */}
      <SwapLabel swapKey={`${chipTone}-${unresolvedCount}`} className="gap-1">
        {/* Explicit `size={12}`: Badge sizes a direct-child `svg`, the crossfade wrapper puts
            the glyph a level deeper, and MaterialSymbol's inline fontSize beats any class.
            Filled to match the chip's solid tone. */}
        <MaterialSymbol name={chipGlyph} size={12} filled />
        {chipTone === "quiet"
          ? t("activities.chip.quiet")
          : t("activities.chip.unresolved", { count: unresolvedCount })}
      </SwapLabel>
    </Badge>
  );

  // ── Loading ──
  // A separate subtree, so the cascade parent mounts at the handoff and rows arrive, not blink.
  if (isLoading) {
    return (
      <Card className={CARD_SHELL}>
        {renderHeader(<Skeleton className="h-[26px] w-24 rounded-pill" />)}
        <CardContent className="px-0">
          <ActivitiesSkeleton />
        </CardContent>
      </Card>
    );
  }

  // ── Error with nothing to fall back on ──
  // Show the HTTP status: it tells a dead service from an expired session.
  if (error && events.length === 0) {
    return (
      <Card className={CARD_SHELL}>
        {renderHeader(null)}
        <CardContent className="px-0">
          <div
            role="alert"
            className="flex flex-col gap-1 rounded-tile bg-destructive-container px-4 py-3.5 text-on-destructive-container"
          >
            <span className="text-sm font-semibold">
              {t("activities.error_title")}
            </span>
            <span className="text-sm leading-5 font-medium">
              {t("activities.error_description", { message: error })}
            </span>
          </div>
        </CardContent>
      </Card>
    );
  }

  // ── Empty ──
  if (events.length === 0) {
    return (
      <Card className={CARD_SHELL}>
        {renderHeader(chip)}
        <CardContent className="px-0">
          <Empty className="h-full">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                {/* Explicit 24px: `empty.tsx`'s icon variant sizes `svg` with a
                    class, which cannot reach an inline fontSize. */}
                <MaterialSymbol name="event_busy" size={24} />
              </EmptyMedia>
              <EmptyTitle>{t("activities.empty_title")}</EmptyTitle>
              <EmptyDescription className="max-w-xs text-pretty">
                {t("activities.empty_description")}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </CardContent>
      </Card>
    );
  }

  const visible = events.slice(0, RENDER_COUNT);

  const renderRow = (event: NetworkEvent, absoluteIndex: number) => {
    const presentation = presentEvent(
      event,
      unresolved.has(absoluteIndex),
      isFresh(event, nowSec),
    );
    return (
      <EventRow
        event={event}
        presentation={presentation}
        timeAgo={timeAgo(event.timestamp, nowSec)}
        severityWord={t(presentation.srSeverityKey)}
      />
    );
  };

  return (
    <Card className={CARD_SHELL}>
      {renderHeader(chip)}
      <CardContent className="px-0">
        {/* A stale list beats a blank card: with events in hand, the error is a notice above
            the transcript. */}
        {error && (
          <div
            role="alert"
            className="mb-2 rounded-tile bg-destructive-container px-3.5 py-2 text-xs leading-4 font-medium text-on-destructive-container"
          >
            {t("activities.error_description", { message: error })}
          </div>
        )}

        {/* The clip. History scrolls off the bottom, so the sixth row exists to carry row five
            under this edge. */}
        <div className="overflow-hidden" style={{ maxHeight: LIST_MAX_H }}>
          <div className="flex flex-col gap-2">
            {/* ── Head row ──
                The arrival slide on the emphasized curve. On first load nothing slides and the
                mount cascade covers the list. */}
            <motion.div
              key={headKey ?? "head"}
              // Arrival is recipe 04's slide from the trailing edge; on first load the head joins
              // the mount cascade as item 0, or it pops in while the rows under it rise. Same
              // shape and curve as `staggerRowItem`. "100%" so the row genuinely enters from off
              // the edge (a 24px nudge just twitches); the clip is `overflow-hidden` on both
              // axes, and a percent stays a full entrance at every breakpoint.
              initial={
                hasArrival ? { opacity: 0, x: "100%" } : { opacity: 0, y: 5 }
              }
              animate={{ opacity: 1, x: 0, y: 0 }}
              transition={hasArrival ? transitionEmphasized : transitionStandard}
            >
              {renderRow(visible[0], 0)}
            </motion.div>

            {/* ── History ──
                One transform on the whole group: per-row FLIP via `layout` would be five
                concurrent animations on an ARM32 SoC, and the budget is three. Keyed on the
                head so the push replays only when a new event arrived. */}
            {visible.length > 1 && (
              <motion.div
                key={`history-${headKey ?? "none"}`}
                className="flex flex-col gap-2"
                variants={historyGroup}
                initial={hasArrival ? "pushed" : "settled"}
                animate="visible"
              >
                {visible.slice(1).map((event, i) => (
                  // Children carry only `variants`. On arrival their initial state is "pushed",
                  // which they do not define, so they sit at rest and the cascade stays mount-only.
                  <motion.div key={eventKey(event)} variants={staggerRowItem}>
                    {renderRow(event, i + 1)}
                  </motion.div>
                ))}
              </motion.div>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
};

export default RecentActivitiesComponent;
