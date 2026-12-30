import { SYNTHETIC_MODEL_ID } from "@instrument-org/shared";
import {
  type AgentName,
  type SessionMessage,
  type SessionMessagePart,
  StoreId,
  type WrittenOn,
} from "@instrument-org/workspace/client";

import {
  type Act,
  type DataPart,
  type StepFacts,
  type ToolCall,
  type TurnError,
} from "./script";

/** One moment in the transcript: what the chat stream would draw right then. */
export interface Frame {
  /** When it happened, in ms since the epoch, for a real chat's frame. */
  at?: number;
  /** Whether the agent is still working as of this frame. */
  isAgentRunning: boolean;
  /** What happened to produce it, for the timeline to draw. */
  mark: FrameMark;
  messages: SessionMessage.WithParts[];
  /** The computer each message was written on, where the script says (`askedOf`). */
  writtenOn?: ReadonlyMap<StoreId.Message, WrittenOn>;
}

/**
 * What a frame is, as data rather than a sentence.
 *
 * The timeline is a map of the run, so it wants the shape of each step -- which
 * tool, how far along -- and not the prose the transcript itself is already
 * showing. An explanation is the row's own job; here it is the thing that
 * pushes everything useful off the right-hand edge.
 *
 * It is a debug surface, so it says what the part says. Where a word here has a
 * counterpart in the part it describes, it is that word: a call and a paragraph
 * that have both arrived are both `done`, rather than one being `done` and the
 * other `settled` for no reason a reader could recover.
 */
export interface FrameMark {
  /**
   * What the step was about, from its own input. The transcript may draw
   * nothing for it -- an activity with a blank title does not, and a data part
   * draws nothing outside developer mode -- and then this is the only way to
   * tell from the timeline what the frame even was.
   */
  detail?: string;
  kind:
    | "call"
    | "context"
    | "empty-step"
    | "notes"
    | "pause"
    | "prose"
    | "reasoning"
    | "turn"
    | "user";
  /**
   * Where the step has got to, for the kinds that pass through states.
   *
   * Every one of these but the last four is a part state: `streaming` is
   * `input-streaming` on a call and `streaming` on text, `done` is
   * `output-available` and `done`, `failed` is `output-error`. `queued` and
   * `running` are the one split the SDK's states cannot express on their own,
   * since a call waiting its turn and a call executing are both
   * `input-available` and only `startedAt` tells them apart. `settled`,
   * `stopped` and `capped` belong to the turn rather than to any part: the agent
   * finishing, the agent being stopped, and the run reaching the step cap. A
   * turn is `failed` when the request itself errored, which is the word a call
   * uses for the same thing.
   */
  phase?:
    | "capped"
    | "done"
    | "failed"
    | "queued"
    | "running"
    | "settled"
    | "stopped"
    | "streaming";
  /** The tool, when the frame is a call, so the row can draw its icon. */
  toolType?: ToolCall["type"];
}

/** The agent every transcript here is attributed to; there is only the one. */
const AGENT_NAME: AgentName = "instrument";

// How far the clock moves between frames. Fixed, so a scenario reads the same
// every time it is built and the durations rows report are stable.
const TICK_MS = 400;

/** The model an errored turn asked for, when the error is about the model. */
type GatewayModel = NonNullable<
  SessionMessage.AssistantWithParts["metadata"]["aiGatewayModel"]
>;

/** Where one call lives: fixed for its whole life, so its states replace it. */
interface Seat {
  metadata: SessionMessagePart.ToolPartMetadata;
  toolCallId: StoreId.ToolCall;
}

class Playback {
  /** The phase the next calls belong to; see `activity` in script.ts. */
  private activity: string | undefined;
  private clock: number;
  private readonly frames: Frame[] = [];
  /** The computer at work, once a script says which. */
  private computer: undefined | WrittenOn;
  private messages: SessionMessage.WithParts[] = [];
  private readonly writtenOn = new Map<StoreId.Message, WrittenOn>();
  private running = true;
  private readonly sessionId = StoreId.newSessionId();
  private toolCallCounter = 0;
  /** The last call played, which facts are about. */
  private lastCall: StoreId.Part | undefined;

  // A scenario keeps its own clock so it reads the same every time it is built.
  // Where that clock starts still matters: a row that is still running measures
  // itself against now, so a transcript stamped in 1970 reports a step as
  // having taken decades.
  constructor(
    startedAt: number,
    /** Words per streamed piece, for every text and thought; a scenario's own split otherwise. */
    private readonly chunkWords?: number,
  ) {
    this.clock = startedAt;
  }

