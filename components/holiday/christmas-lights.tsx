// A string of Christmas lights draped over the top edge of a card and round
// both upper corners. It is built to the card's measured width, so the swags
// always land on the corners. Lit and twinkle state come from `data-lit` and
// `data-twinkle` on an ancestor, and `data-still` drops the switch-on
// transition (see christmas.css).
"use client";

import * as React from "react";

import { STAGGER_STEP_ROWS } from "@/lib/motion";

import "./christmas.css";

const BULB_COLORS = [
  "oklch(0.62 0.22 27)", // red
  "oklch(0.83 0.15 85)", // gold
  "oklch(0.66 0.17 150)", // green
  "oklch(0.65 0.18 262)", // the brand blue
];

// The string overhangs the card by OVERHANG on each side and starts TOP above it.
const OVERHANG = 12;
const TOP = 14;
const HEIGHT = 104;
const HOOK_Y = 10;
const SAG = 22;
const SIDE_DROP = 92;
const SWAGS = 4;

type Point = [number, number];
type Segment = { p0: Point; c: Point; p1: Point };

function pointOn(s: Segment, t: number): Point {
  const a = (1 - t) ** 2;
  const b = 2 * (1 - t) * t;
  const c = t * t;
  return [
    a * s.p0[0] + b * s.c[0] + c * s.p1[0],
    a * s.p0[1] + b * s.c[1] + c * s.p1[1],
  ];
}

function layout(cardWidth: number) {
  const width = cardWidth + OVERHANG * 2;
  const left = 6;
  const right = width - 6;
  const hooks = Array.from(
    { length: SWAGS + 1 },
    (_, i) => left + 8 + ((right - left - 16) * i) / SWAGS,
  );
  // Down the left corner, the swags between hooks, then down the right corner.
  const segments: Segment[] = [
    { p0: [left, SIDE_DROP], c: [left, HOOK_Y + 2], p1: [hooks[0], HOOK_Y] },
  ];
  for (let i = 0; i < SWAGS; i++) {
    segments.push({
      p0: [hooks[i], HOOK_Y],
      c: [(hooks[i] + hooks[i + 1]) / 2, HOOK_Y + SAG * 2],
      p1: [hooks[i + 1], HOOK_Y],
    });
  }
  segments.push({
    p0: [hooks[SWAGS], HOOK_Y],
    c: [right, HOOK_Y + 2],
    p1: [right, SIDE_DROP],
  });

  const wire =
    `M${segments[0].p0.join(" ")}` +
    segments.map((s) => ` Q${s.c.join(" ")} ${s.p1.join(" ")}`).join("");

  const spots: [number, number][] = [
    [0, 0.78],
    [0, 0.4],
  ];
  for (let i = 1; i <= SWAGS; i++) spots.push([i, 0.2], [i, 0.5], [i, 0.8]);
  spots.push([SWAGS + 1, 0.6], [SWAGS + 1, 0.22]);

  const bulbs = spots.map(([segment, t], n) => {
    const [x, y] = pointOn(segments[segment], t);
    // Alternate the hang a little so the string looks strung by hand.
    const tilt = (n % 2 ? 1 : -1) * (6 + ((n * 7) % 9));
    return { x, y, tilt, color: BULB_COLORS[n % BULB_COLORS.length] };
  });

  return { width, wire, bulbs };
}

/** How long the switch-on chase takes for a string of `count` bulbs, in ms. */
export function chaseDuration(count: number): number {
  return count * STAGGER_STEP_ROWS * 1000;
}

export const BULB_COUNT = 2 + SWAGS * 3 + 2;

export function ChristmasLights({
  startDelayMs,
  still,
}: {
  /** When the first bulb switches on, after the string is lit. */
  startDelayMs: number;
  /** Reduced motion: every bulb on at once (the card also sets data-still). */
  still: boolean;
}) {
  const ref = React.useRef<SVGSVGElement>(null);
  const [cardWidth, setCardWidth] = React.useState(0);

  React.useLayoutEffect(() => {
    const card = ref.current?.parentElement;
    if (!card) return;
    const measure = () => setCardWidth(card.offsetWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(card);
    return () => observer.disconnect();
  }, []);

  const { width, wire, bulbs } = React.useMemo(
    () => layout(cardWidth),
    [cardWidth],
  );

  return (
    <svg
      ref={ref}
      aria-hidden="true"
      width={width}
      height={HEIGHT}
      viewBox={`0 0 ${width} ${HEIGHT}`}
      className="pointer-events-none absolute overflow-visible"
      style={{
        left: -OVERHANG,
        top: -TOP,
        visibility: cardWidth ? "visible" : "hidden",
      }}
    >
      <path d={wire} className="christmas-lights-wire" />
      {bulbs.map((bulb, n) => (
        <g
          key={n}
          className="christmas-bulb"
          transform={`translate(${bulb.x.toFixed(1)} ${bulb.y.toFixed(1)}) rotate(${bulb.tilt}) scale(1.2)`}
          style={
            {
              "--bulb-delay": still
                ? "0ms"
                : `${startDelayMs + n * STAGGER_STEP_ROWS * 1000}ms`,
              // Each bulb starts its breath at its own point in the ambient
              // cycle, so the string never pulses in unison.
              "--bulb-phase": `calc(var(--duration-ambient) * ${((n * 0.53) % 1).toFixed(2)})`,
            } as React.CSSProperties
          }
        >
          <circle className="bulb-glow" cx={0} cy={10} r={8.5} fill={bulb.color} />
          <rect
            x={-2.4}
            y={-0.5}
            width={4.8}
            height={4.6}
            rx={1.1}
            fill="oklch(0.3 0.04 150)"
          />
          <path
            className="bulb-glass"
            d="M0 3.6 C4 5 4.6 9.6 2.8 13 Q0 16.2 -2.8 13 C-4.6 9.6 -4 5 0 3.6Z"
            fill={bulb.color}
          />
          <ellipse className="bulb-shine" cx={-1.3} cy={7.6} rx={0.9} ry={1.9} />
        </g>
      ))}
    </svg>
  );
}
