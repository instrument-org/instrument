// turn end, regenerating: apps/studio/src/client/components/message-error.tsx, apps/studio/src/client/components/task-event-note.tsx, apps/studio/src/client/components/window/chats-stopped.tsx, apps/studio/src/client/components/billing/*.tsx, apps/studio/src/client/components/network-status/*.tsx, apps/studio/src/client/lib/billing.ts, apps/studio/src/client/lib/connect-copy.ts, apps/studio/src/client/lib/extra-usage.ts, apps/studio/src/client/lib/failed-load-copy.ts, apps/studio/src/client/lib/parse-platform-api-error.ts, apps/studio/src/client/lib/plan-account-stop.ts, apps/studio/src/client/lib/plan-usage.ts, packages/workspace/src/lib/describe-message-error.ts, packages/workspace/system-skills/instrument-guide/troubles.md
import { useChatNote } from "@/client/components/billing/chat-note";
import { MessageError } from "@/client/components/message-error";
import { NetworkStatusIndicator } from "@/client/components/network-status/network-status-pill";
import { TaskEventNote } from "@/client/components/task-event-note";
import { ChatsStopped } from "@/client/components/window/chats-stopped";
import { settingsTargetOf } from "@/client/components/settings/settings-index";
import { SIGN_IN_ACCOUNT_NAMES } from "@/shared/notices";
import { renderWithProviders } from "@/tests/render";
import {
  OUR_MODELS,
  type ProviderErrorKind,
  ProviderErrorKindSchema,
  STREAM_ENDED_EARLY_MESSAGE,
  EMPTY_RESPONSE_MESSAGE,
} from "@instrument-org/shared";
import { type AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import {
  ChatIdSchema,
  PLAN_NOT_ELIGIBLE_CODES,
  type SessionMessage,
  type StoreId,
} from "@instrument-org/workspace/client";
import { act, cleanup, fireEvent } from "@testing-library/react";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type ReactElement } from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { type BillingNotice, type BlockedThing, nextStep } from "./billing";
import { failedLoadCopy, NET_ERRORS } from "./failed-load-copy";
import { type ModelNotice, noticeFor, readModelStatus } from "./model-status";
import { modelStatusScenarios } from "./model-status-scenarios";

/**
 * The part of the product guide skill that says what each note in a chat
 * means: the card a failed reply ends on, the line a stopped one ends on, the
 * note over the reply box, the window's network pill and a page that didn't
 * load, each rendered as the app draws it for a stand-in failure and written
 * to the skill's `troubles.md`, so a reworded note reaches the agent with the
 * change that rewords it.
 *
 * It says what the person sees and what each button does, never how the app
 * decides (retries, timings, the order things are tried in): a section's
 * prose is not checked against the code, so it stays to what a person could
 * notice for themselves.
 */

const rpc = vi.hoisted(() => ({
  /** What a query answers, by its route; every other one stays pending. */
  answers: {} as Record<string, unknown>,
}));

vi.mock("@/client/rpc/client", () => {
  const pending = () => new Promise(() => undefined);
  const procedure = (route: string[]): unknown =>
    new Proxy(() => undefined, {
      apply: () => pending(),
      get(_target, key) {
        if (key === "queryOptions" || key === "experimental_liveOptions") {
          const answer = rpc.answers[route.join(".")];
          return () => ({
            ...(answer === undefined ? {} : { initialData: answer }),
            queryFn: pending,
            queryKey: route,
          });
        }
        if (key === "mutationOptions") {
          return (options: object) => ({ mutationFn: pending, ...options });
        }
        return typeof key === "string" ? procedure([...route, key]) : undefined;
      },
    });
  // Every answer is there on the first render, since a note is read as soon
  // as it is up.
  // oxlint-disable-next-line studio/no-handmade-rpc-mock -- see above
  return { rpcClient: procedure([]) };
});

/** The Settings each button opened, read after pressing it. */
const opened = vi.hoisted(() => ({
  requests: [] as { setting?: string; tab?: string }[],
}));
vi.mock("@/client/components/window/use-open-settings", () => ({
  useOpenSettings: () => (request: { setting?: string; tab?: string }) => {
    opened.requests.push(request);
  },
}));
// What the other buttons do, none of which this reads.
vi.mock("@/client/atoms/report-dialog", () => ({
  openReportDialog: () => undefined,
}));
vi.mock("@/client/lib/billing-website", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openAccount: () => undefined,
  openPlans: () => undefined,
  openWebsitePage: () => undefined,
}));
vi.mock("@/client/components/window/use-plan-connect", () => ({
  usePlanConnect: () => ({
    canSignInHere: false,
    cancel: () => undefined,
    start: () => undefined,
    waitingIn: () => undefined,
  }),
}));