  run(script: Act[]): Frame[] {
    for (const act of script) {
      this.act(act, true);
    }
    if (this.running) {
      this.running = false;
      this.snapshot({ kind: "turn", phase: "settled" });
    }
    return this.frames;
  }

  private act(act: Act, ownStep: boolean) {
    switch (act.kind) {
      case "activity": {
        this.activity = act.title === "" ? undefined : act.title;
        return;
      }
      case "asked-of": {
        this.askedOf(act.computer);
        return;
      }
      case "batch": {
        this.batch(
          act.calls.map((call) => this.stamp(call)),
          ownStep,
        );
        return;
      }
      case "call": {
        this.call(this.stamp(act), ownStep);
        return;
      }
      case "context": {
        this.context(act.realRole, act.text);
        return;
      }
      case "empty-step": {
        this.emptyStep();
        return;
      }
      case "facts": {
        if (this.lastCall) {
          this.putFacts(this.lastCall, act.facts);
          this.snapshot({ detail: "facts", kind: "notes" });
        }
        return;
      }
      case "fail": {
        this.fail(act.error, act.model, ownStep);
        return;
      }
      case "max-steps": {
        this.maxSteps(act.maxStepCount);
        return;
      }
      case "notes": {
        this.notes(act.parts, ownStep);
        return;
      }
      case "pause": {
        // No change to the parts at all, which makes this the one frame that
        // must draw exactly what the frame before it drew.
        this.snapshot({ kind: "pause" });
        return;
      }
      case "prose": {
        this.activity = undefined;
        this.stream(act.text, "text", ownStep, act.chunkCount);
        return;
      }
      case "reasoning": {
        this.stream(act.text, "reasoning", ownStep);
        return;
      }
      case "same-step": {
        this.beginStep();
        for (const inner of act.acts) {
          this.act(inner, false);
        }
        return;
      }
      case "stop": {
        this.running = false;
        this.snapshot({ kind: "turn", phase: "stopped" });
        return;
      }
      case "user": {
        this.activity = undefined;
        this.user(act.text, act.parts);
        return;
      }
    }
  }

  // The call as the agent writes it inside a phase: the phase's title on its
  // input, and on whatever of the input had arrived while it streamed, since a
  // model writes the activity first.
  private stamp(call: ToolCall): ToolCall {
    const { activity } = this;
    if (activity === undefined || call.type === "tool-unavailable") {
      return call;
    }
    return {
      ...call,
      input: { ...call.input, activity },
      streamed: call.streamed && { ...call.streamed, activity },
    };
  }

  private askedOf(name: string | undefined) {
    this.finishReply("stop");
    this.computer =
      name === undefined
        ? { device: "here", here: true, name: "MacBook" }
        : { device: name, here: false, name };
    this.messages = [
      ...this.messages,
      {
        id: StoreId.newMessageId(),
        metadata: {
          createdAt: this.time(),
          sessionId: this.sessionId,
          turnAsk: `ask-${this.messages.length.toString()}`,
        },
        parts: [],
        role: "user",
      },
    ];
    this.snapshot({ detail: this.computer.name, kind: "notes" });
  }

  // A response asking for several calls at once. They all arrive together and
  // then run one at a time, which is the shape that makes a queued call
  // distinguishable from a running one in the first place.
  private batch(calls: ToolCall[], ownStep: boolean) {
    if (ownStep) {
      this.beginStep();
    }
    const opened = calls.map((call) => {
      const seat = this.newSeat(call.id);
      this.put(toolPart(call, seat, "queued"));
      this.snapshot(mark(call, "queued"));
      return { call, seat };
    });
    for (const { call, seat } of opened) {
      this.put(toolPart(call, seat, "running", this.time()));
      if (call.facts) {
        this.putFacts(seat.metadata.id, call.facts);
      }
      this.snapshot(mark(call, "running"));
      this.put(toolPart(call, seat, "finished", this.time()));
      this.snapshot(mark(call, "error" in call ? "failed" : "done"));
    }
  }

  private beginStep() {
    this.finishReply();
    this.messages = [
      ...this.messages,
      {
        id: StoreId.newMessageId(),
        metadata: {
          createdAt: this.time(),
          finishReason: "tool-calls",
          modelId: "claude-sonnet-5",
          providerId: "anthropic",
          sessionId: this.sessionId,
        },
        parts: [],
        role: "assistant",
      },
    ];
  }

