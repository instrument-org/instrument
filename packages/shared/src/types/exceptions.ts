import type { Breadcrumb, EventContexts } from "../exceptions/schema";

/**
 * What the code capturing an exception knows about it, beyond the error
 * itself. Every key is optional: a bare capture is complete, since the event
 * built from it carries the stack, the error's own properties, its causes,
 * and where the app was.
 */
export type CaptureContext = {
  /** Which part of the app it was in, where that is not the binding's own. */
  area?: string;
  /**
   * What happened just before in the process the error was captured in,
   * where that is not the one building the event (the workspace's host
   * process): put beside the builder's own, by time.
   */
  breadcrumbs?: readonly Breadcrumb[];
  chatId?: string;
  /** The React component stack an error boundary saw. */
  componentStack?: string;
  /** Anything else worth having beside it: copied, three levels deep. */
  data?: Record<string, unknown>;
  /** False for what only a global handler caught. Defaults to true. */
  handled?: boolean;
  /**
   * How many more of it went unreported since the last one reported, held
   * back by a repeat limit (`createFaultGate`); the event counts them.
   */
  heldBack?: number;
  /** `fatal` for a process that ended. Defaults to `error`. */
  level?: "error" | "fatal";
  /** How it was caught: `rpc`, `error-boundary`, `uncaughtException`, ... */
  mechanism?: string;
  messageId?: string;
  modelId?: string;
  /**
   * The process the error was thrown in, where that is not the one building
   * the event (`processContext`).
   */
  process?: EventContexts["process"];
  providerId?: string;
  /** The RPC procedure that threw, dotted: `chats.send`. */
  rpcPath?: string;
  sessionId?: string;
  toolCallId?: string;
  toolName?: string;
};

export type CaptureExceptionFunction = (
  error: unknown,
  context?: CaptureContext,
) => void;
