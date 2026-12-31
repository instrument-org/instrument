import { useChatNote } from "@/client/components/billing/chat-note";
import { renderInBrowser } from "@/tests/render-browser";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import { type SessionMessage } from "@instrument-org/workspace/client";
import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";

const uriOn = (id: string) =>
  AIGatewayModelURI.Schema.parse(
    `anthropic/claude-sonnet-5.6?provider=claude-account&providerConfigId=${id}`,
  );

const usage = await vi.hoisted(async () => {
  const { withResolvers } = await import("radashi");
  return { read: withResolvers<unknown>() };
});

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) =>
        ({
          "claudeAccount.live.status": {
            accounts: ["home", "work"].map((id) => ({
              id,
              kind: "signed-in",
              label: `samantha.harborline-${id}@finchmail.example`,
            })),
          },
          "workspace.models.live.claudeUsage": usage.read.promise,
          "notices.live.signedOut": [],
          "workspace.models.live.list": {
            connections: [],
            errors: [],
            models: ["home", "work"].map((id) => ({
              name: "Claude Sonnet 5.6",
              params: { provider: "claude-account", providerConfigId: id },
              uri: uriOn(id),
            })),
          },
          "workspace.providerConfig.live.disabled": [],
        })[route],
    },
  ),
}));

function Note() {
  const note = useChatNote({
    isAgentRunning: false,
    messages: [
      {
        id: "msg_stopped",
        metadata: {
          aiGatewayModel: {
            name: "Claude Sonnet 5.6",
            params: { provider: "claude-account", providerConfigId: "home" },
          },
          createdAt: new Date(),
          error: {
            classification: "usage-limit",
            kind: "api-call",
            message: "Refused",
            name: "AI_APICallError",
            statusCode: 429,
            url: "https://example.com",
          },
          sessionId: "s",
        },
        parts: [],
        role: "assistant",
      },
      // Only what the note reads of a stopped turn.
    ] as unknown as SessionMessage.WithParts[],
    modelURI: uriOn("home"),
  });
  return note?.render({
    nudge: 0,
    openModelPicker: () => {},
    pickModel: () => {},
  });
}

it("keeps the note's height at every width as another account's button arrives, and its buttons inside it", async () => {
  // Every pixel around the width where the buttons go from two rows to one.
  const widths = [
    ...Array.from({ length: 20 }, (_, index) => 330 + index),
    ...Array.from({ length: 40 }, (_, index) => 260 + index * 11),
  ];
  await renderInBrowser(
    <>
      {widths.map((width, index) => (
        <div data-width={width} key={index} style={{ width }}>
          <Note />
        </div>
      ))}
    </>,
  );
  const heights = () =>
    [...document.querySelectorAll("[data-width]")].map(
      (box) => box.getBoundingClientRect().height,
    );
  // Its label is the last of what the note shows before a reading.
  await expect
    .poll(() => page.getByText(/^samantha\.harborline-home@/).all().length)
    .toBe(widths.length);
  await document.fonts.ready;
  const before = heights();
  // Both breaks are among the widths: in one row, and in two.
  expect(new Set(before).size).toBeGreaterThan(1);

  usage.read.resolve({
    reading: {
      readAt: new Date().toISOString(),
      windows: [{ label: "5-hour", used: 18 }],
    },
  });
  await expect
    .poll(() => page.getByRole("button", { name: /^Switch to/ }).all().length)
    .toBe(widths.length);
  expect(heights()).toEqual(before);
  for (const box of document.querySelectorAll("[data-width]")) {
    const edge = box.getBoundingClientRect().right;
    for (const button of box.querySelectorAll("button")) {
      expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(edge);
    }
  }
});