const OUT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../../packages/workspace/system-skills/instrument-guide/troubles.md",
);

const none = () => undefined;
const CHAT_ID = ChatIdSchema.parse("2026-06-15-chat");

/** Midday, so a reset "at 3:40 PM" is later today in every time zone. */
const NOW = new Date(2026, 5, 15, 12, 0);
const RESETS_AT = new Date(2026, 5, 15, 15, 40);
/** The note's line for it, which is left out where the provider didn't say when. */
const RESETS_LINE = "It resets at 3:40 PM.";

/** The subscriptions a person signs in to, by provider and the name the app gives each. */
const SUBSCRIPTIONS = [
  ["chatgpt-account", "ChatGPT"],
  ["claude-account", "Claude"],
  ["grok-account", "Grok"],
] as const;
/** A provider the person added with a key of their own. */
const OWN_KEY = "openai";
const OURS = OUR_MODELS.providerType;

type MessageErrorData = NonNullable<
  SessionMessage.Assistant["metadata"]["error"]
>;

function reply(
  error: MessageErrorData | undefined,
  provider: string,
  {
    createdAt = NOW,
    extraUsage,
    planUsage,
    savedKey,
  }: {
    createdAt?: Date;
    extraUsage?: { planResetsAt: number };
    planUsage?: { limit: string; percentUsed: number; resetsAt: number };
    /** The saved key it ran on, while the person still has it. */
    savedKey?: string;
  } = {},
) {
  return {
    id: "msg_stopped",
    metadata: {
      aiGatewayModel: {
        name: "<model>",
        params: { provider, providerConfigId: savedKey },
        providerName: "<provider>",
        uri: `model?provider=${provider}`,
      },
      createdAt,
      ...(error && { error }),
      ...(extraUsage && { extraUsage }),
      ...(planUsage && { planUsage }),
      sessionId: "ses_chat",
    },
    parts: [],
    role: "assistant",
  } as unknown as SessionMessage.Assistant & SessionMessage.WithParts;
}

/** A provider's refusal, its body as the provider sent it. */
function refused(
  classification: ProviderErrorKind,
  {
    body,
    message = "<the provider's words>",
    statusCode,
  }: { body?: object; message?: string; statusCode?: number } = {},
): MessageErrorData {
  return {
    classification,
    kind: "api-call",
    message,
    name: "APICallError",
    ...(body && { responseBody: JSON.stringify(body) }),
    ...(statusCode !== undefined && { statusCode }),
    url: "https://example.com/v1/responses",
  };
}

/** The card or line a failed reply ends on, as a chat draws it. */
function card(
  message: SessionMessage.Assistant,
  draws?: "cut-off",
): ReactElement {
  return (
    <MessageError
      chatId={CHAT_ID}
      draws={draws}
      isAgentRunning={false}
      isLastMessage
      message={message}
      onChooseModel={none}
      onModelChange={none}
      onRunAgain={none}
    />
  );
}

/** The note over the reply box once a chat ends on `message`. */
function Note({
  message,
  modelURI = message.metadata.aiGatewayModel?.uri,
}: {
  message: SessionMessage.Assistant & SessionMessage.WithParts;
  /** The model the chat is on now, the one it stopped on unless given. */
  modelURI?: string;
}) {
  const note = useChatNote({
    chatId: CHAT_ID,
    isAgentRunning: false,
    messages: [message],
    modelURI: modelURI as AIGatewayModelURI.Type,
    onContinue: none,
  });
  return (
    note?.render({ nudge: 0, openModelPicker: none, pickModel: none }) ?? null
  );
}

/** A link to the Settings row or page a request opens. */
function settingsLink(request: { setting?: string; tab?: string }) {
  const name = request.setting ?? request.tab?.toLowerCase() ?? "";
  // A name Settings doesn't have would open a search, not the row.
  expect(settingsTargetOf(name).kind).not.toBe("search");
  return `instrument://settings/${name}`;
}

/** Spaces as a reader types them: the narrow ones ICU puts before PM. */
const plain = (text: string | null | undefined) =>
  (text ?? "").replaceAll(/[\u00A0\u202F]/g, " ").trim();

/**
 * What is up, said as one line: its title in bold, its words, and its
 * buttons, each that opens Settings linked to what it opens.
 */
