// The Christmas greeting: a centred card with a string of lights and a short
// snowfall, shown once per season in each browser, on the first signed-in page
// after the season starts.
"use client";

import * as React from "react";
import Image from "next/image";
import { useTranslation } from "react-i18next";

import QManagerMark from "@/public/qmanager-mark.svg";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { useMotionReduced } from "@/components/motion-preference";
import { useChristmasSeason } from "@/hooks/use-christmas-season";
import { markGreeted, wasGreeted } from "@/lib/christmas-season";
import { DUR } from "@/lib/motion";

import {
  BULB_COUNT,
  ChristmasLights,
  chaseDuration,
} from "./christmas-lights";
import { SnowCap } from "./snow-cap";
import { Snowfall } from "./snowfall";

// The page settles first, then the card arrives; the bulbs start once the card
// has mostly landed, and twinkle once the last one is on.
const OPEN_DELAY_MS = DUR.emphasized * 1000;
const CHASE_START_MS = DUR.standard * 1000;
const TWINKLE_AFTER_MS =
  CHASE_START_MS + chaseDuration(BULB_COUNT) + DUR.quick * 1000;

export function ChristmasGreeting() {
  const { t } = useTranslation("common");
  const season = useChristmasSeason();
  const reduced = useMotionReduced();
  const [open, setOpen] = React.useState(false);
  const [lit, setLit] = React.useState(false);
  const [twinkle, setTwinkle] = React.useState(false);

  React.useEffect(() => {
    if (season === null || wasGreeted(season)) return;
    const id = window.setTimeout(() => {
      // Marked when shown, not when closed, so a reload mid-greeting does not
      // show it a second time.
      markGreeted(season);
      setOpen(true);
    }, OPEN_DELAY_MS);
    return () => window.clearTimeout(id);
  }, [season]);

  React.useEffect(() => {
    if (!open) return;
    // One frame after mount, so the bulbs' switch-on transitions run.
    const raf = requestAnimationFrame(() => setLit(true));
    const id = reduced
      ? undefined
      : window.setTimeout(() => setTwinkle(true), TWINKLE_AFTER_MS);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(id);
    };
  }, [open, reduced]);

  if (season === null) return null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {open && !reduced && <Snowfall className="z-[51]" />}
      <DialogContent
        showCloseButton={false}
        data-lit={lit}
        data-twinkle={twinkle}
        data-still={reduced}
        className="christmas-card isolate z-[52] max-w-[min(24rem,calc(100%-2rem))] gap-0 overflow-visible rounded-[var(--radius-hero)] px-7 pt-13 pb-6 text-center sm:max-w-[24rem] [@media(max-height:30rem)]:pt-10 [@media(max-height:30rem)]:pb-4"
      >
        <ChristmasLights startDelayMs={CHASE_START_MS} still={reduced} />
        <span className="relative mx-auto mb-5 block size-18 [@media(max-height:30rem)]:mb-3 [@media(max-height:30rem)]:size-14">
          <Image
            src={QManagerMark}
            alt=""
            aria-hidden="true"
            className="size-full"
          />
          <SnowCap settle={!reduced} />
        </span>
        <DialogTitle className="text-[1.625rem] leading-tight font-semibold tracking-tight text-balance">
          <span className="block">{t("christmas.title")}</span>
          <span className="block">{t("christmas.title_second_line")}</span>
        </DialogTitle>
        <DialogDescription className="mx-auto mt-4 max-w-[19rem] text-[0.9375rem] leading-relaxed text-pretty">
          {t("christmas.message")}
        </DialogDescription>
        <DialogClose asChild>
          <Button className="mx-auto mt-6 [@media(max-height:30rem)]:mt-4">{t("christmas.dismiss")}</Button>
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}
