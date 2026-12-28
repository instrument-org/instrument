import { useEffect, useState } from "react";

/**
 * The current time, re-read every `intervalMs`, for text that moves once a
 * minute or slower. A duration counting seconds uses `useTicking`, which every
 * such count on screen shares.
 */
export function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, intervalMs);
    return () => {
      clearInterval(timer);
    };
  }, [intervalMs]);
  return now;
}
