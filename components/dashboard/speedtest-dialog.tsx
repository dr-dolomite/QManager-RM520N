// The Speedtest dialog: eleven states in one panel, held together by one colour contract.

"use client";

import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import { useTranslation } from "react-i18next";

import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { TonalBanner } from "@/components/ui/tonal-banner";
import {
  MaterialSymbol,
  type MaterialSymbolName,
} from "@/components/ui/material-symbol";
import {
  DUR,
  EASE_EMPHASIZED,
  staggerContainer,
  staggerItem,
  transitionEmphasized,
} from "@/lib/motion";
import { cn } from "@/lib/utils";
import {
  LIVE_INTERVAL_MS,
  useSpeedtest,
  type SpeedtestPhase,
} from "@/hooks/use-speedtest";
import {
  SPEEDTEST_STEPS,
  resolveStepStates,
  type SpeedtestStep,
  type SpeedtestStepState,
} from "@/lib/speedtest-phases";
import {
  bytesToMbps,
  formatBytes,
  type SpeedtestFinalResult,
} from "@/types/speedtest";

// One hue per measurement, held from the step chip to the live meter to the result tile:
//   Download -> Downlink Rose (`--downlink-*`), Upload -> Uplink Cyan (`--uplink-*`),
//   Latency -> neutral, because latency has no direction.
// A download figure is never cyan and an upload never rose, so a finished run reads without
// labels; that is why the active chip's fill is a direction role, not a status role
// (DESIGN.md > Identity-Chip Rule). Direction and radio are orthogonal (DESIGN.md > The
// Direction-Is-Not-A-Radio Rule): blue is the 5G NR identity, the brand and "in progress",
// violet is LTE, so neither may mean download or upload.
//
// Decisions worth keeping:
//  1. The dialog can always be closed. The run is a detached process that `refreshStatus()`
//     re-attaches to on reopen, so blocking the close protected nothing.
//  2. The number never eases. Live Mbps/ms are mono with `tabular-nums`, repainted on the
//     500ms poll with no tween, because a tweened figure misreports the modem. `TickGroup`
//     and `useValueTick` are absent on purpose: a 700ms dip tuned for the ~3s dashboard poll
//     would strobe at 500ms.
//  3. The progress bar is data: `TrackBar` transitions `scaleX` linearly at the poll cadence.
//  4. The step chips survive failure, via `resolveStepStates(phase, failedAt)`: "failed during
//     upload, download finished" is diagnostic.
//
// Display numerals (44px ping, 52px live throughput, 26px result tile) are off DESIGN.md's
// ramp, which tops out at the 30px Display step. They are deliberate: for ~40 seconds this
// surface's whole job is one number changing, and at 30px it competes with the dialog title.
// They are scoped to this file; every other size is a documented step.
//
// The step chips are a stepper, not status badges: a documented departure from the
// Filled-Chip Rule's "always a `Badge` variant", because the active state carries the
// measurement's identity hue and `Badge` has no `uplink` role. Each state still has a distinct
// non-chromatic mark (check, breathing dot, filled `error`, hollow ring) and an `sr-only`
// status word.

interface SpeedtestDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

// -----------------------------------------------------------------------------
// The colour contract, as tokens
// -----------------------------------------------------------------------------

interface RoleTokens {
  /** Tonal container fill + its measured ink. Solid-Container Rule: never a wash. */
  container: string;
  /** The role's strong fill — dots, bar fills, glyph discs. */
  strong: string;
  /** The role's strong fill as ink. */
  ink: string;
  /** Direction glyph for the measurement. */
  glyph: MaterialSymbolName;
}

const ROLE: Record<SpeedtestStep, RoleTokens> = {
  ping: {
    container: "bg-surface-container-high text-on-surface",
    strong: "bg-on-surface-variant",
    ink: "text-on-surface-variant",
    glyph: "network_ping",
  },
  download: {
    container: "bg-downlink-container text-on-downlink-container",
    strong: "bg-downlink",
    ink: "text-downlink-on-surface",
    glyph: "arrow_downward",
  },
  upload: {
    container: "bg-uplink-container text-on-uplink-container",
    strong: "bg-uplink",
    ink: "text-uplink-on-surface",
    glyph: "arrow_upward",
  },
};

