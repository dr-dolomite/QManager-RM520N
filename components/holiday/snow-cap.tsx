// Snow settled on the top of the QManager mark, laid over the mark during the
// Christmas season. The parent must be `relative` and the size of the mark.
"use client";

import { useChristmasSeason } from "@/hooks/use-christmas-season";
import { cn } from "@/lib/utils";

import "./christmas.css";

// Drawn on the mark's own 48 x 48 grid: an arc just outside the ring's outer
// edge (r 23.2) from -145deg to -35deg, with a lumpy underside along the ring.
const CAP_PATH =
  "M5 10.7 A23.2 23.2 0 0 1 43 10.7 Q41 12.6 39.15 13.4 Q37 10.5 34.5 11.2 " +
  "Q31.5 8.6 28.5 9.6 Q25 7.4 21.5 9.6 Q18 8.2 15.5 10.8 Q12.5 9.8 8.85 13.4 " +
  "Q6.5 12.6 5 10.7Z";

export function SnowCap({
  settle = false,
  className,
}: {
  /** Let the snow drop into place, for a mark that has just appeared. */
  settle?: boolean;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 48 48"
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-0 size-full overflow-visible",
        className,
      )}
    >
      <path
        d={CAP_PATH}
        className={cn("snow-cap", settle && "snow-cap-settle")}
      />
    </svg>
  );
}

/** The snow cap during the Christmas season, and nothing the rest of the year. */
export function SeasonalSnowCap({ className }: { className?: string }) {
  const season = useChristmasSeason();
  return season === null ? null : <SnowCap className={className} />;
}
