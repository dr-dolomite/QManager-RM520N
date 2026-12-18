// The public overview's identity and status tiles: neutral bodies, with the verdict carried
// by a disc.

"use client";

import { EMPHASIS } from "@/components/pre-auth-type";
import {
  MaterialSymbol,
  type MaterialSymbolName,
} from "@/components/ui/material-symbol";
import { cn } from "@/lib/utils";

import {
  EYEBROW_CLASS,
  TILE_DISC,
  TILE_DISC_SHAPE,
  TILE_HEIGHT,
  TILE_SHAPE,
} from "./tone";

// Both tile bodies are neutral, and status tiles hand their colour to a 40px disc. There is
// no tone or body export, so a caller cannot tint a body back.

/** The shared body: neutral fill, one shape, one height. */
const TILE_BODY = cn(
  "bg-surface-container text-on-surface flex min-w-0 items-center",
  TILE_SHAPE,
  TILE_HEIGHT,
);

/**
 * The eyebrow. `min-w-0` and `truncate` are both required: without the pair, Italian's
 * "Larghezza di banda" pushes the identity trio wider than its column at the 288px cliff.
 */
const TILE_EYEBROW = cn(EYEBROW_CLASS, "text-on-surface-variant min-w-0 truncate");

/** Identity tile (Carrier, Network, Bandwidth): metadata, always neutral, no hue and no disc. */
export function TonalTile({
  eyebrow,
  value,
  title,
  mono = false,
  truncate = false,
}: {
  eyebrow: string;
  value: string;
  title?: string;
  /** Machine-Voice Rule: the bandwidth reading is a number, not a name. */
  mono?: boolean;
  truncate?: boolean;
}) {
  return (
    <div className={TILE_BODY}>
      <div className="flex min-w-0 flex-col gap-1">
        <span className={TILE_EYEBROW}>{eyebrow}</span>
        <span
          className={cn(
            "text-sm font-semibold tracking-[-0.005em] whitespace-nowrap",
            mono && "tabular-nums",
            truncate && "overflow-hidden text-ellipsis",
          )}
          title={title ?? value}
        >
          {value}
        </span>
      </div>
    </div>
  );
}

/**
 * Status tile (Internet, Temperature). The verdict lives in the disc and its glyph, so
 * health reads without colour. The disc animates `background-color` and `color` together:
 * fill alone leaves the glyph's ink snapping a frame ahead.
 */
export function StatusTile({
  eyebrow,
  value,
  tone,
  icon,
  mono = false,
}: {
  eyebrow: string;
  value: string;
  tone: keyof typeof TILE_DISC;
  icon: MaterialSymbolName;
  mono?: boolean;
}) {
  return (
    <div className={cn(TILE_BODY, "gap-3")}>
      <span
        className={cn(
          TILE_DISC_SHAPE,
          "transition-[background-color,color] duration-[var(--duration-standard)] ease-[var(--ease-standard)]",
          TILE_DISC[tone],
        )}
      >
        <MaterialSymbol name={icon} filled size={21} />
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        <span className={TILE_EYEBROW}>{eyebrow}</span>
        <span className={cn(EMPHASIS, "truncate", mono && "tabular-nums")}>
          {value}
        </span>
      </div>
    </div>
  );
}