/** Label key per step. `ping` is presented as "Latency" — that is what is measured. */
const STEP_LABEL_KEY: Record<SpeedtestStep, string> = {
  ping: "speedtest.step_latency",
  download: "speedtest.step_download",
  upload: "speedtest.step_upload",
};

/** The `sr-only` word that carries each chip state without relying on colour. */
const STEP_STATUS_KEY: Record<SpeedtestStepState, string> = {
  past: "speedtest.step_status_done",
  active: "speedtest.step_status_active",
  failed: "speedtest.step_status_failed",
  future: "speedtest.step_status_pending",
};

// -----------------------------------------------------------------------------
// Formatting — machine voice
// -----------------------------------------------------------------------------

/** Two decimals under 100 Mbps, one above: the figure's width is what is controlled, and a 6-character number in the 52px face is already the widest thing in the dialog. */
function mbpsText(bytesPerSec: number): string {
  const mbps = bytesToMbps(bytesPerSec);
  return mbps >= 100 ? mbps.toFixed(1) : mbps.toFixed(2);
}

// TrackBar: the progress bar, local by design. `components/ui/progress.tsx` ships
// `transition-all` at 150ms for the whole product, so retiming it here would retime every
// bar. This fill moves linearly at the poll cadence (`LIVE_INTERVAL_MS`).

function TrackBar({
  value,
  trackClassName,
  fillClassName,
}: {
  /** 0–1. */
  value: number;
  trackClassName: string;
  fillClassName: string;
}) {
  const pct = Math.max(0, Math.min(100, value * 100));
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      className={cn("rounded-pill h-2 w-full overflow-hidden", trackClassName)}
    >
      <span
        className={cn(
          "rounded-pill block h-full w-full origin-left",
          // A sanctioned exception to The One-Scale Rule (DESIGN.md > Motion): the bar bridges
          // one throughput sample to the next, so `linear` is correct where the system's curves
          // would ease the data. `motion-safe:` gates it: a bar that jumps is honest.
          // The duration is an inline style because it is the poll cadence, which the hook
          // owns: change `LIVE_INTERVAL_MS` and the bar follows.
          "ease-linear motion-safe:transition-transform",
          fillClassName,
        )}
        style={{
          transform: `scaleX(${pct / 100})`,
          transitionDuration: `${LIVE_INTERVAL_MS}ms`,
        }}
      />
    </div>
  );
}

// -----------------------------------------------------------------------------
// StepChips — Latency · Download · Upload
// -----------------------------------------------------------------------------

function StepChips({
  phase,
  failedAt,
}: {
  phase: SpeedtestPhase;
  failedAt: SpeedtestStep | null;
}) {
  const { t } = useTranslation("dashboard");
  const states = resolveStepStates(phase, failedAt);

  return (
    <div className="flex items-center justify-center gap-2">
      {SPEEDTEST_STEPS.map((step, i) => {
        const state = states[step];
        const role = ROLE[step];
        // The connector leading INTO a chip lights in that chip's own hue once
        // the sequence has reached it, so the row reads as a track being filled
        // rather than as three unrelated pills.
        const reached = state === "past" || state === "active";

        return (
          <React.Fragment key={step}>
            {i > 0 && (
              <span
                aria-hidden="true"
                className={cn(
                  "h-px w-[22px] flex-none",
                  "transition-colors duration-[var(--duration-standard)] ease-standard",
                  reached ? role.strong : "bg-outline",
                )}
              />
            )}
            <span
              className={cn(
                "rounded-pill inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold whitespace-nowrap",
                // Container morph on the standard clock — the completing step
                // should be felt peripherally before it is read.
                "transition-colors duration-[var(--duration-standard)] ease-standard",
                state === "past" &&
                  "bg-success-container text-on-success-container",
                state === "failed" &&
                  "bg-destructive-container text-on-destructive-container",
                state === "active" && role.container,
                state === "future" && "bg-surface-container text-on-surface-variant",
              )}
            >
              <StepMark state={state} strong={role.strong} />
              {t(STEP_LABEL_KEY[step])}
              <span className="sr-only"> — {t(STEP_STATUS_KEY[state])}</span>
            </span>
          </React.Fragment>
        );
      })}
    </div>
  );
}

