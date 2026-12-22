"use client";

import { useSyncExternalStore } from "react";
import { todayUtc } from "./labels";

const noSubscription = () => () => {};

/**
 * Today's UTC day in the browser, or null while prerendering on the server,
 * so the date is read on each visit instead of being frozen into the HTML.
 */
export function useToday(): string | null {
  return useSyncExternalStore(noSubscription, todayUtc, () => null);
}
