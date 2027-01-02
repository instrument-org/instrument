import { renderWithProviders } from "@/tests/render";
import { OUR_MODELS } from "@instrument-org/shared";
import {
  ChatIdSchema,
  RESTARTED_TOOL_CALL_ERROR_TEXT,
  type SessionMessage,
} from "@instrument-org/workspace/client";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../atoms/settings-modal", () => ({ openSettings: vi.fn() }));

const openReportDialog = vi.hoisted(() => vi.fn());
vi.mock("../atoms/report-dialog", () => ({ openReportDialog }));

const openExternalLink = vi.hoisted(() => vi.fn(() => Promise.resolve()));

const signInAgain = vi.hoisted(() => vi.fn());
const waitingIn = vi.hoisted(() => ({
  current: undefined as "app" | "external" | undefined,
}));
vi.mock("./window/use-plan-connect", () => ({
  usePlanConnect: () => ({
    canSignInHere: false,
    cancel: vi.fn(),
    start: signInAgain,
    waitingIn: () => waitingIn.current,
  }),
}));

import { manageProviderModalAtom } from "@/client/atoms/manage-provider-modal";
import { getDefaultStore } from "jotai";

import { MessageError } from "./message-error";
import { TooltipProvider } from "./ui/tooltip";

type MessageErrorData = NonNullable<
  SessionMessage.Assistant["metadata"]["error"]
>;

const network = vi.hoisted(() => ({ status: "online" }));
vi.mock("@/client/hooks/use-network-status", () => ({
  useNetworkStatus: () => ({ status: network.status }),
}));

const chat = vi.hoisted(() => ({ status: "failed" }));
vi.mock("./window/chat-list-query", () => ({
  chatListOptions: () => ({
    queryFn: () =>
      Promise.resolve([{ id: "2026-10-29-model-error", status: chat.status }]),
    queryKey: ["chats"],
  }),
}));

const SAVED_KEY = vi.hoisted(() => ({
  id: "saved-key",
  maskedApiKey: "sk-…3kQ9",
  type: "openrouter",
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    auth: {
      live: {
        hasToken: {
          experimental_liveOptions: () => ({
            queryFn: () => Promise.resolve(true),
            queryKey: ["auth", "hasToken"],
          }),
        },
      },
    },
    workspace: {
      providerConfig: {
        live: {
          list: {
            experimental_liveOptions: () => ({
              queryFn: () => Promise.resolve([SAVED_KEY]),
              queryKey: ["providerConfig"],
            }),
          },
        },
      },
      models: {
        live: {
          list: {
            experimental_liveOptions: () => ({
              queryFn: () =>
                Promise.resolve({
                  connections: [
                    {
                      billingURL: "https://openrouter.ai/settings/credits",
                      id: SAVED_KEY.id,
                      name: "OpenRouter",
                      type: "openrouter",
                    },
                  ],
                  models: [
                    {
                      uri: "auto?provider=instrument",
                      providerId: OUR_MODELS.text.id,
                      name: "Auto",
                    },
                  ],
                }),
              queryKey: ["gateway", "models"],
            }),
          },
        },
      },
    },
    utils: {
      browserOpenTarget: {
        queryOptions: () => ({
          queryFn: () => Promise.resolve({ appName: "Safari" }),
          queryKey: ["browser"],
        }),
      },
      openExternalLink: {
        mutationOptions: (options: object) => ({
          mutationFn: openExternalLink,
          ...options,
        }),
      },
    },
  }),
}));

// Recorded from a task that hit this. Every clause of it is the problem: it
// names an upstream model the user never chose, and it offers a remedy on a
// vendor dashboard the user has no account on.
const UPSTREAM_THROTTLE_TEXT =
  '{"code":429,"message":"openai/gpt-5.6-luna is temporarily rate-limited upstream. Please retry shortly, or add your own key to accumulate your rate limits: https://openrouter.ai/settings/integrations","metadata":{"error_type":"rate_limit_exceeded"}}';

// The provider decides two separate things: whether a body reads as one of our
// own platform errors, and whose account the provider's message is about.
// `null` stands for a message that recorded no model at all, which must not be
// mistaken for the user's own key.
function messageWithError(error: MessageErrorData, provider: null | string) {
  return {
    id: "msg_test",
    metadata: {
      aiGatewayModel:
        provider === null
          ? undefined
          : {
              name: "Test Model",
              params: { provider },
              providerName: provider === "openai" ? "OpenAI" : undefined,
            },
      createdAt: new Date(),
      error,
      sessionId: "ses_test",
    },
    role: "assistant",
  } as unknown as SessionMessage.Assistant;
}