async function seen(
  ui: ReactElement,
  { press }: { press?: string } = {},
): Promise<string> {
  renderWithProviders(ui);
  await act(() => Promise.resolve());
  const root = document.body;
  if (press !== undefined) {
    const [opener] = [...root.querySelectorAll("button")].filter(
      (button) => plain(button.textContent) === press,
    );
    if (!opener) {
      throw new Error(`no ${press} to press`);
    }
    fireEvent.click(opener);
    await act(() => Promise.resolve());
  }
  // A box's title (`ChatBoxHead`), or a line's or toast's own.
  const title = [
    ...root.querySelectorAll("div.font-medium, span.font-medium"),
  ].find((each) => !each.closest("button") && !each.closest("p"));
  const words = [...root.querySelectorAll("p")]
    .filter((p) => !p.classList.contains("font-mono"))
    .map((p) => plain(p.textContent));
  const heading = [...root.querySelectorAll("p.font-semibold")].map((p) =>
    plain(p.textContent),
  );
  let text: string;
  if (title) {
    text = [`**${plain(title.textContent)}**`, ...words].join(" ");
  } else if (heading.length > 0) {
    text = words
      .map((each) => (heading.includes(each) ? `**${each}**` : each))
      .join(" ");
  } else if (words.length > 0) {
    const [first = "", ...rest] = words;
    text = [`**${first}**`, ...rest].join(" ");
  } else {
    const copy = root.cloneNode(true) as HTMLElement;
    for (const button of copy.querySelectorAll("button")) {
      button.remove();
    }
    text = `“${plain(copy.textContent)}”`;
  }
  const buttons = [...root.querySelectorAll("button")].filter(
    (button) => ![press, ""].includes(plain(button.textContent)),
  );
  const labels: string[] = [];
  for (const button of buttons) {
    const label = plain(button.textContent);
    opened.requests = [];
    fireEvent.click(button);
    await act(() => Promise.resolve());
    const [request] = opened.requests;
    labels.push(request ? `[${label}](${settingsLink(request)})` : label);
  }
  cleanup();
  return labels.length > 0 ? `${text} [${labels.join(", ")}]` : text;
}

/**
 * One line per case, read for each subscription, with the lines that differ
 * only by its name said once, naming the subscriptions they are for.
 */
async function perSubscription(
  label: string,
  read: (provider: string) => Promise<string>,
  providers: readonly (typeof SUBSCRIPTIONS)[number][] = SUBSCRIPTIONS,
): Promise<string[]> {
  const byText = new Map<string, string[]>();
  for (const [provider, name] of providers) {
    const text = (await read(provider)).replaceAll(name, "<provider>");
    byText.set(text, [...(byText.get(text) ?? []), name]);
  }
  return [...byText].map(([text, names]) => {
    const which =
      names.length === SUBSCRIPTIONS.length ? "" : ` (${names.join(", ")})`;
    const said =
      names.length === 1 ? text.replaceAll("<provider>", names[0] ?? "") : text;
    return `- ${label}${which}: ${said}`;
  });
}

/** Where each kind a provider's rejection is classed as is said. */
const KIND_SECTION = {
  auth: "Signed out",
  "content-policy": "Model errors",
  "context-overflow": "Model errors",
  "rate-limit": "Model errors",
  transient: "Model errors",
  unknown: "Model errors",
  "unsendable-content": "Model errors",
  "usage-limit": "Usage limits",
} satisfies Record<ProviderErrorKind, string>;

/** A refusal from Instrument's own platform, as its body says it. */
function platformRefusal(error: object): MessageErrorData {
  return refused("unknown", { body: { error }, statusCode: 402 });
}

/** Both halves of a stop: the line in the chat and the note over the reply box. */
async function stop(
  message: SessionMessage.Assistant & SessionMessage.WithParts,
) {
  const line = await seen(card(message));
  const note = await seen(<Note message={message} />);
  return note === "“”" ? line : `${line} Over the reply box: ${note}`;
}

/**
 * The notices over the reply box about the chat's model, one case each, from
 * the inputs the model status's own scenarios put it in.
 */
