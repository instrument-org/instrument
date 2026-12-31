// A stand-in model for a run: an OpenAI-compatible server on loopback that
// answers each agent turn with the next scripted reply, so a check of what
// the app does with a reply needs no account, no network and no spend.
//
// A request that offers tools is an agent turn and takes the next reply in
// order; one that offers none is a side call (a chat's title, a digest) and
// gets the reply's first words, and so does the app's own ask for what to
// send next, so side calls never use up the script. A
// reply is text, or `{ tool, input }` for one tool call, or
// `{ text, tools: [{ tool, input }] }`. Once the script runs out, every turn
// is answered "Done.".
//
// With `scripts`, a turn whose latest marked message from the person opens
// with `[sb:<name>]` takes its reply from `scripts[name]` instead, picked by
// how many replies the conversation has had since that message, so the same
// script gives the same calls on every run and in every chat at once. Such a
// reply may also set `paceMs`, and `hold`, a name the reply waits on until
// `release(name)`, with `said` the words it says before it waits. Its tool
// calls have ids of their own script and step. A side call whose prompt has a
// marker of `sideScripts` takes its reply from there the same way.

import { createServer } from "node:http";

const MODEL_ID = "studio-drive-stand-in";

function chunk(id, delta, finish = null) {
  return `data: ${JSON.stringify({
    choices: [{ delta, finish_reason: finish, index: 0 }],
    created: Math.floor(Date.now() / 1000),
    id,
    model: MODEL_ID,
    object: "chat.completion.chunk",
  })}\n\n`;
}

/**
 * The SSE body for one reply. `callIdOf` names each tool call by its index.
 * Exported for its test.
 */
export function streamOf(
  reply,
  id = "stand-in",
  callIdOf = (index) => `call_${index}_${Math.random().toString(36).slice(2, 8)}`,
) {
  const parts = [chunk(id, { content: "", role: "assistant" })];
  const shaped =
    typeof reply === "string"
      ? { text: reply, tools: [] }
      : reply.tool
        ? { text: "", tools: [reply] }
        : { text: reply.text ?? "", tools: reply.tools ?? [] };
  // A few words at a time, as a model streams.
  for (const piece of shaped.text.match(/\S+\s*|\s+/g) ?? []) {
    parts.push(chunk(id, { content: piece }));
  }
  shaped.tools.forEach((call, index) => {
    parts.push(
      chunk(id, {
        tool_calls: [
          {
            function: {
              arguments: JSON.stringify(call.input ?? {}),
              name: call.tool,
            },
            id: callIdOf(index),
            index,
            type: "function",
          },
        ],
      }),
    );
  });
  parts.push(chunk(id, {}, shaped.tools.length > 0 ? "tool_calls" : "stop"));
  parts.push(
    `data: ${JSON.stringify({
      choices: [],
      id,
      model: MODEL_ID,
      object: "chat.completion.chunk",
      usage: { completion_tokens: 10, prompt_tokens: 10, total_tokens: 20 },
    })}\n\n`,
  );
  parts.push("data: [DONE]\n\n");
  return parts.join("");
}

/**
 * Starts the server. `close()` ends it; `requests` lists what it was asked,
 * each with `at`, when it arrived in epoch ms.
 * With `paceMs`, a turn's reply arrives a piece at a time that far apart, as
 * a model's does; without, in one write.
 */
