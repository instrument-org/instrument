import { clockSubscriber } from "@/client/lib/relative-time";
import { useEffect, useState } from "react";

/**
 * The current time, re-read every `intervalMs`, for text that moves once a
 * minute or slower, on the app's shared clock, so every place on one interval
 * moves on together. A duration counting seconds uses `useTicking`.
 */
export function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(
    () =>
      clockSubscriber(intervalMs)(() => {
        setNow(Date.now());
      }),
    [intervalMs],
  );
  return now;
}