const MODEL_NOTICES = [
  ["Signed out of a subscription", "Claude account signed out"],
  ["Signed out of Instrument, on its models", "Instrument signed out"],
  [
    "Provider turned off in Settings",
    "provider turned off, same model elsewhere",
  ],
  [
    "One of several accounts of a subscription turned off in Settings",
    "Claude account turned off, another Claude account lists the model",
  ],
  ["Provider removed", "provider removed, same model elsewhere"],
  ["Model no longer offered", "withdrawn, nothing continues it"],
  ["Model not on the Instrument plan", "restricted on Instrument, by the plan"],
  ["A provider refused the key", "its provider refused the key"],
  [
    "A provider or local server couldn't be reached",
    "its provider couldn’t be reached, trying again",
  ],
  ["A provider's models didn't load", "its provider failed to load"],
  ["No models loaded at all", "the list failed"],
  ["No model chosen", "none chosen"],
  ["Nothing connected", "nothing listed"],
  ["A newer version of the model", "newer release listed"],
] as const satisfies readonly [string, keyof typeof modelStatusScenarios][];

/** The scenario's own names, as the placeholders the guide uses for any. */
function namesIn(status: ReturnType<typeof readModelStatus>) {
  const names: [string, string][] = [];
  const fix = "fix" in status ? status.fix : undefined;
  // The same model through another connection is still the chat's model.
  if (fix && !(status.kind === "gone" && status.fixIsSameModel)) {
    names.push([fix.name.trim(), "<another model>"]);
  }
  switch (status.kind) {
    case "newer": {
      names.push(
        [status.model.name.trim(), "<model>"],
        [status.newer.name.trim(), "<newer model>"],
      );
      break;
    }
    case "restricted": {
      names.push(
        [status.model.name.trim(), "<model>"],
        [status.message, "<the reason>"],
      );
      break;
    }
    case "gone": {
      names.push([status.name, "<model>"]);
      if (status.fixIsSameModel && fix) {
        names.push([
          fix.providerName.trim(),
          status.oneOfSeveral ? "<another account>" : "<another provider>",
        ]);
      }
      if (status.oneOfSeveral?.label) {
        names.push([status.oneOfSeveral.label, "<account>"]);
      }
      if (status.provider && !status.isOurs) {
        names.push([status.provider, "<provider>"]);
      }
      if (status.account) {
        names.push([SIGN_IN_ACCOUNT_NAMES[status.account], "<provider>"]);
      }
      break;
    }
    case "provider-failed": {
      names.push([status.name, "<model>"], [status.provider, "<provider>"]);
      break;
    }
    default: {
      break;
    }
  }
  // Longest first, so a model named for its provider is replaced whole.
  return names.toSorted(([a], [b]) => b.length - a.length);
}

function replyBoxNotices() {
  return MODEL_NOTICES.map(([label, scenario]) => {
    const status = readModelStatus(modelStatusScenarios[scenario]);
    const notice: ModelNotice | null = noticeFor(status);
    if (!notice) {
      throw new Error(`${scenario} shows no notice`);
    }
    const buttons = [notice.action, notice.secondary].flatMap(
      (action) => action?.label ?? [],
    );
    let said = `**${notice.text}**${notice.account ? ` ${notice.account}` : ""} [${buttons.join(", ")}]`;
    for (const [name, placeholder] of namesIn(status)) {
      said = said.replaceAll(name, placeholder);
    }
    return `- ${label}: ${said}`;
  });
}

/** A billing note as `nextStep` words it: its title, line and button. */
function stepSaid(notice: BillingNotice, blocked: BlockedThing, tier?: string) {
  const step = nextStep({ blocked, notice, otherModelCan: false, tier }, NOW);
  return [
    `**${plain(step.title)}**`,
    ...(step.line ? [plain(step.line)] : []),
    ...(step.action ? [`[${step.action.label}]`] : []),
  ].join(" ");
}

/** The notes that follow a fix of the plan's, each a stop's way back. */
const RESUMED_AFTER = {
  "access-revoked": "Access back",
  "limit-reset": "Usage limit reset",
  "payment-failed": "Card fixed",
  subscribed: "Plan chosen",
  "trial-started": "Trial started",
} satisfies Record<
  Extract<BillingNotice, { kind: "resumed" }>["after"],
  string
>;

/** What a limit of the Instrument plan is called on each kind of account. */
const TIERS = [
  ["a free account", "free"],
  ["a trial", "trial"],
  ["a plan", "paid"],
] as const;

function planLimitsAndReturns() {
  const limit: BillingNotice = {
    kind: "blocked",
    outcome: "limit-reached",
    resetsAt: RESETS_AT,
  };
  return [
    ...(
      [
        ["Limit reached, in a chat", "models"],
        ["Limit reached, making an image", "images"],
        ["Limit reached, searching the web", "search"],
      ] as const
    ).map(
      ([label, blocked]) =>
        `- ${label}: ${TIERS.map(([on, tier]) => `on ${on}, ${stepSaid(limit, blocked, tier)}`).join(" / ")}`,
    ),
    `- An image, signed out of Instrument with nothing connected that makes images: ${stepSaid({ kind: "sign-in" }, "images")}`,
    // `Object.entries` widens the keys to strings; they are the record's own.
    ...Object.entries(RESUMED_AFTER).map(
      ([after, label]) =>
        `- ${label}, over the reply box: ${stepSaid({ after: after as keyof typeof RESUMED_AFTER, kind: "resumed" }, "models")}`,
    ),
  ];
}