function openDetails() {
  fireEvent.click(screen.getByRole("button", { name: /details/i }));
}

function renderError({
  canChooseModel = true,
  canRunAgain = true,
  draws,
  isAgentRunning = false,
  error = {
    classification: "rate-limit",
    kind: "unknown",
    message: UPSTREAM_THROTTLE_TEXT,
  },
  isLastMessage = true,
  isLatestAttempt,
  provider = OUR_MODELS.providerType,
  onChooseModel = vi.fn(),
  onModelChange = vi.fn(),
}: {
  canChooseModel?: boolean;
  canRunAgain?: boolean;
  draws?: "card" | "cut-off" | "nothing" | "online-retry";
  error?: MessageErrorData;
  isAgentRunning?: boolean;
  isLastMessage?: boolean;
  isLatestAttempt?: boolean;
  provider?: null | string;
  onChooseModel?: () => void;
  onModelChange?: (uri: string) => void;
}) {
  return renderWithProviders(
    <TooltipProvider>
      <MessageError
        chatId={ChatIdSchema.parse("2026-10-29-model-error")}
        draws={draws}
        isAgentRunning={isAgentRunning}
        isLastMessage={isLastMessage}
        isLatestAttempt={isLatestAttempt}
        message={messageWithError(error, provider)}
        onChooseModel={canChooseModel ? onChooseModel : undefined}
        onModelChange={onModelChange}
        onRunAgain={canRunAgain ? vi.fn() : undefined}
      />
    </TooltipProvider>,
  );
}

