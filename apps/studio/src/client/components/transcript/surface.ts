import { type StoreId } from "@instrument-org/workspace/client";
import { type ComponentType, createContext } from "react";

/** What a task's card says of it, wherever that comes from. */
export interface TaskCardFacts {
  /** The apps its card's stretch of the task reached. */
  apps?: string[];
  /** The other computer it ran on, by name; absent for one of this computer's. */
  computer?: string;
  /** The line it finished on. */
  ended?: string;
  failed: boolean;
  /** The names of the person's files that stretch read or changed. */
  files?: string[];
  /**
   * The chat has no such task: a branch's copy of a card whose task stayed
   * with the chat it came from. Its card is at rest, wears no mark, and opens
   * nothing.
   */
  gone?: boolean;
  /** How long its card's stretch of the task took, once that has ended. */
  ranMs?: number;
  /** The projects other than the chat's own that stretch reached, by folder name. */
  projects?: string[];
  /** That stretch read what an iPhone saves from Apple Health. */
  readsHealth?: true;
  /** The sites that stretch reached. */
  sites?: string[];
  /** When its card's stretch of the task began, once the task's log says. */
  startedAt?: Date;
  /** What it is doing now. */
  step?: string;
  stoppable: boolean;
  /** A stop ended it, before it started or while it worked, rather than its finishing. */
  stopped?: boolean;
  /** Its title; absent for one the chat has no such task of, which its call names. */
  title?: string;
  /** It was asked of another computer and has no log here, so nothing of it opens. */
  unstarted?: boolean;
  /** It stopped on something the person has to answer, which its line names. */
  waiting?: boolean;
  working: boolean;
}

/** A command the agent left going, or that has since ended. */
export interface CommandFacts {
  command: string;
  /** What the agent called it. */
  explanation?: string;
  id: string;
  /** How long it ran, once it has ended. */
  ranMs?: number;
  /** The session that started it, whose own its id is. */
  sessionId: StoreId.Session;
  startedAt: Date;
}

/**
 * What the transcript does outside itself, and the picture of a page, so it
 * draws the same in the app and on the debug page, which does nothing outside
 * and draws a stand-in picture. What it reads comes from `transcript-data.ts`.
 */
export interface TranscriptSurface {
  /** Draws `picture`, of `page`, and has pictures taken of the page a session drives. */
  PagePicture: ComponentType<{
    page?: string;
    picture?: string;
    sessionId: StoreId.Session;
  }>;
  onOpenFile: (path: string) => void;
  onOpenTask: (id: StoreId.Session) => void;
  onOpenUrl: (url: string) => void;
  /** Brings a chat's page tab up in its pane; absent where the transcript opens nothing. */
  onShowPage?: (tabId: string) => void;
  onStopCommand: (command: Pick<CommandFacts, "id" | "sessionId">) => void;
  onStopTask: (id: StoreId.Session) => void;
}

export const TranscriptSurfaceContext = createContext<
  TranscriptSurface | undefined
>(undefined);
