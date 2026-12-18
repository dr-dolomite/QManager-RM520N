// Which Christmas season it is in the browser, for seasonal touches in the UI.
import * as React from "react";

import { christmasSeason } from "@/lib/christmas-season";

const subscribe = () => () => {};
const serverSnapshot = () => null;

/**
 * The current season's December year, or null outside the season. The static
 * export prerenders with null, so the seasonal look appears once hydrated and
 * never causes a hydration mismatch.
 */
export function useChristmasSeason(): number | null {
  return React.useSyncExternalStore(
    subscribe,
    () => christmasSeason(),
    serverSnapshot,
  );
}
