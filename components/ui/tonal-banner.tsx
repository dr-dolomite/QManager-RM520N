// In-card notice (TonalBanner), the card-scoped sibling of the page-level Banner.

"use client";

import * as React from "react";

import { MaterialSymbol } from "@/components/ui/material-symbol";
import type { MaterialSymbolName } from "@/components/ui/material-symbol-names";
import { cn } from "@/lib/utils";

// The in-card notice (DESIGN.md > Banner System, card-scoped). It differs from
// `banner.tsx` by mount point: Banner is page-level (eight roles, a CTA slot, a dismiss
// slot, a 36px disc, lucide glyphs), TonalBanner sits inside one card on any Material-side
// route (three tones, no CTA, no dismiss, a 32px disc, Material Symbols). A page-level
// Banner inside a 404px login card is the wrong instrument: its lanes assume a full column.
//
// It keeps the rules, not the geometry:
//   Solid-Container Rule  bg-{role}-container + text-on-{role}-container, never a wash: a
//                         10% alpha over a tinted surface collapses in dark mode.
//   Glyph-Disc Rule       the icon sits in a filled circle on the role's strong fill, which
//                         survives when the container washes out in sunlight.
//   Info-Is-Brand         the informational tone uses primary-container.
//   Field radius          12px (`rounded-field`): a banner must not out-round its surface.
//                         The mock's 24px/22px is not a step on the shape scale (8/12/12/16/20).
//
// Motion: `.animate-banner-in` (enter only, a banner leaving means the condition cleared).

export type TonalBannerTone = "warning" | "destructive" | "info";

type ToneMeta = {
  /** Solid tonal container plus its measured ink. */
  container: string;
  /** Filled glyph disc, on the role's strong fill. */
  disc: string;
  /** Default landmark role. Overridable via the `role` prop. */
  ariaRole: "alert" | "status";
};

const TONE_META: Record<TonalBannerTone, ToneMeta> = {
  warning: {
    container: "bg-warning-container text-on-warning-container",
    disc: "bg-warning text-warning-foreground",
    ariaRole: "alert",
  },
  destructive: {
    container: "bg-destructive-container text-on-destructive-container",
    disc: "bg-destructive text-destructive-foreground",
    ariaRole: "alert",
  },
  info: {
    container: "bg-primary-container text-on-primary-container",
    disc: "bg-primary text-primary-foreground",
    ariaRole: "status",
  },
};

export interface TonalBannerProps {
  tone: TonalBannerTone;
  /** Material Symbol ligature name for the icon disc. */
  icon: MaterialSymbolName;
  /** Bold first line. Omit for the compact single-line form. */
  title?: React.ReactNode;
  /** Body line, or the sole line when `title` is absent. */
  children: React.ReactNode;
  /**
   * "default" — 12px radius / 16px padding / 32px disc / items-start.
   * "compact" — 12px radius / 8px-12px padding / 32px disc / items-center.
   *
   * Both land on `rounded-field`. The mock's 24px and 22px are a two-step
   * distinction the repo's shape scale does not carry, and inventing an
   * arbitrary radius for a 2px difference costs more than it buys: the two
   * sizes are already told apart by padding and alignment.
   */
  size?: "default" | "compact";
  /** Defaults to "alert" for warning/destructive, "status" for info. */
  role?: "alert" | "status";
  className?: string;
}

export function TonalBanner({
  tone,
  icon,
  title,
  children,
  size = "default",
  role,
  className,
}: TonalBannerProps) {
  const meta = TONE_META[tone];
  const compact = size === "compact";

  return (
    <div
      data-slot="tonal-banner"
      data-tone={tone}
      data-size={size}
      role={role ?? meta.ariaRole}
      className={cn(
        "animate-banner-in rounded-field flex w-full",
        // items-start on the default form because a wrapped two-line body would
        // otherwise drag the disc to the optical centre of a paragraph rather
        // than to the title it belongs to. The compact form is a single line,
        // where centred is correct. Both forms share the 32px disc and the 12px gap;
        // compact is a 48px single line on a 12px side pad, default a 16px pad all round.
        compact
          ? "items-center gap-3 px-3 py-2"
          : "items-start gap-3 p-4",
        meta.container,
        className,
      )}
    >
      {/* Glyph-Disc Rule — always a filled circle, never a bare icon. */}
      <span
        aria-hidden="true"
        className={cn(
          "grid size-8 flex-none place-items-center rounded-full",
          meta.disc,
        )}
      >
        {/* `filled` is not decoration: at 17-18px inside a 32px disc the
            outlined axis leaves too little ink to read the glyph apart from its
            neighbours, and the glyph is the ONLY non-chromatic difference
            between two tonal containers that measure ~1:1 apart in luminance. */}
        <MaterialSymbol name={icon} filled size={compact ? 17 : 18} />
      </span>

      <div className="flex min-w-0 flex-col gap-0.5">
        {title ? (
          <span className="text-sm leading-[1.35] font-semibold">{title}</span>
        ) : null}
        <span
          className={cn(
            // `break-words` is load-bearing, not tidiness. Banners carry raw
            // device strings — `+CME ERROR: 4`, a negotiated APN, an apply
            // failure detail — which have no break opportunities. `min-w-0`
            // stops such a string widening the banner's PARENT, but it does
            // not stop the string itself painting past the banner's own box,
            // where an ancestor `overflow-hidden` (every dialog on this
            // surface sets one) then clips it mid-word. Only an explicit
            // break opportunity keeps it inside. Text that already fits is
            // unaffected — this rule only engages on an overlong single word.
            "min-w-0 break-words text-[13px]",
            // The body is a supporting line under a title, and the sole line
            // without one — so it carries a touch more weight when it is
            // standing alone, matching the compact banner in the mock.
            title
              ? "leading-[1.45] opacity-90"
              : "leading-[1.4] font-medium",
          )}
        >
          {children}
        </span>
      </div>
    </div>
  );
}

export default TonalBanner;
