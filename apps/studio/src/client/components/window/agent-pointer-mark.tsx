import { onPageClock } from "@/client/lib/page-clock";
import { type ReactNode } from "react";

/**
 * A tab's icon with the agent's pointer over its corner, for a tab whose page
 * an agent is on out of view. It is the dart the page itself shows
 * (`agent-pointer.ts` in main), small, with an outline thick enough to stand
 * off any site's icon.
 */
export function AgentPointerMark({ children }: { children: ReactNode }) {
  return (
    <span className="relative flex shrink-0" data-agent-pointer="">
      {children}
      <span
        aria-hidden
        className="agent-pointer-float pointer-events-none absolute top-[5px] left-[6px] text-brand-500 dark:text-brand-400"
        {...onPageClock}
      >
        <svg className="block size-3.5 overflow-visible" viewBox="0 0 26 26">
          <path
            d="M2.08 5.88A2.97 2.97 0 0 1 5.88 2.08L21.25 7.53A2.86 2.86 0 0 1 21.01 13L15.08 14.52A0.77 0.77 0 0 0 14.52 15.08L13 21.01A2.86 2.86 0 0 1 7.53 21.25Z"
            fill="currentColor"
            stroke="white"
            strokeLinejoin="round"
            strokeWidth="2.4"
          />
        </svg>
      </span>
    </span>
  );
}