export async function startModelStub(replies = [], { paceMs = 0, scripts = {}, sideScripts = {} } = {}) {
  const queue = [...replies];
  const requests = [];
  const holds = new Map();
  const holdOf = (name) => {
    if (!holds.has(name)) {
      let release;
      let reach;
      const released = new Promise((resolve) => {
        release = resolve;
      });
      const reached = new Promise((resolve) => {
        reach = resolve;
      });
      holds.set(name, { reach, reached, release, released });
    }
    return holds.get(name);
  };
  const server = createServer((request, response) => {
    // When the request reached the stand-in, in epoch ms, before its body.
    const at = Date.now();
    let body = "";
    request.on("data", (data) => {
      body += data;
    });
    request.on("end", () => {
      const url = request.url ?? "";
      if (request.method === "GET" && url.endsWith("/models")) {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            data: [{ created: 0, id: MODEL_ID, object: "model", owned_by: "studio-drive" }],
            object: "list",
          }),
        );
        return;
      }
      if (request.method === "POST" && url.endsWith("/chat/completions")) {
        let parsed = {};
        try {
          parsed = JSON.parse(body);
        } catch {
          // Answered all the same.
        }
        const lastText = JSON.stringify([...(parsed.messages ?? [])].reverse().find((message) => message.role === "user")?.content ?? "");
        // The app's own asks of the model (suggestions for what to send
        // next) carry the agent's tools too, and say who they are from.
        const isTurn =
          Array.isArray(parsed.tools) &&
          parsed.tools.length > 0 &&
          !lastText.includes("This message is from Instrument, not the person");
        const lastUser = [...(parsed.messages ?? [])]
          .reverse()
          .find((message) => message.role === "user");
        const scripted = scriptStep(parsed.messages ?? [], isTurn ? scripts : sideScripts);
        // A finished turn's steps are asked about for the line they fold
        // into (`work-summary.ts`), which no reply's words would pass for.
        const reply = scripted
          ? (scripted.reply ?? "Done.")
          : isTurn
            ? (queue.shift() ?? "Done.")
            : lastText.includes("Steps, in order:")
              ? "Did what was asked"
              : sideReply(replies);
        requests.push({
          at,
          kind: isTurn ? "turn" : "side",
          ...(scripted && { script: scripted.name, step: scripted.step }),
          prompt:
            typeof lastUser?.content === "string"
              ? lastUser.content.slice(0, 200)
              : JSON.stringify(lastUser?.content ?? "").slice(0, 200),
          reply,
        });
        const hold = scripted && typeof reply === "object" ? reply.hold : undefined;
        if (parsed.stream !== true) {
          const text = typeof reply === "string" ? reply : (reply.text ?? "");
          const whole = JSON.stringify({
            choices: [{ finish_reason: "stop", index: 0, message: { content: text, role: "assistant" } }],
            id: "stand-in",
            model: MODEL_ID,
            object: "chat.completion",
            usage: { completion_tokens: 10, prompt_tokens: 10, total_tokens: 20 },
          });
          const answer = () => {
            response.writeHead(200, { "content-type": "application/json" });
            response.end(whole);
          };
          if (hold) {
            holdOf(hold).reach();
            void holdOf(hold).released.then(answer);
            return;
          }
          answer();
          return;
        }
        response.writeHead(200, {
          "cache-control": "no-cache",
          "content-type": "text/event-stream",
        });
        const stream = scripted
          ? streamOf(reply, "stand-in", (index) => `call_${scripted.name}_${scripted.step}_${index}`)
          : streamOf(reply);
        const pace = scripted ? (reply.paceMs ?? 0) : isTurn ? paceMs : 0;
        if (hold) {
          if (reply.said) {
            response.write(chunk("stand-in", { content: reply.said, role: "assistant" }));
          }
          holdOf(hold).reach();
          void holdOf(hold).released.then(() => send(response, stream, pace));
          return;
        }
        send(response, stream, pace);
        return;
      }
      response.writeHead(404);
      response.end();
    });
  });
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  return {
    baseURL: `http://127.0.0.1:${port}/v1`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
    modelId: MODEL_ID,
    /** Resolves once a request reaches the reply that waits on `name`. */
    reached: (name) => holdOf(name).reached,
    /** Lets the reply that waits on `name` go, now or once it arrives. */
    release: (name) => holdOf(name).release(),
    requests,
  };
}

/** Writes the SSE body whole, or a piece at a time `pace` ms apart. */
function send(response, stream, pace) {
  if (pace <= 0) {
    response.end(stream);
    return;
  }
  const pieces = stream.split(/(?<=\n\n)/);
  const timer = setInterval(() => {
    const piece = pieces.shift();
    if (piece === undefined || response.destroyed) {
      clearInterval(timer);
      response.end();
      return;
    }
    response.write(piece);
  }, pace);
}

const MARKER = /\[sb:([\w-]+)\]/;

/**
 * The script a turn follows and its step: from the latest message from the
 * person that carries a marker, the number of replies after it. Undefined
 * for a conversation with no marker of a known script.
 */
function scriptStep(messages, scripts) {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.role !== "user") continue;
    const name = textOf(message.content).match(MARKER)?.[1];
    if (name === undefined || !Object.hasOwn(scripts, name)) continue;
    const step = messages.slice(index + 1).filter((each) => each.role === "assistant").length;
    return { name, reply: scripts[name][step], step };
  }
  return undefined;
}

function textOf(content) {
  if (typeof content === "string") return content;
  return Array.isArray(content)
    ? content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("\n")
    : "";
}

/** What a title is made from: the first words of the first reply that has any outside a fence. */
export function sideReply(replies) {
  const said = replies.flatMap((each) =>
    typeof each === "string" ? [each.split("```", 1)[0].trim()] : [],
  );
  const first = said.find((each) => each !== "") ?? "Stand-in";
  return first.split(/\s+/).slice(0, 4).join(" ");
}

/**
 * Adds a stub as an OpenAI-compatible provider named `name`, in place of any
 * earlier one of that name, and makes its model the default. Answers the
 * provider's id and the model's URI. `rpc` calls the app's routes.
 */
export async function registerStub(rpc, { baseURL, modelId }, name) {
  const configs = await rpc("workspace.providerConfig.list", {});
  for (const old of configs.filter((each) => each.displayName === name)) {
    await rpc("workspace.providerConfig.remove", { id: old.id });
  }
  await rpc("workspace.providerConfig.create", {
    config: { apiKey: "stand-in", baseURL, displayName: name, type: "openai-compatible" },
    skipValidation: true,
  });
  const { id } = (await rpc("workspace.providerConfig.list", {})).find((each) => each.displayName === name);
  for (const deadline = Date.now() + 15_000; ; ) {
    const listed = await rpc("workspace.models.list", {});
    const models = Array.isArray(listed) ? listed : listed.models;
    const uri = models.find((each) => {
      const text = String(each.uri);
      return text.includes(modelId) && text.includes(`providerConfigId=${id}`);
    })?.uri;
    if (uri) {
      await rpc("workspace.models.setDefaultModelURI", { modelURI: uri });
      return { id, uri };
    }
    if (Date.now() > deadline) {
      throw new Error(`The stand-in model "${name}" was not listed within 15s.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
