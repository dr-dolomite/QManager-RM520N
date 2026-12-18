// The Christmas season window for QManager's seasonal touches: the snow-capped
// logo and the greeting shown once per season after login.

/** localStorage key holding the season (its December year) already greeted. */
export const CHRISTMAS_GREETED_KEY = "qm_christmas_greeted";

/**
 * The season `now` falls in, named by its December's year, or null outside it.
 * The season runs from December 15 to January 6, in the browser's local time.
 */
export function christmasSeason(now: Date = new Date()): number | null {
  const month = now.getMonth();
  const day = now.getDate();
  if (month === 11 && day >= 15) return now.getFullYear();
  if (month === 0 && day <= 6) return now.getFullYear() - 1;
  return null;
}

// The season greeted in this page load. Storage can be blocked (private mode,
// policy), and the layout that shows the greeting remounts on each section
// change, so this keeps it from reopening until the next full load.
let greetedThisLoad: number | null = null;

/** True once the greeting has been shown for this season in this browser. */
export function wasGreeted(season: number): boolean {
  if (greetedThisLoad === season) return true;
  try {
    return localStorage.getItem(CHRISTMAS_GREETED_KEY) === String(season);
  } catch {
    return false;
  }
}

export function markGreeted(season: number): void {
  greetedThisLoad = season;
  try {
    localStorage.setItem(CHRISTMAS_GREETED_KEY, String(season));
  } catch {
    // Blocked storage: greetedThisLoad still covers this page load.
  }
}