/**
 * The non-chromatic half of a step chip. Four states, four distinct marks — no
 * two states in this slot share a shape, because `success-container` and
 * `warning-container` measure ~1.03:1 apart and the chip row would otherwise be
 * unreadable in grayscale.
 */
function StepMark({
  state,
  strong,
}: {
  state: SpeedtestStepState;
  strong: string;
}) {
  if (state === "past") {
    return <MaterialSymbol name="check" filled size={14} className="flex-none" />;
  }
  if (state === "failed") {
    return <MaterialSymbol name="error" filled size={14} className="flex-none" />;
  }
  if (state === "active") {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "size-[7px] flex-none rounded-pill",
          // Ambient, and gated on real state: this breathes only while the
          // measurement it names is actually in flight.
          "motion-safe:animate-pulse",
          strong,
        )}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="border-outline size-[7px] flex-none rounded-pill border"
    />
  );
}

// -----------------------------------------------------------------------------
// IdleBody — description, server picker, CTA
// -----------------------------------------------------------------------------

function IdleBody({
  t,
  isAvailable,
  servers,
  selectedServer,
  isLoadingServers,
  serversError,
  onSelectServer,
  onRefreshServers,
  onStart,
}: {
  t: (key: string, opts?: Record<string, unknown>) => string;
  isAvailable: boolean | null;
  servers: ReturnType<typeof useSpeedtest>["servers"];
  selectedServer: number | null;
  isLoadingServers: boolean;
  serversError: boolean;
  onSelectServer: (id: number | null) => void;
  onRefreshServers: () => void;
  onStart: () => void;
}) {
  // `isAvailable === null` is the availability check in flight. The CTA is held without an
  // orphan error line under it, which would read as the feature being broken.
  const ctaHeld = isAvailable !== true;

  const selectedLabel = React.useMemo(() => {
    if (selectedServer === null) return t("speedtest.server_automatic");
    const match = servers.find((s) => s.id === selectedServer);
    if (!match) return `#${selectedServer}`;
    return t("speedtest.server_option", {
      name: match.name,
      location: match.location,
      country: match.country,
    });
  }, [selectedServer, servers, t]);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-on-surface-variant text-sm leading-[1.55]">
        {t("speedtest.dialog_idle_description")}
      </p>

      {/* A failed server list never blocks the test: "Automatic" stays selectable, because the
          CLI picks the nearest server when given no id. */}
      {serversError ? (
        <div className="flex flex-col gap-2.5">
          <TonalBanner
            tone="warning"
            icon="cloud_off"
            title={t("speedtest.servers_error_title")}
          >
            {t("speedtest.servers_error_body")}
          </TonalBanner>
          <button
            type="button"
            onClick={onRefreshServers}
            disabled={isLoadingServers}
            className="bg-surface-container text-on-surface-variant hover:bg-surface-container-high rounded-pill inline-flex h-9 items-center gap-2 self-start px-4 text-[13px] font-semibold transition-colors duration-[var(--duration-quick)] ease-out disabled:opacity-60"
          >
            <MaterialSymbol
              name="refresh"
              size={16}
              className={cn(
                "flex-none",
                isLoadingServers && "motion-safe:animate-spin",
              )}
            />
            {t("speedtest.servers_retry_button")}
          </button>
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <div className="flex items-center">
          <span className="text-[13px] font-semibold">
            {t("speedtest.server_label")}
          </span>
          <button
            type="button"
            onClick={onRefreshServers}
            disabled={isLoadingServers}
            aria-label={t("speedtest.refresh_aria")}
            className="bg-surface-container text-on-surface-variant hover:bg-surface-container-high ml-auto grid size-[30px] place-items-center rounded-pill transition-colors duration-[var(--duration-quick)] ease-out disabled:opacity-60"
          >
            <MaterialSymbol
              name="refresh"
              size={17}
              className={cn(
                isLoadingServers && "motion-safe:animate-spin",
              )}
            />
          </button>
        </div>

        {isLoadingServers && servers.length === 0 ? (
          <Skeleton className="rounded-pill bg-surface-container h-[46px] w-full" />
        ) : (
          // A DropdownMenu rather than `Select`: the shared trigger bakes in a lucide chevron,
          // and /dashboard is inside the Icon-Boundary Rule's Material-Symbols scope.
          // Hand-composing keeps the pill's 46px geometry and its glyphs Material.
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t("speedtest.server_select_aria")}
                className="bg-surface-container hover:bg-surface-container-high rounded-pill flex h-[46px] w-full items-center gap-2.5 px-4 text-left transition-colors duration-[var(--duration-quick)] ease-out"
              >
                <MaterialSymbol
                  name="dns"
                  size={18}
                  className="text-on-surface-variant flex-none"
                />
                <span className="min-w-0 truncate text-[13px] font-medium">
                  {selectedLabel}
                </span>
                <MaterialSymbol
                  name="unfold_more"
                  size={18}
                  className="text-on-surface-variant ml-auto flex-none"
                />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="rounded-field max-h-64 w-(--radix-dropdown-menu-trigger-width)"
            >
              <ServerOption
                selected={selectedServer === null}
                label={t("speedtest.server_automatic")}
                onSelect={() => onSelectServer(null)}
              />
              {servers.map((s) => (
                <ServerOption
                  key={s.id}
                  selected={selectedServer === s.id}
                  label={t("speedtest.server_option", {
                    name: s.name,
                    location: s.location,
                    country: s.country,
                  })}
                  onSelect={() => onSelectServer(s.id)}
                />
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      <div className="flex flex-col items-center gap-2 pt-1">
        <button
          type="button"
          onClick={onStart}
          disabled={ctaHeld}
          className={cn(
            "rounded-pill inline-flex h-[46px] items-center gap-2 px-[26px] text-sm font-semibold",
            "transition-colors duration-[var(--duration-standard)] ease-standard",
            // The held state is a designed state, not a broken one — the stock
            // 50% disabled wash reads as failure on a primary CTA.
            "disabled:opacity-100",
            ctaHeld
              ? "bg-surface-container-high text-on-surface-variant"
              : "bg-primary text-primary-foreground hover:bg-primary/90",
          )}
        >
          <MaterialSymbol
            name="play_arrow"
            filled
            size={19}
            className="flex-none"
          />
          {t("speedtest.run_button")}
        </button>
        {/* A run costs real cellular data. On a metered SIM that is not a
            footnote, so it sits with the button that spends it. */}
        <p className="text-on-surface-variant text-center text-xs">
          {t("speedtest.data_cost_notice")}
        </p>
      </div>
    </div>
  );
}

function ServerOption({
  selected,
  label,
  onSelect,
}: {
  selected: boolean;
  label: string;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuItem
      onSelect={onSelect}
      className="rounded-field gap-2 px-3 py-2 text-[13px]"
    >
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {selected ? (
        <MaterialSymbol
          name="check"
          size={16}
          className="text-primary flex-none"
        />
      ) : null}
    </DropdownMenuItem>
  );
}

// -----------------------------------------------------------------------------
// Running bodies
// -----------------------------------------------------------------------------

function InitializingBody({
  t,
  serverLine,
}: {
  t: (key: string) => string;
  serverLine: string | null;
}) {
  return (
    <div className="flex flex-col items-center gap-3.5 pt-7 pb-5.5">
      <MaterialSymbol
        name="progress_activity"
        size={38}
        className="text-primary motion-safe:animate-spin"
      />
      <span className="text-base font-semibold">
        {t("speedtest.connecting_message")}
      </span>
      {serverLine ? (
        <span className="text-on-surface-variant font-mono text-[13px]">
          {serverLine}
        </span>
      ) : null}
    </div>
  );
}

function PingBody({
  t,
  latency,
  progress,
}: {
  t: (key: string) => string;
  latency: number | null;
  progress: number;
}) {
  const role = ROLE.ping;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col items-center gap-2 pt-2.5 pb-1">
        <MaterialSymbol
          name="network_ping"
          filled
          size={26}
          className={cn(
            role.ink,
            "motion-safe:animate-pulse",
          )}
        />
        <span
          className="flex items-baseline gap-1.5"
          aria-live="polite"
          aria-atomic="true"
        >
          <span className="text-[44px] leading-none font-semibold tracking-[-0.02em] tabular-nums">
            {latency === null ? "—" : latency.toFixed(1)}
          </span>
          <span className="text-on-surface-variant text-sm">
            {t("speedtest.unit_ms")}
          </span>
        </span>
        <span className="text-on-surface-variant text-[13px]">
          {t("speedtest.testing_latency_message")}
        </span>
      </div>
      <TrackBar
        value={progress}
        trackClassName="bg-surface-container"
        fillClassName={role.strong}
      />
    </div>
  );
}

function TransferBody({
  t,
  step,
  bandwidth,
  bytes,
  progress,
}: {
  t: (key: string, opts?: Record<string, unknown>) => string;
  step: "download" | "upload";
  /**
   * `null` until the first progress line of this phase lands: Ookla emits nothing for the
   * first fraction of a second, and `0.00` would be a false claim about the connection, so
   * it renders an em dash (the dashboard tile does the same).
   */
  bandwidth: number | null;
  bytes: number | null;
  progress: number;
}) {
  const role = ROLE[step];
  const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100);

  return (
    <div className={cn("rounded-tile flex flex-col gap-2.5 px-4.5 py-3.5", role.container)}>
      <div className="flex items-center gap-2">
        <MaterialSymbol name={role.glyph} size={18} className="flex-none" />
        <span className="text-[13px] font-semibold">
          {t(STEP_LABEL_KEY[step])}
        </span>
        {bytes !== null ? (
          <span className="ml-auto text-xs tabular-nums opacity-80">
            {t("speedtest.bytes_transferred", { bytes: formatBytes(bytes) })}
          </span>
        ) : null}
      </div>

      {/* The figure repaints on the poll tick with no tween — see the header. */}
      <div
        className="flex items-baseline gap-[7px]"
        aria-live="polite"
        aria-atomic="true"
      >
        <span className="text-[52px] leading-none font-semibold tracking-[-0.03em] tabular-nums">
          {bandwidth === null ? "—" : mbpsText(bandwidth)}
        </span>
        <span className="text-base font-semibold opacity-75">
          {t("speedtest.unit_mbps")}
        </span>
      </div>

      {/* The neutral surface step, not a veil. A fixed `bg-white/45` over `downlink-container`
          computes to L~0.62 in dark against a `downlink` fill at L 0.66, unreadable.
          `surface-container-high` (0.938 light / 0.235 dark) clears both direction containers
          in both themes and reads as a recessed groove. */}
      <TrackBar
        value={progress}
        trackClassName="bg-surface-container-high"
        fillClassName={role.strong}
      />
      <span className="text-xs tabular-nums opacity-80">{pct}%</span>
    </div>
  );
}

// -----------------------------------------------------------------------------
// CompleteBody
// -----------------------------------------------------------------------------

function ResultTile({
  step,
  label,
  value,
  unit,
}: {
  step: SpeedtestStep;
  label: string;
  value: string;
  unit: string;
}) {
  const role = ROLE[step];
  return (
    <motion.div
      variants={staggerItem}
      className={cn(
        "rounded-tile flex flex-col items-center gap-1.5 px-2 py-3.5 text-center",
        role.container,
      )}
    >
      <span className="inline-flex items-center gap-1 text-xs font-semibold">
        <MaterialSymbol name={role.glyph} size={14} className="flex-none" />
        {label}
      </span>
      <span className="flex items-baseline gap-1">
        {/* Display numeral — see the DISPLAY NUMERALS note in the header. */}
        <span className="text-[26px] leading-none font-semibold tabular-nums">
          {value}
        </span>
        <span className="text-xs opacity-75">{unit}</span>
      </span>
    </motion.div>
  );
}

function MetricPill({
  label,
  value,
  good,
}: {
  label: string;
  value: string;
  /** Renders the value in the success ink — used for a zero packet loss. */
  good?: boolean;
}) {
  return (
    <div className="bg-surface-container rounded-pill flex items-center justify-between gap-2 px-3.5 py-2.5">
      <dt className="text-on-surface-variant text-xs font-semibold">{label}</dt>
      <dd
        className={cn(
          "text-xs font-semibold tabular-nums",
          good && "text-success",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

function CompleteBody({
  t,
  result,
  onStart,
}: {
  t: (key: string, opts?: Record<string, unknown>) => string;
  result: SpeedtestFinalResult;
  onStart: () => void;
}) {
  const absent = t("speedtest.metric_absent");
  const ms = t("speedtest.unit_ms");

  // Every optional read renders an explicit absent state: a blank cell in a 2-up grid reads
  // as a layout bug, and "Not reported" is a fact the user can act on.
  const packetLoss =
    result.packetLoss !== undefined
      ? `${result.packetLoss.toFixed(2)}%`
      : absent;
  const dlLatency =
    result.download.latency?.iqm !== undefined
      ? `${result.download.latency.iqm.toFixed(1)} ${ms}`
      : absent;
  const ulLatency =
    result.upload.latency?.iqm !== undefined
      ? `${result.upload.latency.iqm.toFixed(1)} ${ms}`
      : absent;

  return (
    <div className="flex flex-col gap-4">
      {/* Recipe 02: the three headline figures cascade in 60ms apart, so the
          result assembles itself rather than appearing whole. */}
      <motion.div
        variants={staggerContainer}
        initial="hidden"
        animate="visible"
        className="grid grid-cols-3 gap-2.5"
      >
        <ResultTile
          step="download"
          label={t("speedtest.result_download")}
          value={mbpsText(result.download.bandwidth)}
          unit={t("speedtest.unit_mbps")}
        />
        <ResultTile
          step="upload"
          label={t("speedtest.result_upload")}
          value={mbpsText(result.upload.bandwidth)}
          unit={t("speedtest.unit_mbps")}
        />
        <ResultTile
          step="ping"
          label={t("speedtest.result_ping")}
          value={result.ping.latency.toFixed(1)}
          unit={ms}
        />
      </motion.div>

      <dl className="grid grid-cols-2 gap-1.5">
        <MetricPill
          label={t("speedtest.metric_jitter")}
          value={`${result.ping.jitter.toFixed(1)} ${ms}`}
        />
        <MetricPill
          label={t("speedtest.metric_packet_loss")}
          value={packetLoss}
          good={result.packetLoss === 0}
        />
        <MetricPill label={t("speedtest.metric_dl_latency")} value={dlLatency} />
        <MetricPill label={t("speedtest.metric_ul_latency")} value={ulLatency} />
      </dl>

      <div className="bg-surface-container rounded-tile flex items-center gap-2.5 px-4 py-3">
        <MaterialSymbol
          name="dns"
          size={18}
          className="text-primary flex-none"
        />
        <span className="text-on-surface-variant min-w-0 truncate text-xs font-semibold">
          {result.server.name} ({result.server.location},{" "}
          {result.server.country})
        </span>
        <span className="ml-auto flex-none text-xs font-semibold tabular-nums">
          <span className="sr-only">{t("speedtest.metric_dl_data")}: </span>
          {formatBytes(result.download.bytes)}
          <span aria-hidden="true"> / </span>
          <span className="sr-only">{t("speedtest.metric_ul_data")}: </span>
          {formatBytes(result.upload.bytes)}
        </span>
      </div>

      <p className="text-on-surface-variant truncate text-center text-xs">
        {t("speedtest.result_isp")}: {result.isp}
      </p>

      {/* `flex-wrap` and a centred row: Ookla emits an empty `url` when the result upload
          fails, and the button must stay centred when the link is gone. */}
      <div className="flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={onStart}
          className="bg-primary text-primary-foreground hover:bg-primary/90 rounded-pill inline-flex h-10 pointer-coarse:h-11 items-center gap-2 px-[22px] text-sm font-semibold transition-colors duration-[var(--duration-standard)] ease-standard"
        >
          <MaterialSymbol
            name="play_arrow"
            filled
            size={18}
            className="flex-none"
          />
          {t("speedtest.run_again_button")}
        </button>
        {result.result?.url ? (
          <a
            href={result.result.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-on-surface-variant hover:text-foreground inline-flex items-center gap-1.5 text-[13px] underline underline-offset-[3px] transition-colors duration-[var(--duration-quick)] ease-out"
          >
            <MaterialSymbol
              name="open_in_new"
              size={15}
              className="flex-none"
            />
            {t("speedtest.view_result_link")}
          </a>
        ) : null}
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// ErrorBody
// -----------------------------------------------------------------------------

function ErrorBody({
  t,
  error,
  failedAt,
  phaseFigures,
  onStart,
}: {
  t: (key: string, opts?: Record<string, unknown>) => string;
  error: string | null;
  failedAt: SpeedtestStep | null;
  phaseFigures: ReturnType<typeof useSpeedtest>["phaseFigures"];
  onStart: () => void;
}) {
  const headline = failedAt
    ? t("speedtest.failed_during", { step: t(STEP_LABEL_KEY[failedAt]) })
    : t("speedtest.try_again_button");

  // Anything a completed step measured before the run died is worth more than the failure alone.
  const salvaged: { step: SpeedtestStep; value: number }[] = [];
  if (phaseFigures.download !== undefined && failedAt !== "download") {
    salvaged.push({ step: "download", value: phaseFigures.download });
  }
  if (phaseFigures.upload !== undefined && failedAt !== "upload") {
    salvaged.push({ step: "upload", value: phaseFigures.upload });
  }

  return (
    <div className="flex flex-col gap-4">
      <div
        role="alert"
        className="bg-destructive-container text-on-destructive-container rounded-tile flex flex-col items-center gap-3 px-4 py-4.5"
      >
        <MaterialSymbol name="error" filled size={30} className="flex-none" />
        <span className="text-center text-sm font-semibold">{headline}</span>
        {error ? (
          // Raw backend detail is machine voice — it is a string the device
          // produced, not a sentence we wrote.
          <span className="text-center font-mono text-xs leading-[1.5] break-words">
            {error}
          </span>
        ) : null}
      </div>

      {salvaged.length > 0 ? (
        <dl className="grid grid-cols-2 gap-1.5">
          {salvaged.map(({ step, value }) => (
            <MetricPill
              key={step}
              label={t(STEP_LABEL_KEY[step])}
              value={`${mbpsText(value)} ${t("speedtest.unit_mbps")}`}
            />
          ))}
        </dl>
      ) : null}

      <button
        type="button"
        onClick={onStart}
        className="border-outline hover:bg-surface-container rounded-pill mx-auto inline-flex h-10 pointer-coarse:h-11 items-center gap-2 border bg-transparent px-[22px] text-sm font-semibold transition-colors duration-[var(--duration-quick)] ease-out"
      >
        <MaterialSymbol
          name="play_arrow"
          filled
          size={18}
          className="flex-none"
        />
        {t("speedtest.try_again_button")}
      </button>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Body mode resolution
// -----------------------------------------------------------------------------

type BodyMode =
  | "unavailable"
  | "idle"
  | "initializing"
  | "ping"
  | "download"
  | "upload"
  | "complete"
  | "error";

/**
 * One pure function decides what the panel shows, so the header, the step chips and the body
 * cannot disagree and no input renders a blank dialog. Two guards: `complete` without a
 * result falls back to `idle` (reachable: `refreshStatus()` can report `complete` while the
 * result is still being read off disk), and `unavailable` is checked last, because a cached
 * result or a run in flight is real information that "the CLI is missing" would hide.
 */
function resolveBodyMode(
  phase: SpeedtestPhase,
  result: SpeedtestFinalResult | null,
  isAvailable: boolean | null,
): BodyMode {
  if (phase === "complete") return result ? "complete" : "idle";
  if (phase !== "idle") return phase;
  return isAvailable === false ? "unavailable" : "idle";
}

// =============================================================================
// SpeedtestDialog
// =============================================================================

export function SpeedtestDialog({ open, onOpenChange }: SpeedtestDialogProps) {
  const { t } = useTranslation("dashboard");
  const {
    isAvailable,
    phase,
    progress,
    currentProgress,
    result,
    error,
    failedAt,
    phaseFigures,
    isRunning,
    servers,
    selectedServer,
    isLoadingServers,
    serversError,
    start,
    refreshStatus,
    fetchServers,
    setSelectedServer,
  } = useSpeedtest();

  // On open: re-attach to any run already in flight, and refresh the list.
  React.useEffect(() => {
    if (open) {
      refreshStatus();
      fetchServers();
    }
  }, [open, refreshStatus, fetchServers]);

  const mode = resolveBodyMode(phase, result, isAvailable);

  // `null`, not 0, when no progress line for the phase has arrived: a zero is a reading the
  // modem never took.
  const liveBandwidth =
    currentProgress?.type === "download"
      ? currentProgress.download.bandwidth
      : currentProgress?.type === "upload"
        ? currentProgress.upload.bandwidth
        : null;

  const liveBytes =
    currentProgress?.type === "download"
      ? currentProgress.download.bytes
      : currentProgress?.type === "upload"
        ? currentProgress.upload.bytes
        : null;

  const liveLatency =
    currentProgress?.type === "ping" ? currentProgress.ping.latency : null;

  const serverLine =
    currentProgress?.type === "testStart"
      ? `${currentProgress.server.name} — ${currentProgress.server.location}`
      : null;

  // The chips belong to the running sequence and the post-mortem only: on idle they would
  // promise a test that has not started, and a finished run's tiles already say it.
  const showChips =
    mode === "ping" ||
    mode === "download" ||
    mode === "upload" ||
    mode === "error";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className={cn(
          "rounded-card gap-5 p-6 sm:max-w-md",
          "max-h-[85vh] overflow-y-auto",
          // The panel changes size and shape, so it arrives on the emphasized clock. The state
          // qualifier matters: unqualified, this also named the closed state, where
          // `dialog.tsx` exits on `quick`. Measured: the primitive's
          // `data-[state=closed]:duration-…` (0,2,0) outranks the bare utility (0,1,0), so the
          // qualifier removes a latent trap rather than repairing a live one; at a tie only
          // Tailwind's name sort decides.
          "data-[state=open]:duration-[var(--duration-emphasized)]",
          "data-[state=open]:ease-emphasized",
        )}
      >
        <DialogHeader className="flex-row items-center gap-2 space-y-0 text-left">
          <DialogTitle className="text-base font-semibold">
            {t("speedtest.title")}
          </DialogTitle>
          {isRunning ? (
            <Badge variant="info" className="gap-1.5">
              <MaterialSymbol
                name="progress_activity"
                size={12}
                className="motion-safe:animate-spin"
              />
              {t("speedtest.running_badge")}
            </Badge>
          ) : null}
          <DialogClose asChild>
            <button
              type="button"
              aria-label={t("speedtest.close_aria")}
              className="text-on-surface-variant hover:bg-surface-container ml-auto grid size-8 flex-none place-items-center rounded-pill transition-colors duration-[var(--duration-quick)] ease-out"
            >
              <MaterialSymbol name="close" size={20} />
            </button>
          </DialogClose>
        </DialogHeader>

        {showChips ? <StepChips phase={phase} failedAt={failedAt} /> : null}

        {/* Phase swaps ride the emphasized curve. `mode="wait"` keeps the panels from
            overlapping while the box changes height; the exit is `quick` so the wait does not
            read as a stall. */}
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={mode}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0, transition: transitionEmphasized }}
            exit={{
              opacity: 0,
              transition: { duration: DUR.quick, ease: EASE_EMPHASIZED },
            }}
          >
            {mode === "unavailable" ? (
              <div className="bg-warning-container text-on-warning-container rounded-tile flex flex-col items-center gap-2.5 px-4 py-4.5 text-center">
                <MaterialSymbol
                  name="cloud_off"
                  filled
                  size={30}
                  className="flex-none"
                />
                <span className="text-sm font-semibold">
                  {t("speedtest.unavailable_title")}
                </span>
                <span className="text-[13px] leading-[1.5]">
                  {t("speedtest.unavailable_body")}
                </span>
              </div>
            ) : null}

            {mode === "idle" ? (
              <IdleBody
                t={t}
                isAvailable={isAvailable}
                servers={servers}
                selectedServer={selectedServer}
                isLoadingServers={isLoadingServers}
                serversError={serversError}
                onSelectServer={setSelectedServer}
                onRefreshServers={fetchServers}
                onStart={start}
              />
            ) : null}

            {mode === "initializing" ? (
              <InitializingBody t={t} serverLine={serverLine} />
            ) : null}

            {mode === "ping" ? (
              <PingBody t={t} latency={liveLatency} progress={progress} />
            ) : null}

            {mode === "download" || mode === "upload" ? (
              <TransferBody
                t={t}
                step={mode}
                bandwidth={liveBandwidth}
                bytes={liveBytes}
                progress={progress}
              />
            ) : null}

            {mode === "complete" && result ? (
              <CompleteBody t={t} result={result} onStart={start} />
            ) : null}

            {mode === "error" ? (
              <ErrorBody
                t={t}
                error={error}
                failedAt={failedAt}
                phaseFigures={phaseFigures}
                onStart={start}
              />
            ) : null}
          </motion.div>
        </AnimatePresence>
      </DialogContent>
    </Dialog>
  );
}