async function signedOut() {
  const savedKey = "saved-key";
  rpc.answers["workspace.providerConfig.live.list"] = [
    { id: savedKey, maskedApiKey: "sk-…3kQ9", type: OWN_KEY },
  ];
  return [
    ...(await perSubscription("Subscription signed out", (provider) =>
      seen(card(reply(refused("auth", { statusCode: 401 }), provider))),
    )),
    `- Instrument account signed out, on a reply to Instrument's models that failed: ${await seen(card(reply(refused("auth", { statusCode: 401 }), OURS)))}`,
    `- Own key refused: ${await seen(card(reply(refused("auth", { statusCode: 401 }), OWN_KEY, { savedKey })))}`,
    `- No key: ${await seen(card(reply({ kind: "api-key", message: "<the provider's words>" }, OWN_KEY)))}`,
  ];
}

/** A chat stopped at a Claude usage limit with room on another of the person's accounts. */
async function limitWithRoomElsewhere(error: MessageErrorData) {
  const uriOn = (id: string) =>
    `anthropic/model?provider=claude-account&providerConfigId=${id}`;
  const answers = {
    "claudeAccount.live.status": {
      accounts: ["account", "another"].map((id) => ({
        id,
        kind: "signed-in",
        label: `<${id === "another" ? "another account" : id}>`,
      })),
    },
    "workspace.models.live.claudeUsage": {
      reading: {
        readAt: new Date().toISOString(),
        windows: [{ label: "5-hour", used: 18 }],
      },
    },
    "workspace.models.live.list": {
      connections: [],
      errors: [],
      models: ["account", "another"].map((id) => ({
        name: "<model>",
        params: { provider: "claude-account", providerConfigId: id },
        uri: uriOn(id),
      })),
    },
  };
  const before = { ...rpc.answers };
  Object.assign(rpc.answers, answers);
  const said = await seen(
    <Note
      message={reply(error, "claude-account")}
      modelURI={uriOn("account")}
    />,
  );
  rpc.answers = before;
  return said;
}

/** What a saved key's own account stops a chat with; View balance opens its provider's billing page. */
async function ownKeyStops() {
  const savedKey = "saved-key";
  const before = rpc.answers;
  rpc.answers = {
    ...before,
    "workspace.models.live.list": {
      connections: [
        {
          billingURL: "https://example.com/billing",
          id: savedKey,
          name: "<provider>",
          type: OWN_KEY,
        },
      ],
      errors: [],
      models: [],
      routes: {},
    },
  };
  const stopped = (error: MessageErrorData) =>
    seen(card(reply(error, OWN_KEY, { savedKey })));
  const said = [
    `- Own key's limit: ${await stopped(refused("usage-limit", { statusCode: 429 }))}`,
    `- Own key out of credits, where the provider says so: ${await stopped(
      refused("usage-limit", {
        body: { error: { code: "credit_balance_exhausted" } },
        statusCode: 429,
      }),
    )}`,
    `- Own key's billing, any other way: ${await stopped(refused("auth", { statusCode: 402 }))}`,
    `- Own key's limit or billing, where the provider has no billing page to open or the key goes to another server: ${await seen(card(reply(refused("usage-limit", { statusCode: 429 }), OWN_KEY)))}`,
  ];
  rpc.answers = before;
  return said;
}