  private call(call: ToolCall, ownStep: boolean) {
    if (ownStep) {
      this.beginStep();
    }
    // No queued frame. A call with nothing ahead of it is picked up the moment
    // its input is complete, so the wait a batch's members sit through does not
    // exist here -- and drawing it produces a frame where the row has vanished
    // and the agent looks like it is thinking again.
    const seat = this.newSeat(call.id);
    this.lastCall = seat.metadata.id;
    this.put(toolPart(call, seat, "streaming"));
    this.snapshot(mark(call, "streaming"));
    this.put(toolPart(call, seat, "running", this.time()));
    if (call.facts) {
      this.putFacts(seat.metadata.id, call.facts);
    }
    this.snapshot(mark(call, "running"));
    this.put(toolPart(call, seat, "finished", this.time()));
    this.snapshot(mark(call, "error" in call ? "failed" : "done"));
  }

  private context(
    realRole: SessionMessage.Context["metadata"]["realRole"],
    text: string,
  ) {
    const messageId = StoreId.newMessageId();
    this.messages = [
      ...this.messages,
      {
        id: messageId,
        metadata: {
          agentName: AGENT_NAME,
          createdAt: this.time(),
          realRole,
          sessionId: this.sessionId,
        },
        parts: [
          {
            metadata: this.partMetadata(messageId),
            state: "done",
            text,
            type: "text",
          },
        ],
        role: "session-context",
      },
    ];
    this.snapshot({ detail: realRole, kind: "context" });
  }

  // A step the model opened and closed without saying anything. The `step-start`
  // is all a real one leaves behind, and it draws nothing.
  private emptyStep() {
    this.beginStep();
    const message = this.messages.at(-1);
    if (!message) {
      throw new Error("a step-start needs its own step");
    }
    this.put({
      metadata: { ...this.partMetadata(message.id), stepCount: 0 },
      type: "step-start",
    });
    this.snapshot({ kind: "empty-step" });
  }

  // The request itself came back an error, which the runtime records on the step
  // it was making rather than as something the model said.
  private fail(
    error: TurnError,
    model: GatewayModel | undefined,
    ownStep: boolean,
  ) {
    if (ownStep) {
      this.beginStep();
    }
    const message = this.messages.at(-1);
    if (message?.role !== "assistant") {
      throw new Error("an error needs an open assistant step to land on");
    }
    this.messages = [
      ...this.messages.slice(0, -1),
      {
        ...message,
        metadata: {
          ...message.metadata,
          aiGatewayModel: model,
          error,
          finishReason: "error",
        },
      },
    ];
    this.running = false;
    this.snapshot({ detail: error.kind, kind: "turn", phase: "failed" });
  }

  // The last reply's request is over before anything follows it, which is what
  // tells a message sent after it from one sent while it was still out.
  private finishReply(
    finishReason?: SessionMessage.AssistantWithParts["metadata"]["finishReason"],
  ) {
    const message = this.messages.at(-1);
    if (message?.role !== "assistant") {
      return;
    }
    this.messages = [
      ...this.messages.slice(0, -1),
      {
        ...message,
        metadata: {
          ...message.metadata,
          finishedAt: new Date(this.clock),
          ...(finishReason && { finishReason }),
        },
      },
    ];
  }

  private maxSteps(maxStepCount: number) {
    const messageId = StoreId.newMessageId();
    this.messages = [
      ...this.messages,
      {
        id: messageId,
        metadata: {
          createdAt: this.time(),
          finishReason: "max-steps",
          modelId: SYNTHETIC_MODEL_ID,
          providerId: "system",
          sessionId: this.sessionId,
          synthetic: true,
        },
        parts: [
          {
            data: { maxStepCount },
            metadata: this.partMetadata(messageId),
            type: "data-maxSteps",
          },
        ],
        role: "assistant",
      },
    ];
    this.running = false;
    this.snapshot({ kind: "turn", phase: "capped" });
  }

  private newSeat(id?: StoreId.Part): Seat {
    this.toolCallCounter++;
    return {
      metadata: { ...this.openPartMetadata(), ...(id && { id }) },
      toolCallId: StoreId.ToolCallSchema.parse(
        `call_${this.toolCallCounter.toString()}`,
      ),
    };
  }