describe("MessageError", () => {
  it("keeps its ways forward in place, out of reach, once one is pressed", () => {
    const message = messageWithError(
      {
        classification: "rate-limit",
        kind: "unknown",
        message: UPSTREAM_THROTTLE_TEXT,
      },
      OUR_MODELS.providerType,
    );
    const card = (isAgentRunning: boolean) => (
      <TooltipProvider>
        <MessageError
          chatId={ChatIdSchema.parse("2026-10-29-model-error")}
          isAgentRunning={isAgentRunning}
          isLastMessage
          message={message}
          onRunAgain={vi.fn()}
        />
      </TooltipProvider>
    );
    const { rerender } = renderWithProviders(card(true));
    expect(screen.queryByText("Try again")).toBeNull();
    rerender(card(false));
    expect(screen.getByText("Try again").closest("[inert]")).toBeNull();
    rerender(card(true));
    expect(screen.getByText("Try again").closest("[inert]")).not.toBeNull();
  });

  it("says what stopped a turn the app itself failed to start", () => {
    const message = messageWithError(
      {
        classification: "unknown",
        kind: "unknown",
        message: "The chat has no model chosen",
      },
      null,
    );
    message.metadata.synthetic = true;
    renderWithProviders(
      <TooltipProvider>
        <MessageError
          chatId={ChatIdSchema.parse("2026-10-29-model-error")}
          isAgentRunning={false}
          isLastMessage
          message={message}
          onChooseModel={vi.fn()}
          onRunAgain={vi.fn()}
        />
      </TooltipProvider>,
    );

    expect(screen.getByText("Couldn’t continue")).not.toBeNull();
    expect(screen.getByText("The chat has no model chosen.")).not.toBeNull();
  });

  it.each([
    {
      expected: "Instrument closed before this reply finished.",
      restarted: false,
    },
    {
      expected: "Instrument ran into a problem before this reply finished.",
      restarted: true,
    },
  ])(
    "says $expected on a reply cut off with restarted $restarted",
    ({ expected, restarted }) => {
      renderError({
        draws: "cut-off",
        error: {
          appClosed: true,
          kind: "aborted",
          message: "Aborted",
          reason: "unknown",
          ...(restarted && { restarted: true }),
        },
      });

      expect(screen.getByText(expected)).not.toBeNull();
    },
  );

  it("says chats restarted on a reply whose call a restart cut off", () => {
    const message = {
      id: "msg_test",
      metadata: { createdAt: new Date(), sessionId: "ses_test" },
      parts: [
        {
          errorText: RESTARTED_TOOL_CALL_ERROR_TEXT,
          input: { command: "sleep 90" },
          state: "output-error",
          toolCallId: "call_1",
          type: "tool-bash",
        },
      ],
      role: "assistant",
    } as unknown as SessionMessage.Assistant;
    renderWithProviders(
      <TooltipProvider>
        <MessageError
          chatId={ChatIdSchema.parse("2026-10-29-model-error")}
          draws="cut-off"
          isAgentRunning={false}
          isLastMessage
          message={message}
          onRunAgain={vi.fn()}
        />
      </TooltipProvider>,
    );

    expect(
      screen.getByText(
        "Instrument ran into a problem before this reply finished.",
      ),
    ).not.toBeNull();
  });

  it("keeps the provider's own text out of the transcript", () => {
    const { container } = renderError({});

    expect(container.textContent).not.toContain("openrouter");
    expect(container.textContent).not.toContain("gpt-5.6-luna");
    expect(screen.getByText("Try again in a moment.")).not.toBeNull();
  });

  it("shows the provider's text on the user's own key", () => {
    // Their account, their limit: the provider's message names the tier and
    // the reset, and both are things they can go and fix.
    const { container } = renderError({
      error: {
        classification: "rate-limit",
        kind: "api-call",
        message: "Rate limit reached for gpt-5.2 in organization org-abc",
        name: "AI_APICallError",
        responseBody: JSON.stringify({
          error: {
            code: "rate_limit_exceeded",
            message:
              "Rate limit reached for gpt-5.2 in organization org-abc on tokens per min. Limit: 30000, Used: 30000. Please try again in 2s.",
          },
        }),
        statusCode: 429,
        url: "https://api.openai.com/v1/chat/completions",
      },
      provider: "openai",
    });
    // Behind Details, so the card leads with what to do about it.
    expect(container.textContent).not.toContain("Limit: 30000");
    openDetails();

    expect(container.textContent).toContain("Limit: 30000");
    expect(container.textContent).toContain("organization org-abc");
    // Ours still comes first, because it is the sentence that says what to do.
    expect(container.textContent).toContain("Try again in a moment.");
  });

  it("treats a turn with no recorded provider as ours", () => {
    const { container } = renderError({ provider: null });

    expect(screen.queryByRole("button", { name: /details/i })).toBeNull();
    expect(container.textContent).not.toContain("openrouter");
  });

  it("offers a way forward on a throttle from our own gateway", () => {
    // This body parses as a platform error, which used to suppress the footer
    // and leave the card with no control on it at all.
    renderError({
      error: {
        classification: "rate-limit",
        kind: "api-call",
        message: "Too many requests. Please try again shortly.",
        name: "AI_APICallError",
        responseBody: JSON.stringify({
          error: {
            code: "rate-limit-exceeded",
            message: "Too many requests. Please try again shortly.",
            retryable: true,
          },
        }),
        statusCode: 429,
        url: "https://example.com/gateway/openrouter/v1/chat/completions",
      },
    });

    expect(screen.getByRole("button", { name: "Try again" })).not.toBeNull();
  });

  // The gateway's own sentence is written for its logs, so a refused model
  // reads as ours, naming the model the turn ran on.
  it.each([
    ["model-not-allowed", "Your plan doesn’t include Test Model."],
    ["model-not-found", "Instrument doesn’t offer Test Model anymore."],
    ["no-model-requested", "This chat doesn’t have a model chosen."],
  ])("says what a %s refusal means", (code, sentence) => {
    const { container } = renderError({
      error: {
        kind: "api-call",
        message: "Forbidden",
        name: "AI_APICallError",
        responseBody: JSON.stringify({
          error: { code, message: "The requested model is not allowed." },
        }),
        statusCode: 403,
        url: "http://localhost/ai-gateway/providers/instrument/responses",
      },
    });

    expect(screen.getByText("Test Model isn’t available")).not.toBeNull();
    expect(screen.getByText(sentence)).not.toBeNull();
    expect(container.textContent).not.toContain("requested model");
  });

  // The way forward is the note over the reply box (`PlanAccountNote`), so
  // the transcript keeps one plain line naming the plan.
  it.each([
    {
      error: {
        classification: "usage-limit",
        kind: "api-call",
        message:
          "The ChatGPT user has reached their Subscription Sharing usage limit.",
        name: "AI_APICallError",
        statusCode: 400,
        url: "http://localhost/ai-gateway/providers/chatgpt-account/responses",
      },
      line: "Stopped: ChatGPT usage limit reached.",
      provider: "chatgpt-account",
    },
    {
      error: {
        classification: "usage-limit",
        kind: "api-call",
        message: "You’ve hit your limit",
        name: "AI_APICallError",
        statusCode: 429,
        url: "claude-account://",
      },
      line: "Stopped: Claude usage limit reached.",
      provider: "claude-account",
    },
  ] satisfies {
    error: MessageErrorData;
    line: string;
    provider: string;
  }[])(
    "ends a turn $provider's plan stopped on one line",
    ({ error, line, provider }) => {
      renderError({ error, provider });

      expect(screen.getByText(line)).not.toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
    },
  );

  it("ends a Grok turn the account has no plan for on one line", () => {
    renderError({
      error: {
        classification: "auth",
        kind: "api-call",
        message: "refused",
        name: "AI_APICallError",
        statusCode: 429,
        url: "http://localhost/ai-gateway/providers/grok-1/responses",
      },
      provider: "grok-account",
    });

    expect(
      screen.getByText("Stopped: this Grok account needs a paid plan."),
    ).not.toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("has only Cancel and the sign-in, off, while one waits", () => {
    waitingIn.current = "external";
    renderError({
      error: {
        classification: "auth",
        kind: "api-call",
        message: "refused",
        name: "AI_APICallError",
        statusCode: 401,
        url: "http://localhost/ai-gateway/providers/grok-1/responses",
      },
      onChooseModel: vi.fn(),
      provider: "grok-account",
    });
    waitingIn.current = undefined;

    expect(screen.getByText(/^Finish signing in with/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Change model" })).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Sign in" }).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("starts the account's own sign-in from a signed-out turn", () => {
    renderError({
      error: {
        classification: "auth",
        kind: "api-call",
        message: "refused",
        name: "AI_APICallError",
        statusCode: 401,
        url: "http://localhost/ai-gateway/providers/grok-1/responses",
      },
      provider: "grok-account",
    });

    expect(screen.getByText("Signed out of Grok")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Send a report" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(signInAgain).toHaveBeenCalledWith("grok", {
      accountId: undefined,
      where: "external",
    });
  });

  it("never says signed out for a ChatGPT plan that can't be used here", () => {
    renderError({
      error: {
        classification: "auth",
        kind: "api-call",
        message: "refused",
        name: "AI_APICallError",
        responseBody: JSON.stringify({
          error: { code: "chatpass_v2_scope_not_authorized" },
        }),
        statusCode: 403,
        url: "http://localhost/ai-gateway/providers/chatgpt-1/responses",
      },
      provider: "chatgpt-account",
    });

    expect(screen.queryByText("Signed out of ChatGPT")).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
  });

  it("opens the system's storage settings for a full disk, and takes no report", async () => {
    renderError({ error: { kind: "disk-full", message: "ENOSPC" } });

    expect(screen.queryByRole("button", { name: "Send a report" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Manage Storage" }));
    await vi.waitFor(() => {
      expect(openExternalLink).toHaveBeenCalledWith(
        { url: "x-apple.systempreferences:com.apple.settings.Storage" },
        expect.anything(),
      );
    });
  });

  it("sends a report with the chat and what the provider said", () => {
    renderError({
      error: {
        classification: "unknown",
        kind: "api-call",
        message: "Internal Server Error",
        name: "AI_APICallError",
        responseBody: '{"error":{"message":"upstream exploded"}}',
        statusCode: 500,
        url: "http://localhost/ai-gateway/providers/instrument/responses",
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "Send a report" }));
    expect(openReportDialog.mock.calls[0]?.[0]).toMatchInlineSnapshot(`
      {
        "chatId": "2026-10-29-model-error",
        "kind": "feedback",
        "onSent": [Function],
        "surface": "model-error",
        "tag": "bug",
        "writeup": {
          "text": "Error: Internal Server Error
      Model: Test Model
      Status: 500
      Request: http://localhost/ai-gateway/providers/instrument/responses

      {
        "error": {
          "message": "upstream exploded"
        }
      }",
          "title": "Something went wrong: Internal Server Error",
        },
      }
    `);
  });

  // A saved key's own account: its balance never resets by itself, and a 402
  // is billing, not the key, so both read beside the provider's own line.
  it.each([
    {
      error: {
        classification: "usage-limit",
        kind: "api-call",
        message: "You have no credits remaining.",
        name: "AI_APICallError",
        responseBody: JSON.stringify({
          error: {
            code: "credit_balance_exhausted",
            message: "You have no credits remaining.",
            type: "insufficient_quota",
          },
        }),
        statusCode: 429,
        url: "http://localhost/ai-gateway/providers/k1/responses",
      },
      line: "You have no credits remaining.",
      summary: "Your OpenAI key is out of credits",
    },
    {
      error: {
        classification: "auth",
        kind: "api-call",
        message:
          "Payment required to access this resource. Visit your billing tab.",
        name: "AI_APICallError",
        responseBody: JSON.stringify({
          code: "payment_required",
          message:
            "Payment required to access this resource. Visit your billing tab.",
          type: "payment_required_error",
        }),
        statusCode: 402,
        url: "http://localhost/ai-gateway/providers/k1/chat/completions",
      },
      line: "Payment required to access this resource. Visit your billing tab.",
      summary: "Payment required",
    },
  ] satisfies { error: MessageErrorData; line: string; summary: string }[])(
    "reads a saved key's $summary as its account's",
    ({ error, line, summary }) => {
      const { container } = renderError({ error, provider: "openai" });

      expect(screen.getByText(summary)).not.toBeNull();
      expect(container.textContent).toContain(line);
      expect(container.textContent).not.toContain("resets");
      expect(container.textContent).not.toContain("rejected");
    },
  );

  it("replaces the saved key a provider refused, and leads to Settings once it is gone", async () => {
    const refused = (providerConfigId: string) => {
      const message = messageWithError(
        {
          classification: "auth",
          kind: "api-call",
          message: "Refused",
          name: "AI_APICallError",
          statusCode: 401,
          url: "http://localhost/ai-gateway/providers/openrouter/responses",
        },
        null,
      );
      message.metadata.aiGatewayModel = {
        name: "Test Model",
        params: { provider: "openrouter", providerConfigId },
      } as SessionMessage.Assistant["metadata"]["aiGatewayModel"];
      return renderWithProviders(
        <TooltipProvider>
          <MessageError
            chatId={ChatIdSchema.parse("2026-10-29-model-error")}
            isAgentRunning={false}
            isLastMessage
            message={message}
          />
        </TooltipProvider>,
      );
    };
    const { unmount } = refused(SAVED_KEY.id);
    fireEvent.click(await screen.findByRole("button", { name: "Replace key" }));
    expect(getDefaultStore().get(manageProviderModalAtom)).toEqual({
      config: SAVED_KEY,
      replacesKey: true,
    });
    unmount();

    refused("removed-key");
    expect(
      await screen.findByRole("button", { name: "Edit AI providers" }),
    ).not.toBeNull();
  });

  it("leads a key's billing problem to its provider's billing page, never to a new key", async () => {
    const unpaid = (providerConfigId: string) => {
      const message = messageWithError(
        {
          classification: "auth",
          kind: "api-call",
          message: "Payment required",
          name: "AI_APICallError",
          statusCode: 402,
          url: "http://localhost/ai-gateway/providers/openrouter/responses",
        },
        null,
      );
      message.metadata.aiGatewayModel = {
        name: "Test Model",
        params: { provider: "openrouter", providerConfigId },
      } as SessionMessage.Assistant["metadata"]["aiGatewayModel"];
      return renderWithProviders(
        <TooltipProvider>
          <MessageError
            chatId={ChatIdSchema.parse("2026-10-29-model-error")}
            isAgentRunning={false}
            isLastMessage
            message={message}
            onChooseModel={vi.fn()}
            onRunAgain={vi.fn()}
          />
        </TooltipProvider>,
      );
    };
    const labels = () =>
      screen.getAllByRole("button").map((button) => button.textContent);

    const { unmount } = unpaid(SAVED_KEY.id);
    fireEvent.click(
      await screen.findByRole("button", { name: "View balance" }),
    );
    await vi.waitFor(() => {
      expect(openExternalLink).toHaveBeenCalledWith(
        { url: "https://openrouter.ai/settings/credits" },
        expect.anything(),
      );
    });
    expect(labels()).toEqual([
      "Details",
      "Try again",
      "View balance",
      "Change model",
    ]);
    unmount();

    // A key since removed, or one sent to another server, has no page to open.
    unpaid("removed-key");
    expect(labels()).toEqual([
      "Details",
      "Edit AI providers",
      "Try again",
      "Change model",
    ]);
  });

  describe("Change model", () => {
    const apiCall = (
      classification: Extract<
        MessageErrorData,
        { kind: "api-call" }
      >["classification"],
    ): MessageErrorData => ({
      classification,
      kind: "api-call",
      message: "Refused",
      name: "AI_APICallError",
      statusCode: 400,
      url: "http://localhost/ai-gateway/providers/openrouter/responses",
    });
    const buttonsFor = (error: MessageErrorData, provider = "openrouter") => {
      const { unmount } = renderError({ error, provider });
      const labels = screen
        .queryAllByRole("button")
        .map((button) => button.textContent)
        .filter((label) => label !== "Details" && label !== "Send a report");
      unmount();
      return labels.join(", ");
    };

    it("is offered where another model might get past the error", () => {
      expect(
        Object.fromEntries(
          (
            [
              [
                "unknown",
                { classification: "unknown", kind: "unknown", message: "?" },
              ],
              ["unclassified", apiCall(undefined)],
              ["transient", apiCall("transient")],
              ["rate limit", apiCall("rate-limit")],
              ["auth", apiCall("auth")],
              ["usage limit", apiCall("usage-limit")],
              ["context overflow", apiCall("context-overflow")],
              ["unsendable content", apiCall("unsendable-content")],
              ["content policy", apiCall("content-policy")],
              ["api key", { kind: "api-key", message: "No key" }],
              ["repetition", { kind: "repetition", message: "Looping" }],
              [
                "timeout",
                { kind: "aborted", message: "Timed out", reason: "timeout" },
              ],
              ["disk full", { kind: "disk-full", message: "ENOSPC" }],
              [
                "stopped",
                { kind: "aborted", message: "Stopped", reason: "manual" },
              ],
            ] satisfies [string, MessageErrorData][]
          ).map(([name, error]) => [name, buttonsFor(error)]),
        ),
      ).toMatchInlineSnapshot(`
        {
          "api key": "Change model, Try again, Edit AI providers",
          "auth": "Change model, Try again, Edit AI providers",
          "content policy": "Try again, Change model",
          "context overflow": "Change model, Try again",
          "disk full": "Try again, Manage Storage",
          "rate limit": "Change model, Try again",
          "repetition": "Change model, Try again",
          "stopped": "Try again",
          "timeout": "Change model, Try again",
          "transient": "Change model, Try again",
          "unclassified": "Change model, Try again",
          "unknown": "Change model, Try again",
          "unsendable content": "Change model, Try again",
          "usage limit": "Edit AI providers, Try again, Change model",
        }
      `);
    });

    it("gives way to the switch a refused model of ours offers", async () => {
      renderError({
        error: {
          kind: "api-call",
          message: "Forbidden",
          name: "AI_APICallError",
          responseBody: JSON.stringify({
            error: { code: "model-not-found", message: "Not found." },
          }),
          statusCode: 404,
          url: "http://localhost/ai-gateway/providers/instrument/responses",
        },
      });

      expect(
        await screen.findByRole("button", { name: "Switch to Auto" }),
      ).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Change model" })).toBeNull();
    });

    it("is left off where nothing opens the picker", () => {
      renderError({ canChooseModel: false, error: apiCall("transient") });

      expect(screen.queryByRole("button", { name: "Change model" })).toBeNull();
    });

    it("opens the picker", () => {
      const onChooseModel = vi.fn();
      renderError({ error: apiCall("transient"), onChooseModel });

      fireEvent.click(screen.getByRole("button", { name: "Change model" }));
      expect(onChooseModel).toHaveBeenCalledOnce();
    });
  });

  it("says nothing about a throttle the session already got past", () => {
    const { container } = renderError({
      draws: "online-retry",
      isLastMessage: false,
    });

    expect(container.innerHTML).toBe("");
  });

  describe("a turn stopped for want of a connection", () => {
    const NEVER_CONNECTED: MessageErrorData = {
      classification: "transient",
      kind: "api-call",
      message: "fetch failed",
      name: "AI_APICallError",
      responseBody:
        '{"error":{"message":"fetch failed","type":"gateway_error"}}',
      statusCode: 500,
      url: "https://example.com/v1/chat/completions",
    };
    afterEach(() => {
      network.status = "online";
      chat.status = "failed";
    });

    it("says so while offline, with nothing to press", () => {
      network.status = "offline";
      renderError({ error: NEVER_CONNECTED, provider: "openrouter" });
      expect(
        screen.getByText(
          "You’re offline. Instrument will try again when you’re back online.",
        ),
      ).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
      expect(
        screen.queryByRole("button", { name: "Send a report" }),
      ).toBeNull();
    });

    it("keeps saying so while the next attempt hasn't said anything yet", () => {
      network.status = "offline";
      renderError({
        error: NEVER_CONNECTED,
        isAgentRunning: true,
        isLastMessage: false,
        isLatestAttempt: true,
        provider: "openrouter",
      });
      expect(screen.getByText(/You’re offline/)).toBeTruthy();
      // The running turn tries by itself, and wouldn't hear a press.
      expect(screen.queryByRole("button", { name: "Try now" })).toBeNull();
    });

    it("gives way once a later attempt has said something", () => {
      network.status = "offline";
      const { container } = renderError({
        draws: "online-retry",
        error: NEVER_CONNECTED,
        isAgentRunning: true,
        isLastMessage: false,
        isLatestAttempt: false,
        provider: "openrouter",
      });
      expect(container.textContent).toBe("");
    });

    it("promises nothing once the person has stopped the chat", async () => {
      network.status = "offline";
      chat.status = "stopped";
      renderError({ error: NEVER_CONNECTED, provider: "openrouter" });
      expect(
        await screen.findByRole("button", { name: "Try again" }),
      ).toBeTruthy();
      expect(screen.queryByText(/You’re offline/)).toBeNull();
    });

    it("promises nothing where there's no way to run it again", () => {
      network.status = "offline";
      renderError({
        canRunAgain: false,
        error: NEVER_CONNECTED,
        provider: "openrouter",
      });
      expect(screen.queryByText(/You’re offline/)).toBeNull();
      expect(screen.getByText("Couldn’t connect")).toBeTruthy();
    });

    it("offers to try again while online, naming the connection", () => {
      renderError({ error: NEVER_CONNECTED, provider: "openrouter" });
      expect(screen.getByText("Couldn’t connect")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
      expect(screen.queryByText(/Provider problem/)).toBeNull();
    });

    it("keeps a refusal's own card while offline", () => {
      network.status = "offline";
      renderError({
        error: {
          classification: "auth",
          kind: "api-call",
          message: "Unauthorized",
          name: "AI_APICallError",
          statusCode: 401,
          url: "https://example.com/v1/chat/completions",
        },
        provider: "openrouter",
      });
      expect(screen.queryByText(/You’re offline/)).toBeNull();
    });
  });

  describe("our platform's refusals for the plan", () => {
    const refusal = (body: object, statusCode: number): MessageErrorData => ({
      classification: "usage-limit",
      kind: "api-call",
      message: "Refused",
      name: "AI_APICallError",
      responseBody: JSON.stringify({ error: body }),
      statusCode,
      url: "http://localhost/gateway/openrouter/v1/chat/completions",
    });

    // The way forward is the notice over the reply box, so the transcript
    // keeps one plain line and no card, buttons, or retry.
    it.each([
      {
        body: { code: "subscription-required", reason: "trial-ended" },
        line: "Stopped: your free trial has ended.",
        statusCode: 402,
      },
      {
        body: { code: "usage-limit-exceeded", window: "5h" },
        line: "Stopped: usage limit reached.",
        statusCode: 429,
      },
    ])(
      "ends the turn on one line for $body.code",
      ({ body, line, statusCode }) => {
        renderError({ error: refusal(body, statusCode) });

        expect(screen.getByText(line)).not.toBeNull();
        expect(screen.queryByRole("alert")).toBeNull();
        expect(screen.queryByRole("button")).toBeNull();
      },
    );

    it("keeps the line once the chat has moved on", () => {
      renderError({
        error: refusal(
          { code: "subscription-required", reason: "no-plan" },
          402,
        ),
        isLastMessage: false,
      });

      expect(
        screen.getByText("Stopped: you need an Instrument plan."),
      ).not.toBeNull();
    });

    it("says nothing about a wait the turn got past", () => {
      const { container } = renderError({
        draws: "nothing",
        error: refusal({ code: "concurrency-limit" }, 429),
        isLastMessage: false,
      });

      expect(container.innerHTML).toBe("");
    });
  });
});