async function usageLimits() {
  const limit = (body: object) =>
    refused("usage-limit", { body: { error: body }, statusCode: 429 });
  const timed = limit({
    resets_at: Math.floor(RESETS_AT.getTime() / 1000),
    type: "usage_limit_reached",
  });
  return [
    ...(await perSubscription("Limit reached", async (provider) => {
      const said = await stop(reply(timed, provider));
      // With no reset time the note is the same but for when it resets.
      expect(
        await stop(reply(limit({ type: "usage_limit_reached" }), provider)),
      ).toBe(said.replace(` ${RESETS_LINE}`, ""));
      return said;
    })),
    `- Limit reached (Claude), with another of the person's Claude accounts signed in and under its own limits; Switch moves the chat there and runs the stopped message again: ${await limitWithRoomElsewhere(timed)}`,
    ...(await perSubscription("No reset time, hours later", (provider) =>
      stop(
        reply(limit({ type: "usage_limit_reached" }), provider, {
          createdAt: new Date(NOW.getTime() - 6 * 60 * 60 * 1000),
        }),
      ),
    )),
    ...(await perSubscription("Once the reset time has passed", (provider) =>
      stop(
        reply(
          limit({
            resets_at: Math.floor(NOW.getTime() / 1000) - 60,
            type: "usage_limit_reached",
          }),
          provider,
          { createdAt: new Date(NOW.getTime() - 60 * 60 * 1000) },
        ),
      ),
    )),
    ...(await perSubscription(
      "Out of usage credits",
      (provider) =>
        stop(
          reply(
            limit({
              code: "claude_account_credits_required",
              resets_at: Math.floor(RESETS_AT.getTime() / 1000),
            }),
            provider,
          ),
        ),
      SUBSCRIPTIONS.filter(([provider]) => provider === "claude-account"),
    )),
    `- Close to a Claude plan's limit, no error: ${await seen(
      <Note
        message={reply(undefined, "claude-account", {
          planUsage: {
            limit: "five_hour",
            percentUsed: 86,
            resetsAt: Math.floor(RESETS_AT.getTime() / 1000),
          },
        })}
      />,
    )}`,
    `- Running on Claude extra usage, no error: ${await seen(
      <Note
        message={reply(undefined, "claude-account", {
          extraUsage: { planResetsAt: Math.floor(RESETS_AT.getTime() / 1000) },
        })}
      />,
    )}`,
    ...(await perSubscription(
      "Account has no plan that works here",
      (provider) =>
        stop(
          reply(
            refused("unknown", {
              body: { error: { code: [...PLAN_NOT_ELIGIBLE_CODES][0] } },
              statusCode: 403,
            }),
            provider,
          ),
        ),
    )),
    ...(await ownKeyStops()),
    `- A subscription's stop above, or one from Instrument's plan, once the chat's model is changed to another account's: ${await seen(
      <Note
        message={reply(timed, "claude-account")}
        modelURI={`auto?provider=${OURS}`}
      />,
    )}`,
  ];
}

/**
 * The plan's refusals, each with a stand-in for the next step the server
 * sends with it, which is what the note's button is.
 */
const PLAN_REFUSALS = [
  [
    "No plan",
    {
      code: "subscription-required",
      next: { label: "<label>", action: "choose-plan" },
      outcome: "plan-required",
    },
  ],
  [
    "No plan, trial on offer",
    {
      code: "subscription-required",
      next: { label: "<label>", action: "start-trial" },
      outcome: "plan-required",
    },
  ],
  [
    "Trial over",
    {
      code: "subscription-required",
      next: { label: "<label>", action: "choose-plan" },
      outcome: "trial-ended",
    },
  ],
  [
    "Card declined",
    {
      code: "subscription-required",
      next: { label: "<label>", action: "update-card" },
      outcome: "payment-failed",
    },
  ],
  [
    "Access taken away",
    {
      code: "subscription-required",
      next: { label: "<label>", action: "contact" },
      outcome: "access-revoked",
    },
  ],
  [
    "No trials now",
    {
      code: "subscription-required",
      next: { label: "<label>", action: "choose-plan" },
      outcome: "trials-unavailable",
    },
  ],
  [
    "Plan's usage limit",
    {
      code: "usage-limit-exceeded",
      next: { label: "<label>", action: "upgrade" },
      outcome: "limit-reached",
      resetsAt: RESETS_AT.toISOString(),
    },
  ],
  ["Too many tasks at once", { code: "concurrency-limit" }],
] as const;

async function instrumentPlan() {
  const lines: string[] = [];
  for (const [label, error] of PLAN_REFUSALS) {
    lines.push(
      `- ${label}: ${await stop(reply(platformRefusal(error), OURS))}`,
    );
  }
  return lines;
}