  private notes(parts: DataPart[], ownStep: boolean) {
    if (ownStep) {
      this.beginStep();
    }
    for (const part of parts) {
      this.put(dataPart(part, this.openPartMetadata()));
    }
    this.snapshot({ detail: describeParts(parts), kind: "notes" });
  }

  /** What a shell call was measured doing, beside the call. */
  private putFacts(step: StoreId.Part, measured: Partial<StepFacts>) {
    this.put(
      dataPart(
        {
          data: {
            apps: [],
            counts: [],
            files: [],
            hosts: [],
            ...measured,
            settled: true,
            step,
          },
          type: "data-stepFacts",
        },
        this.openPartMetadata(),
      ),
    );
  }

  private openPartMetadata(): SessionMessagePart.ToolPartMetadata {
    const message = this.messages.at(-1);
    if (!message) {
      throw new Error("a part needs a message to land in");
    }
    return this.partMetadata(message.id);
  }

  private partMetadata(
    messageId: StoreId.Message,
  ): SessionMessagePart.ToolPartMetadata {
    return {
      createdAt: this.time(),
      id: StoreId.newPartId(),
      messageId,
      sessionId: this.sessionId,
    };
  }

  // Writes a part into the open step, replacing the one it already has under
  // that id. Replacing rather than appending is what makes a call's states
  // successive frames of one row instead of a run of rows.
  private put(part: SessionMessagePart.Type) {
    const message = this.messages.at(-1);
    if (message?.role !== "assistant") {
      throw new Error("a part needs an open assistant step to land in");
    }
    const index = message.parts.findIndex(
      (existing) => existing.metadata.id === part.metadata.id,
    );
    this.messages = [
      ...this.messages.slice(0, -1),
      {
        ...message,
        parts:
          index === -1
            ? [...message.parts, part]
            : message.parts.with(index, part),
      },
    ];
  }

  private snapshot(what: FrameMark) {
    const last = this.messages.at(-1);
    if (this.computer && last && !this.writtenOn.has(last.id)) {
      this.writtenOn.set(last.id, this.computer);
    }
    this.frames.push({
      isAgentRunning: this.running,
      mark: what,
      messages: this.messages,
      ...(this.writtenOn.size > 0 && { writtenOn: this.writtenOn }),
    });
  }

  // Text and reasoning both arrive a piece at a time and then settle, which is
  // the only way to see a row that is growing rather than one that has grown.
  private stream(
    text: string,
    type: "reasoning" | "text",
    ownStep: boolean,
    chunkCount?: number,
  ) {
    if (ownStep) {
      this.beginStep();
    }
    const metadata = this.openPartMetadata();
    const kind = type === "text" ? "prose" : "reasoning";
    const count = this.chunkWords
      ? Math.ceil(text.split(" ").length / this.chunkWords)
      : chunkCount;
    for (const partial of growingChunks(text, count)) {
      this.put({ metadata, state: "streaming", text: partial, type });
      this.snapshot({ kind, phase: "streaming" });
    }
    this.put({
      metadata: { ...metadata, endedAt: this.time() },
      state: "done",
      text,
      type,
    });
    this.snapshot({ kind, phase: "done" });
  }

  private time(): Date {
    this.clock += TICK_MS;
    return new Date(this.clock);
  }

  private user(text: string, parts: DataPart[]) {
    this.finishReply();
    this.computer = undefined;
    const messageId = StoreId.newMessageId();
    // A message can be nothing but its attachments, which is what dropping a
    // file in and pressing send produces.
    const written: SessionMessagePart.Type[] = text
      ? [
          {
            metadata: this.partMetadata(messageId),
            state: "done",
            text,
            type: "text",
          },
        ]
      : [];
    this.messages = [
      ...this.messages,
      {
        id: messageId,
        metadata: { createdAt: this.time(), sessionId: this.sessionId },
        parts: [
          ...written,
          ...parts.map((part) => dataPart(part, this.partMetadata(messageId))),
        ],
        role: "user",
      },
    ];
    // However the turn before it ended, the agent is working again the moment
    // there is something new to answer.
    this.running = true;
    this.snapshot({ detail: describeParts(parts), kind: "user" });
  }
}

/**
 * Every state the transcript passes through as a scenario plays out.
 *
 * The whole point is that this is a fold: frame `n` is the transcript after the
 * first `n` events and nothing else, so scrubbing is indexing and there is no
 * timer anywhere in the model. Playing is a timer advancing the index, which
 * means play, drag, and single-step all show the same thing. The last frame is
 * the finished transcript, which is what the page draws when it is not playing.
 *
 * Frames share structure. Each one replaces only the message and the part that
 * changed, so React's identity checks see exactly what a live stream would
 * change and the memoized layout pass is exercised the way it is in the app.
 */
