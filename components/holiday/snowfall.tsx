// A short snowfall across the whole window, drawn on one canvas in the brand's
// blue ramp. Snow falls for SNOW_MS, then the flakes still in the air fade out
// over FADE_MS and the canvas clears itself. It stops early when the tab is
// hidden.
"use client";

import * as React from "react";
import { createPortal } from "react-dom";

import { DUR } from "@/lib/motion";

const SNOW_MS = 7000;
const FADE_MS = DUR.emphasized * 1000;

// Pale flakes on the dark canvas, deeper blues on the light one.
const DARK_FLAKES = ["oklch(0.97 0.01 262)", "oklch(0.85 0.08 262)", "oklch(0.68 0.17 262)"];
const LIGHT_FLAKES = ["oklch(0.6 0.2 262)", "oklch(0.74 0.12 262)", "oklch(0.86 0.06 262)"];

type Flake = {
  x: number;
  y: number;
  r: number;
  vy: number;
  sway: number;
  phase: number;
  color: string;
  alpha: number;
};

function makeFlake(w: number, h: number, palette: string[], fromTop: boolean): Flake {
  const depth = Math.random();
  return {
    x: Math.random() * w,
    y: fromTop ? -10 : Math.random() * -h * 0.7,
    r: 1.2 + depth * 2.8,
    vy: 20 + depth * 44,
    sway: 8 + Math.random() * 18,
    phase: Math.random() * Math.PI * 2,
    color: palette[Math.floor(Math.random() * palette.length)],
    alpha: 0.45 + depth * 0.5,
  };
}

export function Snowfall({ className }: { className?: string }) {
  const ref = React.useRef<HTMLCanvasElement>(null);
  React.useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const palette = document.documentElement.classList.contains("dark")
      ? DARK_FLAKES
      : LIGHT_FLAKES;
    let w = 0;
    let h = 0;
    const size = () => {
      const dpr = window.devicePixelRatio || 1;
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    size();
    window.addEventListener("resize", size);

    let flakes = Array.from({ length: Math.round(w / 8) }, () =>
      makeFlake(w, h, palette, false),
    );
    const start = performance.now();
    let last = start;
    let raf = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const elapsed = now - start;
      const spawning = elapsed < SNOW_MS;
      const fade = spawning ? 1 : Math.max(0, 1 - (elapsed - SNOW_MS) / FADE_MS);
      ctx.clearRect(0, 0, w, h);
      flakes = flakes.filter((f) => {
        f.y += f.vy * dt;
        f.phase += dt * 1.2;
        if (f.y > h + 10) {
          if (!spawning) return false;
          Object.assign(f, makeFlake(w, h, palette, true));
        }
        ctx.globalAlpha = f.alpha * fade;
        ctx.fillStyle = f.color;
        ctx.beginPath();
        ctx.arc(f.x + Math.sin(f.phase) * f.sway, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
        return true;
      });
      if (fade > 0 && flakes.length && !document.hidden) {
        raf = requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, w, h);
      }
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", size);
    };
  }, []);

  // Rendered only after the greeting opens, so this never runs in prerender.
  if (typeof document === "undefined") return null;
  return createPortal(
    <canvas
      ref={ref}
      aria-hidden="true"
      className={`pointer-events-none fixed inset-0 size-full ${className ?? ""}`}
    />,
    document.body,
  );
}
