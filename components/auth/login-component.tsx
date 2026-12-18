"use client";

// Pre-auth login card: password field, lockout countdown, recovery disclosure.
// Every string is keyed and failures branch on the backend error code, not its
// English `detail`. The lockout is warning-toned (it self-clears); destructive is
// only for the failed attempt. MaterialSymbol needs `size` at every call site, since
// its inline fontSize outranks `size-*`.

import { useCallback, useEffect, useState } from "react";
import { motion, type Variants } from "motion/react";
import { useMotionReduced } from "@/components/motion-preference";
import { useTranslation } from "react-i18next";

import { useLogin } from "@/hooks/use-auth";
import { BODY, EMPHASIS } from "@/components/pre-auth-type";
import { SLOT, withSlot } from "@/components/auth/interpolation-slot";
import { LoginDeviceName } from "@/components/auth/login-device-name";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MaterialSymbol } from "@/components/ui/material-symbol";
import { Spinner } from "@/components/ui/spinner";
import { TonalBanner } from "@/components/ui/tonal-banner";
import { resolveErrorMessage } from "@/lib/i18n/resolve-error";
import type { TFunction } from "i18next";

import { DUR, EASE_STANDARD, STAGGER_STEP, staggerItem } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { SeasonalSnowCap } from "@/components/holiday/snow-cap";

/**
 * Both the banner and the button render the countdown through this, so the two
 * clocks always match.
 */
function tabularCount(value: string) {
  return <span className="font-semibold tabular-nums">{value}</span>;
}

/**
 * `28s` under a minute, `4:32` above it (the lockout ladder reaches 900s). Only
 * the seconds unit goes through `t()`; mm:ss is a numeric convention.
 */
function formatLockout(totalSeconds: number, t: TFunction): string {
  if (totalSeconds < 60)
    return t("login.lockout_seconds", { seconds: totalSeconds });
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Card entrance (Motion Guide recipes 01 and 02): the card rises 10px on the
 * standard curve while its groups settle a `STAGGER_STEP` apart.
 */
const cardVariants: Variants = {
  hidden: { opacity: 0, y: 10 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      duration: DUR.standard,
      ease: EASE_STANDARD,
      staggerChildren: STAGGER_STEP,
    },
  },
};

type InlineError =
  | { kind: "invalid"; attemptsRemaining?: number }
  | { kind: "generic"; message: string }
  | null;

