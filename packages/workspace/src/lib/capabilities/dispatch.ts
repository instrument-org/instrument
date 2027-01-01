import { isPlainObject } from "radashi";
import { z } from "zod";

import { recordAppGuideHandOff } from "../apps/guide-hand-off";
import { recordRaisedAsk } from "../shell-commands/raised-asks";
import {
  appCallOf,
  appChangesMade,
  imagesMadeOf,
  recordAppCall,
  recordImagesMade,
} from "../transcript/step-facts";
import { refusedForRole, unavailableReason } from "./admit";
import { noteRoleRefusal } from "./role-refusals";
import {
  type AppReading,
  type Capability,
  type CapabilityContext,
  type CapabilityErrorReply,
  CapabilityFailure,
  CommandFailure,
  type Gate,
  HintedFailure,
  partsText,
  ServiceFailure,
} from "./define";
import { CAPABILITIES } from "./registry";

/** A call's answer: the parsed input and the output, or the error a surface reports. */
export type Dispatched =
  | { capability: Capability; input: Record<string, unknown>; output: unknown }
  | { error: CapabilityErrorReply };

/** One capability as a script's describe handshake reads it. */
export interface DescribedCapability {
  /** The input's JSON Schema, which Python builds a signature from. */
  input: unknown;
  name: string;
  /** Fields a script passes in order, before the rest. */
  positional: string[];
  summary: string;
}

function onSurface(capability: Capability, ctx: CapabilityContext): boolean {
  return ctx.surface === "cli"
    ? capability.surfaces.cli !== undefined
    : capability.surfaces.script !== undefined;
}

