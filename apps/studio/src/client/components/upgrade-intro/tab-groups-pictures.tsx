import { motion, useReducedMotion } from "motion/react";

/** A line of text in a picture, as a rounded bar of ink. */
function Ink({ height = 5, width }: { height?: number; width: number }) {
  return (
    <span
      className="block shrink-0 rounded-full bg-vignette-ink"
      style={{ height, width }}
    />
  );
}

/** A chat's speech bubble in a picture's row. */
function ChatGlyph() {
  return (
    <svg
      aria-hidden
      className="size-3.5 shrink-0 text-vignette-ink"
      viewBox="0 0 256 256"
    >
      <path
        d="M128 32a96 96 0 0 0-84.4 141.8l-11.3 34A12 12 0 0 0 47.5 223l34-11.3A96 96 0 1 0 128 32Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="20"
      />
    </svg>
  );
}

/** Browser use's pointer, as the agent draws it on a page. */
function Pointer({ left, top }: { left: number; top: number }) {
  return (
    <svg
      aria-hidden
      className="absolute overflow-visible drop-shadow-[0_1px_2px_rgb(0_0_0/0.3)]"
      height="20"
      style={{ left, top }}
      viewBox="0 0 26 26"
      width="20"
    >
      <path
        className="fill-brand-600"
        d="M2.08 5.88A2.97 2.97 0 0 1 5.88 2.08L21.25 7.53A2.86 2.86 0 0 1 21.01 13L15.08 14.52A0.77 0.77 0 0 0 14.52 15.08L13 21.01A2.86 2.86 0 0 1 7.53 21.25Z"
        stroke="white"
        strokeLinejoin="round"
        strokeWidth="1.5"
      />
    </svg>
  );
}

/** The website opening beside the chat, once, a moment after the dialog lands. */
const SLIDE = {
  delay: 0.7,
  duration: 0.7,
  ease: [0.2, 0.8, 0.2, 1],
} as const;

const FRAME =
  "rounded-[12px] bg-vignette-band p-1.5 shadow-[0_18px_40px_-18px_rgba(0,0,0,0.28)] ring-1 ring-vignette-edge";

/**
 * The upgrade dialog's picture: a window whose one tab group shows a chat,
 * and a website sliding open beside it, once.
 */
export function TabGroupWindowPicture() {
  const isReduced = useReducedMotion() === true;
  return (
    <div className={`flex h-58 w-116 gap-1.5 rounded-[14px] ${FRAME}`}>
      <div className="flex w-22.5 shrink-0 flex-col px-1.5 pt-2.5">
        <span className="block h-4 rounded-md bg-vignette-ink-faint" />
        <div className="mt-3 flex flex-col gap-2 px-1">
          <Ink width={52} />
          <Ink width={40} />
        </div>
        <div className="mt-3.5 flex flex-col gap-1">
          <div className="flex h-6 items-center rounded-md bg-vignette-paper px-2 shadow-xs">
            <Ink width={46} />
          </div>
          <div className="flex h-6 items-center px-2">
            <Ink width={54} />
          </div>
          <div className="flex h-6 items-center px-2">
            <Ink width={38} />
          </div>
        </div>
      </div>
      {/* The chat fills the group until the website takes the room past
          its own 118px. */}
      <div className="flex min-w-0 flex-1">
        <motion.div
          animate={{ flexGrow: 0 }}
          className="flex shrink-0 basis-29.5 flex-col overflow-hidden rounded-[9px] bg-vignette-paper p-2.5 shadow-xs"
          initial={isReduced ? false : { flexGrow: 1 }}
          transition={SLIDE}
        >
          <span className="block h-3.5 w-14 self-end rounded-full bg-vignette-head" />
          <div className="mt-3 flex flex-col gap-2">
            <Ink width={88} />
            <Ink width={72} />
            <Ink width={80} />
          </div>
          <span className="mt-auto flex h-6 items-center justify-end rounded-md border-[1.5px] border-vignette-ink pr-0.75">
            <span className="block size-3.5 rounded-full bg-vignette-accent" />
          </span>
        </motion.div>
        <motion.div
          animate={{ flexGrow: 1, opacity: 1 }}
          className="flex min-w-0 basis-0 overflow-hidden"
          initial={isReduced ? false : { flexGrow: 0, opacity: 0 }}
          transition={SLIDE}
        >
          <div className="ml-1.5 flex min-w-0 flex-1 flex-col rounded-[9px] bg-vignette-paper p-2.5 shadow-xs">
            <span className="block h-3.5 rounded-full bg-vignette-ink-faint" />
            <span className="mt-2.5 block h-19 rounded-md bg-vignette-head" />
            <div className="mt-3 flex flex-col gap-2">
              <Ink width={108} />
              <Ink width={84} />
            </div>
          </div>
        </motion.div>
      </div>
      <div className="flex w-16.5 shrink-0 flex-col pt-2.5 pr-1.5">
        <div className="px-0.5">
          <Ink width={24} />
        </div>
        <div className="mt-3 flex flex-col gap-2 px-0.5">
          <Ink width={50} />
          <Ink width={38} />
          <Ink width={54} />
          <Ink width={30} />
          <Ink width={44} />
        </div>
      </div>
    </div>
  );
}

/** The first coach mark's picture: two tab groups in the sidebar, the pointer on the first one's close. */
export function SidebarGroupsPicture() {
  return (
    <div className={`relative w-52 ${FRAME}`}>
      <div className="flex flex-col gap-0.5">
        <div className="flex flex-col gap-1 rounded-lg bg-vignette-paper px-2.5 py-2 shadow-xs">
          <div className="flex h-3.5 items-center gap-2">
            <ChatGlyph />
            <Ink width={96} />
            <span className="flex-1" />
            <span className="grid size-4.5 shrink-0 place-items-center rounded-[5px] bg-vignette-ink">
              <svg aria-hidden height="8" viewBox="0 0 8 8" width="8">
                <path
                  d="M1 1L7 7M7 1L1 7"
                  stroke="white"
                  strokeLinecap="round"
                  strokeWidth="1.6"
                />
              </svg>
            </span>
          </div>
          <div className="flex h-1 items-center pl-5.5">
            <Ink height={4} width={112} />
          </div>
        </div>
        <div className="flex flex-col gap-1 rounded-lg px-2.5 py-2">
          <div className="flex h-3.5 items-center gap-2">
            <ChatGlyph />
            <Ink width={112} />
          </div>
          <div className="flex h-1 items-center pl-5.5">
            <Ink height={4} width={124} />
          </div>
        </div>
      </div>
      <Pointer left={182} top={21} />
    </div>
  );
}

/** The second coach mark's picture: the side panel's Chats heading over a few chats. */
export function SidePanelChatsPicture() {
  return (
    <div className={`w-52 px-1.5 pt-2 pb-2 ${FRAME}`}>
      <div className="flex h-5 items-center gap-1 px-2.5">
        <Ink width={32} />
        <svg
          aria-hidden
          className="shrink-0 text-vignette-ink"
          height="8"
          viewBox="0 0 8 8"
          width="8"
        >
          <path
            d="M3 1.5L5.5 4L3 6.5"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.5"
          />
        </svg>
      </div>
      <div className="flex flex-col">
        {[124, 96, 110].map((width) => (
          <div className="flex h-5.5 items-center gap-2 px-2.5" key={width}>
            <ChatGlyph />
            <Ink width={width} />
          </div>
        ))}
      </div>
    </div>
  );
}
