import "./lib/test-node-env";
import "./lib/define-globals-apply";

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as z from "zod";

import { reportPlaces } from "../evals/utils";
import { createMockAIGatewayModel } from "../src/test/helpers/mock-ai-gateway-model";
import { installForScript } from "./lib/install-for-script";
import { parseScriptArgs } from "./lib/parse-script-args";
import { instrumentAgent } from "../src/agents/instrument";

// The bash tool builds its description from the running workspace (mount paths,
// which commands exist), so the places have to be installed before it is read.
const places = reportPlaces(path.join(os.tmpdir(), "chat-request-dump"));
installForScript(places);

/**
 * The tool half of what the chat's first turn actually sends.
 *
 * A latency or delegation sweep run straight against a provider needs the same
 * request the app builds, and the system half of it can be read off a recorded
 * session while this half only exists at request time. Dumping it once gives
 * those sweeps a fixture instead of a hand-written approximation, which would
 * be measuring a prompt nothing ships.
 */
const { values } = parseScriptArgs(
  "Usage: dump-chat-request.ts [--out <file>]",
  { options: { out: { type: "string" } } },
);

// A tool's description names what the model can read, so these are the words
// sent to one that reads text, pictures and files, as every Claude model does.
const model = createMockAIGatewayModel({
  features: ["inputText", "inputImage", "inputFile", "outputText", "tools"],
});

const tools = await Promise.all(
  Object.values(instrumentAgent.agentTools).map(async (agentTool) => ({
    function: {
      description:
        typeof agentTool.description === "function"
          ? await agentTool.description({
              model,
              chatId: undefined as never,
            })
          : agentTool.description,
      name: agentTool.name,
      parameters: z.toJSONSchema(agentTool.inputSchema, { io: "input" }),
    },
    type: "function" as const,
  })),
);

const payload = { agent: instrumentAgent.name, tools };
const text = `${JSON.stringify(payload, null, 2)}\n`;
if (values.out) {
  fs.writeFileSync(values.out, text);
  process.stderr.write(
    `Wrote ${tools.length} tool definitions to ${values.out}\n`,
  );
} else {
  process.stdout.write(text);
}