export function buildFrames(
  script: Act[],
  startedAt = 0,
  chunkWords?: number,
): Frame[] {
  return new Playback(startedAt, chunkWords).run(script);
}

/**
 * A data part with the metadata a store would have given it.
 *
 * The cast is the inverse of the `Omit` that defines `DataPart`, and it is here
 * for the reason the ones in `toolPart` are: `data` is checked against `type` at
 * the point the part is written, and TypeScript cannot carry that pairing back
 * through a variable of the union type.
 */
function dataPart(
  part: DataPart,
  metadata: SessionMessagePart.DataPart["metadata"],
): SessionMessagePart.DataPart {
  return { ...part, metadata } as SessionMessagePart.DataPart;
}

/** The data parts a frame landed, named, since not one of them draws a row. */
function describeParts(parts: DataPart[]): string | undefined {
  return parts.length === 0
    ? undefined
    : parts.map((part) => part.type.replace("data-", "")).join(", ");
}

/** Successively longer prefixes of `text`, broken at word boundaries. */
export function growingChunks(text: string, count = 3): string[] {
  const words = text.split(" ");
  if (words.length <= count) {
    return [text];
  }
  const step = Math.ceil(words.length / (count + 1));
  const chunks: string[] = [];
  for (let taken = step; taken < words.length; taken += step) {
    chunks.push(words.slice(0, taken).join(" "));
  }
  return chunks;
}

const DETAIL_FIELDS = [
  "title",
  "explanation",
  "command",
  "filePath",
  "query",
  "prompt",
];

/**
 * What a call was about, from the first of its input's telling fields, as
 * `field: value`. Kept even when empty: a blank title is exactly the case
 * worth seeing.
 */
export function callDetail(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null) {
    return undefined;
  }
  const fields: [string, unknown][] = Object.entries(input);
  for (const field of DETAIL_FIELDS) {
    const value = fields.find(([key]) => key === field)?.[1];
    if (typeof value === "string") {
      return `${field}: ${value}`;
    }
  }
  return undefined;
}

function mark(call: ToolCall, phase: FrameMark["phase"]): FrameMark {
  const detail = callDetail(call.input);
  return {
    ...(detail !== undefined && { detail }),
    kind: "call",
    phase,
    toolType: call.type,
  };
}

/**
 * One tool call at one point in its life.
 *
 * The casts are the only ones in the module and they do not weaken what a
 * scenario author writes: `ToolCall` is a union of per-tool shapes, so `input`
 * and `output` are checked against `type` at the point the call is written.
 * TypeScript cannot carry that pairing through a variable of the union type --
 * from here it sees every `type` paired with every `input` -- and narrowing it
 * back would take a branch per tool, which is exactly the list that goes stale.
 */
function toolPart(
  call: ToolCall,
  seat: Seat,
  phase: "finished" | "queued" | "running" | "streaming",
  at?: Date,
): SessionMessagePart.ToolPart {
  const base = { toolCallId: seat.toolCallId, type: call.type };

  if (phase === "streaming") {
    // However much of the input had arrived, which is none of it unless the
    // call says otherwise: the row is then drawn from the tool's name alone.
    return {
      ...base,
      input: call.streamed,
      metadata: seat.metadata,
      state: "input-streaming",
    } as SessionMessagePart.ToolPart;
  }
  if (phase === "queued") {
    return {
      ...base,
      input: call.input,
      metadata: seat.metadata,
      state: "input-available",
    } as SessionMessagePart.ToolPart;
  }

  const metadata = {
    ...seat.metadata,
    startedAt: at ?? seat.metadata.createdAt,
  };
  if (phase === "running") {
    return {
      ...base,
      input: call.input,
      metadata,
      state: "input-available",
    } as SessionMessagePart.ToolPart;
  }

  const ended = { ...metadata, endedAt: at ?? metadata.startedAt };
  return "error" in call
    ? ({
        ...base,
        errorText: call.error,
        input: call.input,
        metadata: ended,
        state: "output-error",
      } as SessionMessagePart.ToolPart)
    : ({
        ...base,
        input: call.input,
        metadata: ended,
        output: call.output,
        state: "output-available",
      } as SessionMessagePart.ToolPart);
}