async function modelErrors() {
  const lines: string[] = [];
  for (const kind of ProviderErrorKindSchema.options) {
    if (KIND_SECTION[kind] === "Model errors") {
      lines.push(
        `- \`${kind}\`: ${await seen(card(reply(refused(kind), OURS)))}`,
      );
    }
  }
  const other: [string, MessageErrorData][] = [
    [
      "Model went quiet",
      { kind: "aborted", message: "timeout", reason: "timeout" },
    ],
    [
      "Stream ended early",
      refused("transient", { message: STREAM_ENDED_EARLY_MESSAGE }),
    ],
    ["Empty reply", refused("transient", { message: EMPTY_RESPONSE_MESSAGE })],
    ["Repeating", { kind: "repetition", message: "repeated" }],
    [
      "Repeating a step",
      { kind: "repetition", message: "repeated", repeatedSteps: true },
    ],
    [
      "Thinking with no reply",
      { kind: "repetition", message: "repeated", reasoningOnly: true },
    ],
    [
      "Bad tool call",
      { kind: "no-such-tool", message: "no tool", toolName: "<tool>" },
    ],
    ["Disk full", { kind: "disk-full", message: "ENOSPC" }],
  ];
  for (const [label, error] of other) {
    lines.push(`- ${label}: ${await seen(card(reply(error, OURS)))}`);
  }
  lines.push(
    `- Model no longer offered: ${await seen(card(reply(platformRefusal({ code: "model-not-found" }), OURS)))}`,
    `- Model not on the plan: ${await seen(card(reply(platformRefusal({ code: "model-not-allowed" }), OURS)))}`,
    `- Usage check down: ${await seen(card(reply(platformRefusal({ code: "meter-unavailable" }), OURS)))}`,
    `- Instrument quit or crashed mid-reply: ${await seen(
      card(
        reply(
          {
            appClosed: true,
            kind: "aborted",
            message: "closed",
            reason: "unknown",
          },
          OURS,
        ),
        "cut-off",
      ),
    )}`,
    `- The process that runs chats crashed and restarted mid-reply, the window open throughout: ${await seen(
      card(
        reply(
          {
            appClosed: true,
            kind: "aborted",
            message: "closed",
            reason: "unknown",
            restarted: true,
          },
          OURS,
        ),
        "cut-off",
      ),
    )}`,
    `- Instrument quit or crashed while a task was running: ${await seen(
      <TaskEventNote
        data={{
          events: [
            {
              sessionId: "ses_01K4M7V0A7T2B9S6QH4Z3X1C5D" as StoreId.Session, // branded; the note only keys on it
              status: "done",
              stoppedBy: "app",
              title: "<task>",
            },
          ],
        }}
        onContinue={none}
      />,
    )}`,
    `- Instrument quit or crashed just as a task finished, before the chat answered: ${await seen(
      <TaskEventNote
        data={{
          events: [
            {
              sessionId: "ses_01K4M7V0A7T2B9S6QH4Z3X1C5D" as StoreId.Session, // branded; the note only keys on it
              status: "done",
              title: "<task>",
            },
          ],
          foundAtLaunch: true,
          quiet: true,
        }}
        onContinue={none}
      />,
    )}`,
    `- The process that runs chats crashed and restarted while a task was running, the window open throughout: ${await seen(
      <TaskEventNote
        data={{
          events: [
            {
              restarted: true,
              sessionId: "ses_01K4M7V0A7T2B9S6QH4Z3X1C5D" as StoreId.Session, // branded; the note only keys on it
              status: "done",
              stoppedBy: "app",
              title: "<task>",
            },
          ],
        }}
        onContinue={none}
      />,
    )}`,
  );
  rpc.answers["notices.live.list"] = [{ action: { restart: true } }];
  lines.push(
    `- The process that runs chats can't start again, in place of every chat and a notice in Help: ${await seen(<ChatsStopped />)}`,
  );
  return lines;
}

async function offline() {
  const lines: string[] = [];
  for (const [label, status] of [
    ["Computer offline", "offline"],
    ["Instrument's servers not answering", "instrument-unreachable"],
  ] as const) {
    rpc.answers["network.live.status"] = { status };
    // The sidebar shows only its icon, and the name is what a reader hears.
    const name = await seen(<NetworkStatusIndicator isSlim />);
    const pill = /\[(.+)\]$/.exec(name)?.[1] ?? "";
    lines.push(
      `- ${label}: an icon beside Search at the top of the sidebar, named “${pill}”, opens ${await seen(<NetworkStatusIndicator isSlim />, { press: pill })}`,
    );
  }
  rpc.answers["network.live.status"] = { status: "offline" };
  lines.push(
    `- A reply that failed while offline: ${await seen(card(reply(refused("transient", { message: "fetch failed" }), OWN_KEY)))}`,
  );
  rpc.answers["network.live.status"] = { status: "online" };
  lines.push(
    `- The same while online: ${await seen(card(reply(refused("transient", { message: "fetch failed" }), OURS)))}`,
  );
  return lines;
}

