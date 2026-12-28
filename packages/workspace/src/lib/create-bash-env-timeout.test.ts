import { noop } from "radashi";
import { expect, it } from "vitest";

import { ChatIdSchema } from "../schemas/chat-id";
import { StoreId } from "../schemas/store-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { createBashEnv } from "./create-bash-env";
import { withShellOutputSink } from "./shell-commands/output-sink";

it("ends a program that will not exit at its timeout, and keeps what the command printed", async () => {
  const { chatId, services } = createMockChatConfig(
    ChatIdSchema.parse("shell-timeout"),
    { model: createMockAIGatewayModel() },
  );
  const bash = await createBashEnv({
    chatId,
    services,
    sessionId: StoreId.newSessionId(),
  });

  // Sent to a sink, as the bash tool runs a command, a program leads a
  // process group of its own, which is killed a second after it is asked.
  const result = await withShellOutputSink(noop, () =>
    bash.exec(
      `echo before; timeout 0.5 node -e 'process.on("SIGTERM", () => {}); setInterval(() => fs.appendFileSync("beats", "."), 50)'; echo "exit $?"; before=$(wc -c < beats); sleep 0.3; [ "$before" = "$(wc -c < beats)" ] && echo "ended"`,
    ),
  );

  expect(result).toMatchObject({
    stdout: "before\nexit 124\nended\n",
    stderr: "",
  });
});