export default function LoginComponent() {
  const { t } = useTranslation("common");
  const { status, login, lockout } = useLogin();

  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<InlineError>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [retryAfter, setRetryAfter] = useState(0);
  const [seededFrom, setSeededFrom] = useState(lockout);
  // First mount per session animates; later visits (post-logout, deferred-reboot
  // return) skip it. Read once so re-renders don't re-read sessionStorage.
  const [animateMount] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      const seen = window.sessionStorage.getItem("qm_login_mounted");
      if (!seen) window.sessionStorage.setItem("qm_login_mounted", "1");
      return !seen;
    } catch {
      return true;
    }
  });

  // Safe to read here: the card only renders after `status` resolves on the client.
  const wasOffline =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("reason") === "offline";

  // Redirect to the dedicated onboarding wizard when this is a fresh install.
  useEffect(() => {
    if (status === "setup_required") {
      window.location.href = "/setup/";
    }
  }, [status]);

  // Seed the countdown from the server (`check.sh` via `useLogin`) so a refresh
  // mid-lockout shows the locked state at once. Adjusted during render, not in an
  // effect, so it paints with the card.
  if (lockout !== seededFrom) {
    setSeededFrom(lockout);
    if (lockout.active && lockout.retryAfter > 0) {
      setRetryAfter(Math.max(retryAfter, lockout.retryAfter));
    }
  }

  useEffect(() => {
    if (retryAfter <= 0) return;
    const id = setInterval(() => {
      setRetryAfter((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [retryAfter]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setError(null);
      setIsSubmitting(true);
      try {
        const result = await login(password);
        if (result.success) return;

        // Branch on the sentinel, not on `retry_after` truthiness: a lockout with
        // under a second left reports 0 and must still read as a lockout.
        if (result.error === "rate_limited") {
          setRetryAfter(Math.max(0, result.retry_after ?? 0));
          // The banner carries the message; a red line under the field would repeat it.
          setError(null);
        } else if (result.error === "invalid_password") {
          setError({
            kind: "invalid",
            attemptsRemaining: result.attempts_remaining,
          });
        } else {
          setError({
            kind: "generic",
            message: resolveErrorMessage(
              t,
              result.error,
              result.detail,
              t("login.invalid_password"),
            ),
          });
        }
      } finally {
        setIsSubmitting(false);
      }
    },
    [password, login, t],
  );

  // Not a card skeleton: this resolves in one localhost CGI round-trip, so an
  // outline would flash and be gone before it could be read.
  if (status === "loading" || status === "setup_required") {
    return (
      <div
        role="status"
        aria-live="polite"
        className="text-on-surface-variant flex flex-col items-center gap-3 py-12 text-sm"
      >
        <Spinner className="size-6" />
        <span>{t("state.loading")}</span>
      </div>
    );
  }

  const isLocked = retryAfter > 0;
  const lockoutLabel = formatLockout(retryAfter, t);
  const hasNotice = wasOffline || isLocked || error !== null;

  // `attempts_remaining: 0` on an unlocked form is reachable: the count stays at 5+
  // after a lockout expires until a successful login or the 1h decay, so the next
  // wrong password re-locks. The count is dropped rather than say "0 attempts left".
  const errorMessage =
    error === null
      ? null
      : error.kind === "generic"
        ? error.message
        : typeof error.attemptsRemaining === "number" &&
            error.attemptsRemaining > 0
          ? t("login.attempts_left", { count: error.attemptsRemaining })
          : t("login.invalid_password");

  return (
    <motion.div
      variants={cardVariants}
      initial={animateMount ? "hidden" : false}
      animate="visible"
      className={cn(
        // The width cap lives on the @container/login element in app/login/page.tsx so
        // the card can query it; below the 400px cliff it takes the 24px step.
        "bg-card rounded-hero flex w-full flex-col px-6 py-9 shadow-[var(--shadow-whisper)]",
        "@[25rem]/login:px-[34px]",
        // 24px gap for plain sign-in, 20px once a notice shows, so the button stays
        // on screen on a short viewport.
        hasNotice ? "gap-5" : "gap-6",
      )}
    >
      {/* Notices have no stagger variant: they own `.animate-banner-in` (recipe 04),
          and a second transform on a wrapper would compound. */}
      {isLocked ? (
        <TonalBanner
          tone="warning"
          icon="lock_clock"
          title={t("login.locked_title")}
        >
          {withSlot(
            t("login.locked_body", { seconds: SLOT }),
            tabularCount(lockoutLabel),
          )}
        </TonalBanner>
      ) : null}

      <motion.div
        variants={staggerItem}
        className="flex flex-col items-center gap-2.5 text-center"
      >
        {/* The mark is bare, no disc: on a primary-container disc it measured 1.54:1
            against the mark's tail in dark mode. `alt=""` because the h1 names the
            device. */}
        <span className="relative block size-12 shrink-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/qmanager-mark.svg"
            alt=""
            className="size-12 object-contain"
          />
          <SeasonalSnowCap />
        </span>
        {/* The hostname is the h1 under a quiet "Sign in to" eyebrow; with no hostname
            the eyebrow is omitted and no placeholder is invented. */}
        <LoginDeviceName variant="title" />
      </motion.div>

      <form onSubmit={handleSubmit} className="contents">
        <motion.div
          variants={staggerItem}
          className={cn(
            "flex flex-col gap-2",
            // The whole group recedes while locked, so it reads as one unavailable
            // object. Tokenized to ease in at the banner's speed.
            "transition-opacity duration-[var(--duration-standard)] ease-[var(--ease-standard)]",
            isLocked && "pointer-events-none opacity-50",
          )}
        >
          {/* BODY is the shared 13px pre-auth step, not the 12px Label step: 12px above
              a 48px field reads as fine print. Changing BODY changes both pre-auth
              screens. */}
          <label htmlFor="password" className={cn(BODY, "font-semibold")}>
            {t("login.password_label")}
          </label>

          <div className="relative flex items-center">
            <Input
              id="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              // The only input on the page; focus on arrival saves a click.
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              disabled={isSubmitting || isLocked}
              aria-invalid={error !== null}
              aria-describedby={errorMessage ? "password-error" : undefined}
              className={cn(
                // Fill-only at rest: a border on a filled field is two containers for one control.
                "h-12 pr-12 pl-4",
                "placeholder:text-on-surface-variant/75",
                // Recipe 10: the ring eases in on `quick` and is never animated away.
                "transition-[box-shadow] duration-[var(--duration-quick)] ease-out",
                "focus-visible:ring-primary/50 focus-visible:ring-[3px]",
                // The error ring replaces the focus ring. `aria-invalid:ring-destructive`
                // is not redundant: input.tsx ships `aria-invalid:ring-destructive/20`,
                // and a variant utility outranks a plain one, so without it the ring
                // renders at 20% alpha.
                error !== null &&
                  "ring-destructive aria-invalid:ring-destructive dark:aria-invalid:ring-destructive focus-visible:ring-destructive ring-2 focus-visible:ring-2",
              )}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              // tabIndex -1: the reveal is a mouse/touch affordance; on keyboard it would
              // sit where a password manager's tab-to-submit lands.
              tabIndex={-1}
              disabled={isSubmitting || isLocked}
              onClick={() => setShowPassword((v) => !v)}
              aria-label={
                showPassword ? t("login.hide_password") : t("login.show_password")
              }
              className="text-on-surface-variant hover:text-foreground absolute right-[7px] size-[34px]"
            >
              <MaterialSymbol
                name={showPassword ? "visibility_off" : "visibility"}
                size={19}
              />
            </Button>
          </div>

          {/* Colour is never the only carrier: the filled `error` glyph says
              "something failed" in grayscale and under deuteranopia. */}
          {errorMessage ? (
            <span
              id="password-error"
              role="alert"
              className={cn(
                BODY,
                // `-on-surface` ink, not the container-layer role: this sits on a plain
                // --card surface (Three-Layer Rule). The ring stays `ring-destructive`.
                "text-destructive-on-surface inline-flex items-center gap-[7px] font-medium",
              )}
            >
              <MaterialSymbol
                name="error"
                filled
                size={16}
                className="flex-none"
              />
              {errorMessage}
            </span>
          ) : null}
        </motion.div>

        <motion.div variants={staggerItem} className="flex flex-col gap-3.5">
          <Button
            type="submit"
            disabled={isSubmitting || isLocked}
            aria-live="polite"
            className={cn(
              // One grid cell holds all three labels, so the button cannot resize or reflow.
              //
              // EMPHASIS (15px semibold) is the pre-auth reading step, the same one the
              // splash gives its CTA; not the Banner System's 15px.
              "grid h-12 w-full place-items-center",
              EMPHASIS,
              // The locked state is designed, not disabled: the default 50% disabled wash
              // would look broken.
              "disabled:opacity-100",
              // Tokenized, so the locked/unlocked colour morph eases instead of snapping.
              "transition-colors duration-[var(--duration-standard)] ease-[var(--ease-standard)]",
              isLocked
                ? "bg-surface-container-high text-on-surface-variant hover:bg-surface-container-high"
                : "bg-primary text-primary-foreground hover:bg-primary/90",
            )}
          >
            <SubmitLabel visible={!isSubmitting && !isLocked}>
              {t("login.submit")}
            </SubmitLabel>

            <SubmitLabel visible={isSubmitting}>
              {/* The only loop on this surface: 900ms linear, matching the disc in
                  components/ui/banner.tsx. */}
              <span className="inline-flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="block size-4 motion-safe:animate-spin rounded-full border-[2.5px] border-current border-t-transparent [animation-duration:var(--duration-emphasized)]"
                />
                {t("login.signing_in")}
              </span>
            </SubmitLabel>

            <SubmitLabel visible={isLocked}>
              <span className="inline-flex items-center gap-[9px]">
                <MaterialSymbol name="lock" size={19} className="flex-none" />
                {/* Same formatted value as the banner; the template and its sub-minute unit
                    both resolve through t(). One span, so the flex gap separates the
                    glyph from the sentence, not the sentence's own text nodes. */}
                <span>
                  {withSlot(
                    t("login.locked_countdown", { seconds: SLOT }),
                    tabularCount(lockoutLabel),
                  )}
                </span>
              </span>
            </SubmitLabel>
          </Button>
        </motion.div>
      </form>

      {/* The session-ended notice sits under the submit button, so the form
          stays the first thing the eye lands on. */}
      {wasOffline && !isLocked ? (
        <TonalBanner
          tone="warning"
          icon="wifi_off"
          title={t("login.session_expired_title")}
        >
          {t("login.session_expired")}
        </TonalBanner>
      ) : null}

      {/* Fourth stagger child: the recovery answer for anyone stranded here. */}
      <motion.div variants={staggerItem}>
        <RecoveryDisclosure />
      </motion.div>
    </motion.div>
  );
}

/**
 * "Can't sign in?" password-recovery disclosure. It is the only container size
 * change on the surface, so it takes its own `useMotionReduced()` guard: the
 * global MotionConfig switch covers transform and opacity, not
 * `grid-template-rows`. The 0fr -> 1fr row collapses without measuring height.
 */
function RecoveryDisclosure() {
  const { t } = useTranslation("common");
  const shouldReduceMotion = useMotionReduced();
  const [open, setOpen] = useState(false);
  const panelId = "login-recovery";

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={panelId}
        className={cn(
          BODY,
          "text-on-surface-variant hover:text-foreground inline-flex w-full items-center justify-center gap-1 font-medium",
          "transition-colors duration-[var(--duration-standard)] ease-[var(--ease-standard)]",
        )}
      >
        {t("login.recovery.toggle")}
        <MaterialSymbol
          name="expand_more"
          size={18}
          className={cn(
            "flex-none transition-transform duration-[var(--duration-standard)] ease-[var(--ease-standard)]",
            open && "rotate-180",
          )}
        />
      </button>

      <div
        id={panelId}
        aria-hidden={!open}
        className={cn(
          "grid",
          !shouldReduceMotion &&
            "transition-[grid-template-rows,opacity] duration-[var(--duration-emphasized)] ease-[var(--ease-emphasized)]",
          open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
      >
        <div className="overflow-hidden">
          <div
            className={cn(
              BODY,
              "bg-surface-container rounded-field text-on-surface-variant mt-2.5 flex flex-col gap-2.5 px-4 py-3.5 leading-normal",
            )}
          >
            <p>{t("login.recovery.intro")}</p>
            <p className="flex items-start gap-2">
              <MaterialSymbol
                name="terminal"
                size={18}
                className="mt-px flex-none"
              />
              {/* The one legal mono here: `qmanager_reset_password` is a string the reader
                  retypes into a shell (Machine-Voice Rule). It goes through
                  interpolation-slot, not markup in the translation, because locale
                  files render no markup. `surface-container-high` because the host is
                  `surface-container` (Field-Step Rule). */}
              <span>
                {withSlot(
                  t("login.recovery.option_reset_command", { command: SLOT }),
                  <code className="bg-surface-container-high rounded-inline px-1.5 py-0.5 font-mono text-[12px]">
                    qmanager_reset_password
                  </code>,
                )}
              </span>
            </p>
            <p className="flex items-start gap-2">
              <MaterialSymbol
                name="settings_backup_restore"
                size={18}
                className="mt-px flex-none"
              />
              <span>{t("login.recovery.option_backup")}</span>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * One cell of the submit button's label stack. All labels stay mounted in the
 * same cell, so the button's box never moves; only opacity changes.
 *
 * `visibility` rides along so hidden labels leave the accessibility tree; an
 * opacity-0 label is still announced.
 */
function SubmitLabel({
  visible,
  children,
}: {
  visible: boolean;
  children: React.ReactNode;
}) {
  return (
    <span
      aria-hidden={!visible}
      className={cn(
        "col-start-1 row-start-1 transition-opacity duration-[var(--duration-quick)] ease-out",
        visible ? "visible opacity-100" : "invisible opacity-0",
      )}
    >
      {children}
    </span>
  );
}