function snakeCase(key: string): string {
  return key.replaceAll(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

function camelCase(key: string): string {
  return key.replaceAll(/_([a-z])/g, (_, letter: string) =>
    letter.toUpperCase(),
  );
}

/**
 * The arguments with each top-level key the capability does not declare
 * spelled as one it does: a Node script's `startTime` for `start_time`, a
 * Python script's `max_characters` for a model tool's `maxCharacters`. Keys
 * inside a value are the caller's and stay as they are.
 */
function declaredKeys(capability: Capability, args: unknown): unknown {
  if (!isPlainObject(args)) {
    return args;
  }
  const { shape } = capability.input;
  return Object.fromEntries(
    Object.entries(args).map(([key, value]) => {
      if (Object.hasOwn(shape, key)) {
        return [key, value];
      }
      const declared = [snakeCase(key), camelCase(key)].find((spelling) =>
        Object.hasOwn(shape, spelling),
      );
      return [declared ?? key, value];
    }),
  );
}

/**
 * One problem with the input, in the words the schema gave it, or Zod's
 * own with the field it is about.
 */
function issueText(issue: z.core.$ZodIssue): string {
  return issue.path.length > 0 &&
    /^(?:Invalid|Too|Expected|Unrecognized)/.test(issue.message)
    ? `${issue.path.join(".")}: ${issue.message}`
    : issue.message;
}

/**
 * What a call that sent nothing says: the guides to read before it is made
 * again, what the script had already done through its apps by then, and that
 * a guide counts only where its output is shown. `lead` is that much of it,
 * ahead of the guides.
 */
function guidesMessage(
  guides: readonly AppReading[],
  { asker, surface }: Pick<CapabilityContext, "asker" | "surface">,
): { lead: string; message: string } {
  const next =
    surface === "cli"
      ? "Not sent (exit 3): before the first request to"
      : "Not sent: before the first request to";
  const made =
    surface === "script" && asker.partId !== undefined
      ? appChangesMade(asker.partId)
      : [];
  const then =
    surface === "cli"
      ? "repeat the request"
      : made.length === 0
        ? "run the script again"
        : `run only the rest of the script: what it did before this went through (${made
            .map(({ app, calls, tool }) => `${app} ${tool} ×${calls}`)
            .join(", ")}), and running it whole does that again`;
  const shown =
    "A guide counts as read only where its output is shown: this one, or `instrument app guide <slug>` printed whole. One sent to /dev/null or cut with head does not count, and the next request stops here again.";
  const [only] = guides;
  if (guides.length === 1 && only) {
    const lead = `${next} "${only.app}", its guide. Read it, then ${then}. ${shown}`;
    return {
      lead,
      message: `${lead}\n\n${partsText(only.parts)}\n${only.beside ?? ""}`,
    };
  }
  const names = new Intl.ListFormat("en", { type: "conjunction" }).format(
    guides.map(({ app }) => `"${app}"`),
  );
  const lead = `${next} ${names}, the connected API apps whose guides are not read yet. Read them, then ${then}. ${shown}`;
  return {
    lead,
    message: `${lead}\n\n${guides
      .map(
        ({ app, beside = "", parts }) =>
          `--- the guide to "${app}" ---\n\n${partsText(parts)}\n${beside}`,
      )
      .join("\n")}`,
  };
}

/** A gate's answer as the error the surface reports, with what it leaves behind. */
function gateError(
  gate: Exclude<Gate, { kind: "allowed" }>,
  ctx: CapabilityContext,
): CapabilityErrorReply {
  switch (gate.kind) {
    case "ask":
      return { ask: gate.ask, kind: "ask", message: gate.message };
    case "card":
      // The card is up already; the bash call's result says so, and the
      // turn ends on it, whatever the script does after catching this.
      recordRaisedAsk(gate.askId);
      return { kind: "card", message: gate.message };
    case "read-first": {
      const { lead, message } = guidesMessage(gate.guides, ctx);
      // A hand-off counts once the model is shown it whole in the bash
      // call's output, which is where an uncaught exception prints it.
      for (const { app, guide } of gate.guides.flatMap(({ parts }) => parts)) {
        recordAppGuideHandOff({ app, guide, printed: message });
      }
      return { kind: "read-first", message, problem: lead };
    }
    case "refused":
      return { kind: "refused", message: gate.message };
  }
}

/** What a call made after its command was stopped gets, with nothing run. */
export const STOPPED: CapabilityErrorReply = {
  kind: "refused",
  message:
    "The command was stopped, so instrument takes no more calls from it.",
};

/**
 * Runs one call on any surface: finds the capability, checks it exists for
 * this shell and surface, parses the input, runs its gate, then the work.
 * The one place every call passes, so a later check (a review of a send, a
 * rate limit, an audit line) attaches here.
 */
export async function dispatch(
  name: string,
  rawArgs: unknown,
  ctx: CapabilityContext,
  registry: readonly Capability[] = CAPABILITIES,
): Promise<Dispatched> {
  if (ctx.signal?.aborted) {
    return { error: STOPPED };
  }
  const capability = registry.find((candidate) => candidate.name === name);
  if (!capability || !onSurface(capability, ctx)) {
    return {
      error: { kind: "failed", message: `there is no capability "${name}".` },
    };
  }
  const unavailable = unavailableReason(capability, ctx.role, ctx.services);
  if (unavailable !== undefined) {
    if (refusedForRole(capability, ctx.role)) {
      const words = capability.surfaces.cli?.words;
      noteRoleRefusal(
        ctx.sessionId,
        words ? `instrument ${words.join(" ")}` : capability.name,
      );
    }
    return { error: { kind: "refused", message: unavailable } };
  }
  const parsed = capability.input.safeParse(declaredKeys(capability, rawArgs));
  if (!parsed.success) {
    return {
      error: {
        kind: "failed",
        message: parsed.error.issues.map(issueText).join("; "),
      },
    };
  }
  const input = parsed.data;
  try {
    const gate = (await capability.gate?.(input, ctx)) ?? { kind: "allowed" };
    if (gate.kind !== "allowed") {
      return { error: gateError(gate, ctx) };
    }
    // The gate can wait (a lookup, a connection), and the command may have
    // been stopped meanwhile.
    if (ctx.signal?.aborted) {
      return { error: STOPPED };
    }
    const { partId } = ctx.asker;
    const appCall = partId === undefined ? undefined : appCallOf(name, input);
    if (partId === undefined || appCall === undefined) {
      const output = await capability.run(input, ctx);
      const made = imagesMadeOf(name, output);
      if (partId !== undefined && made !== undefined) {
        recordImagesMade(partId, made);
      }
      return { capability, input, output };
    }
    const startedAt = performance.now();
    const settled = (failed: boolean) => {
      recordAppCall(partId, {
        ...appCall,
        failed,
        ms: Math.round(performance.now() - startedAt),
      });
    };
    try {
      const output = await capability.run(input, ctx);
      settled(false);
      return { capability, input, output };
    } catch (error) {
      settled(true);
      throw error;
    }
  } catch (error) {
    // A card the work itself met is up as a gate's is, and ends the turn
    // the same way.
    if (error instanceof CapabilityFailure && error.askId !== undefined) {
      recordRaisedAsk(error.askId);
    }
    return {
      error: {
        ...(error instanceof CommandFailure ? { command: error.command } : {}),
        kind: error instanceof CapabilityFailure ? error.kind : "failed",
        message: error instanceof Error ? error.message : String(error),
        ...(error instanceof HintedFailure ? { problem: error.problem } : {}),
        ...(error instanceof ServiceFailure
          ? { response: error.response }
          : {}),
      },
    };
  }
}

const inputSchemas = new WeakMap<Capability, unknown>();

/** The capabilities a script in this shell may call, with their input schemas. */
export function describeCapabilities(
  ctx: CapabilityContext,
  registry: readonly Capability[] = CAPABILITIES,
): DescribedCapability[] {
  return registry
    .filter(
      (capability) =>
        capability.surfaces.script !== undefined &&
        unavailableReason(capability, ctx.role, ctx.services) === undefined,
    )
    .map((capability) => {
      let input = inputSchemas.get(capability);
      if (input === undefined) {
        input = z.toJSONSchema(capability.input, {
          io: "input",
          unrepresentable: "any",
        });
        inputSchemas.set(capability, input);
      }
      return {
        input,
        name: capability.name,
        positional: [...(capability.surfaces.script?.positional ?? [])],
        summary: capability.summary,
      };
    });
}