function pages() {
  const url = "https://example.com/page";
  const byHeading = new Map<string, Set<string>>();
  const add = ({ heading, summary }: { heading: string; summary: string }) => {
    byHeading.set(heading, (byHeading.get(heading) ?? new Set()).add(summary));
  };
  for (const code of Object.keys(NET_ERRORS)) {
    add(failedLoadCopy({ errorCode: Number(code), errorDescription: "", url }));
  }
  // A net error with no words of its own.
  add(failedLoadCopy({ errorCode: -1, errorDescription: "", url }));
  for (const httpStatus of [403, 404, 410, 500, 504, 418]) {
    add(failedLoadCopy({ httpStatus, url }));
  }
  return [...byHeading].map(
    ([heading, summaries]) =>
      `- **${plain(heading)}**: ${[...summaries].map(plain).join(" / ")}`,
  );
}

const HEAD = `<!-- Generated by apps/studio/src/client/lib/product-guide-troubles.test.tsx from the app's own error cards, stop lines and notes. Do not edit by hand: run \`pnpm fix\`. -->

# What a note in a chat means

Read one section, \`sed -n '/^## Usage limits/,/^## /p'\` on this file; the sections are SECTIONS. Each line is a case, then what the person sees: the title in bold, its words, and its buttons in brackets, a button that opens Settings linked to what it opens. A failed reply ends on a card or a line in the chat, and a stopped one also puts a note over the reply box. \`<provider>\` is the subscription named in brackets (all three where none are) or the connection, \`<model>\` the chat's model, \`<another model>\` the one a button moves the chat to, \`<tool>\` a tool's name, 3:40 PM the time the limit resets, and example.com the site.
`;

const NOTES = {
  "Reply box":
    "What shows over the reply box when the chat's model can't be used. A problem keeps the message from sending until it is fixed; the newer-version offer can be dismissed.",
  "Signed out":
    "For a subscription, Sign in opens its sign-in in the browser, and its row in Settings › Providers signs in again too; for Instrument, it opens Instrument's own sign-in. A chat on Instrument's models while signed out usually shows the Reply box notice instead.",
  "Usage limits":
    "A ChatGPT, Claude or Grok subscription's own limit, said by that provider. Usage bought on the provider's site counts at once, so Try again can work before the reset. The note says when the limit resets only where the provider said.",
  "Instrument plan":
    "Instrument's own plan, on Instrument's models only. Change model takes the place of Add a provider once another provider's model is connected. A limit's words name the free account, trial or plan the person has.",
  "Model errors":
    "On Instrument's models, as shown here, a card offers Send a report; on any other provider's, a subscription's included, it has Details with the provider's own words instead, and an unclassified error shows those words under the card's.",
  Offline: "",
  Pages:
    "What a tab shows when a website didn't load, in Chrome's words, headings with their lines. It has Reload and Send feedback. On a Mac, a page on the local network that macOS refused adds Open Settings for Privacy & Security › Local Network.",
};

describe("the product guide's troubles", () => {
  beforeAll(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    rpc.answers["auth.live.hasToken"] = false;
    rpc.answers["workspace.dismissals.live.list"] = {};
    // Only Auto, which a model Instrument no longer offers switches to and a
    // stopped chat is moved to, named as the guide stands in for any model.
    rpc.answers["workspace.models.live.list"] = {
      connections: [],
      models: [
        {
          name: "<another model>",
          params: { provider: OURS },
          providerId: OUR_MODELS.text.id,
          uri: `auto?provider=${OURS}`,
        },
      ],
    };
    rpc.answers["network.live.status"] = { status: "online" };
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it("are what the app's notes say", async () => {
    const sections: [keyof typeof NOTES, string[]][] = [
      ["Reply box", replyBoxNotices()],
      ["Signed out", await signedOut()],
      ["Usage limits", await usageLimits()],
      [
        "Instrument plan",
        [...(await instrumentPlan()), ...planLimitsAndReturns()],
      ],
      ["Model errors", await modelErrors()],
      ["Offline", await offline()],
      ["Pages", pages()],
    ];
    const lines = [
      HEAD.replace("SECTIONS", sections.map(([title]) => title).join(", ")),
    ];
    for (const [title, body] of sections) {
      expect(body.join("")).not.toBe("");
      lines.push(
        `## ${title}`,
        "",
        ...(NOTES[title] ? [NOTES[title], ""] : []),
        ...body,
        "",
      );
    }
    await expect(lines.join("\n")).toMatchFileSnapshot(OUT);
  });
});
