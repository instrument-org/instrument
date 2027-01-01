import assert from "node:assert/strict";
import { test } from "node:test";

import { sideReply, startModelStub } from "./model-stub.mjs";

test("a side call is answered with a reply's words and none of its fences", () => {
  const card = "```message\nto: Dana\n```";
  assert.equal(sideReply([`Here it is.\n\n${card}`]), "Here it is.");
  assert.equal(sideReply([card, "The draft is ready to send"]), "The draft is ready");
});

test("an agent turn takes the next reply, a side call does not", async () => {
  const stub = await startModelStub(["Hello there friend", { tool: "bash", input: { command: "ls" } }]);
  try {
    const models = await (await fetch(`${stub.baseURL}/models`)).json();
    assert.equal(models.data[0].id, stub.modelId);
    const ask = (tools, content = "hi") =>
      fetch(`${stub.baseURL}/chat/completions`, {
        body: JSON.stringify({ messages: [{ content, role: "user" }], stream: true, tools }),
        method: "POST",
      }).then((response) => response.text());
    const side = await ask([]);
    assert.match(side, /"content":"Hello /);
    assert.match(await ask([], "Steps, in order:\n- Ran a command"), /"content":"Did /);
    const first = await ask([{ function: { name: "bash" }, type: "function" }]);
    assert.match(first, /"content":"friend"/);
    assert.match(first, /"finish_reason":"stop"/);
    const second = await ask([{ function: { name: "bash" }, type: "function" }]);
    assert.match(second, /"name":"bash"/);
    assert.match(second, /"finish_reason":"tool_calls"/);
    assert.deepEqual(stub.requests.map((each) => each.kind), ["side", "side", "turn", "turn"]);
  } finally {
    await stub.close();
  }
});

test("a marked conversation follows its script by how many replies it has had, and a held reply waits", async () => {
  const stub = await startModelStub([], {
    scripts: {
      shell: [{ tools: [{ input: { command: "ls" }, tool: "bash" }] }, { hold: "last", text: "Listed." }],
    },
  });
  try {
    const tools = [{ function: { name: "bash" }, type: "function" }];
    const ask = (messages) =>
      fetch(`${stub.baseURL}/chat/completions`, {
        body: JSON.stringify({ messages, stream: true, tools }),
        method: "POST",
      }).then((response) => response.text());
    const opening = [{ content: "[sb:shell] List the folder.", role: "user" }];
    const first = await ask(opening);
    assert.match(first, /"id":"call_shell_0_0"/);
    const second = ask([
      ...opening,
      { content: null, role: "assistant", tool_calls: [] },
      { content: "a.txt", role: "tool" },
    ]);
    await Promise.race([
      stub.reached("last"),
      new Promise((_, reject) => setTimeout(() => reject(new Error("The held reply was never reached.")), 2000)),
    ]);
    let answered = false;
    void second.then(() => {
      answered = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(answered, false);
    stub.release("last");
    assert.match(await second, /"content":"Listed\."/);
    assert.deepEqual(
      stub.requests.map(({ script, step }) => ({ script, step })),
      [
        { script: "shell", step: 0 },
        { script: "shell", step: 1 },
      ],
    );
  } finally {
    await stub.close();
  }
});
