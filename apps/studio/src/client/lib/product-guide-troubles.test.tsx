// turn end, regenerating: apps/studio/src/client/components/message-error.tsx, apps/studio/src/client/components/billing/*.tsx, apps/studio/src/client/components/network-status/*.tsx, apps/studio/src/client/lib/billing.ts, apps/studio/src/client/lib/connect-copy.ts, apps/studio/src/client/lib/extra-usage.ts, apps/studio/src/client/lib/failed-load-copy.ts, apps/studio/src/client/lib/parse-platform-api-error.ts, apps/studio/src/client/lib/plan-account-stop.ts, packages/workspace/src/lib/describe-message-error.ts, packages/workspace/system-skills/instrument-guide/troubles.md
import { useChatNote } from "@/client/components/billing/chat-note";
import { MessageError } from "@/client/components/message-error";
import { NetworkStatusIndicator } from "@/client/components/network-status/network-status-pill";
import { settingsTargetOf } from "@/client/components/settings/settings-index";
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
} from "@instrument-org/workspace/client";
import { act, cleanup, fireEvent } from "@testing-library/react";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type ReactElement } from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { failedLoadCopy, NET_ERRORS } from "./failed-load-copy";

/**
 * The part of the product guide skill that says what each note in a chat
 * means: the card a failed reply ends on, the line a stopped one ends on, the
 * note over the reply box, the window's network pill and a page that didn't
 * load, each rendered as the app draws it for a stand-in failure and written
 * to the skill's `troubles.md`, so a reworded note reaches the agent with the
 * change that rewords it.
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
  }: { createdAt?: Date; extraUsage?: { planResetsAt: number } } = {},
) {
  return {
    id: "msg_stopped",
    metadata: {
      aiGatewayModel: {
        name: "<model>",
        params: { provider },
        uri: `model?provider=${provider}`,
      },
      createdAt,
      ...(error && { error }),
      ...(extraUsage && { extraUsage }),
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
      compact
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
  return note?.render({ nudge: 0, openModelPicker: none }) ?? null;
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
  const title = [...root.querySelectorAll("span.font-medium")].find(
    (span) => !span.closest("button") && !span.closest("p"),
  );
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

async function signedOut() {
  return [
    ...(await perSubscription("Subscription signed out", (provider) =>
      seen(card(reply(refused("auth", { statusCode: 401 }), provider))),
    )),
    `- Instrument account signed out, on Instrument's models: ${await seen(card(reply(refused("auth", { statusCode: 401 }), OURS)))}`,
    `- Own key refused: ${await seen(card(reply(refused("auth", { statusCode: 401 }), OWN_KEY)))}`,
    `- No key: ${await seen(card(reply({ kind: "api-key", message: "<the provider's words>" }, OWN_KEY)))}`,
  ];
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
    ...(await perSubscription("No reset time, after 5 hours", (provider) =>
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
    `- Own key's limit: ${await seen(card(reply(refused("usage-limit", { statusCode: 429 }), OWN_KEY)))}`,
    `- Own key's balance: ${await seen(card(reply(refused("unknown", { statusCode: 402 }), OWN_KEY)))}`,
    `- Any of these, once the chat's model is changed to another account's: ${await seen(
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
    `- A reply that failed while offline, which runs again by itself once the computer is back online: ${await seen(card(reply(refused("transient", { message: "fetch failed" }), OWN_KEY)))}`,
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

Read one section, \`sed -n '/^## Usage limits/,/^## /p'\` on this file; the sections are SECTIONS. Each line is a case, then what the person sees: the title in bold, its words, and its buttons in brackets, a button that opens Settings linked to what it opens. A failed reply ends on a card or a line in the chat; a stopped one also puts a note over the reply box, there until the next message. \`<provider>\` is the subscription named in brackets (all three where none are), \`<model>\` the chat's model, \`<tool>\` a tool's name, 3:40 PM the time the limit resets, and example.com the site.
`;

const NOTES = {
  "Signed out":
    "Sign in opens the subscription's sign-in in the browser. The subscription's row in Settings › Providers signs in again too.",
  "Usage limits":
    "A ChatGPT, Claude or Grok subscription's own limit, said by that provider. Usage bought on the provider's site counts at once, so Try again can work before the reset. A later reply on the same account, in any chat, turns the note to Continue. The note says when the limit resets only where the provider said.",
  "Instrument plan":
    "Instrument's own plan, on Instrument's models only. The note's main button is the next step the server sends; the one shown is a stand-in. Change model takes the place of Add a provider once another provider's model is connected.",
  "Model errors":
    "On Instrument's models, as shown here, a card offers Send a report; on a model of the person's own key it has Details with the provider's own words instead, and an unclassified error shows those words under the card's.",
  Offline: "",
  Pages:
    "What a tab shows when a website didn't load, in Chrome's words, headings with their lines. It has Reload and Send feedback, and reloads by itself while it is in view. On a Mac, a page on the local network that macOS refused adds Open Settings for Privacy & Security › Local Network.",
};

describe("the product guide's troubles", () => {
  beforeAll(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    rpc.answers["auth.live.hasToken"] = false;
    rpc.answers["workspace.dismissals.live.list"] = {};
    // Only Auto, which a model Instrument no longer offers switches to.
    rpc.answers["gateway.models.live.list"] = {
      models: [
        {
          name: "Auto",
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
      ["Signed out", await signedOut()],
      ["Usage limits", await usageLimits()],
      ["Instrument plan", await instrumentPlan()],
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
