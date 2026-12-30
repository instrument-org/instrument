import { describe, expect, it } from "vitest";

import { daemonAnswering } from "../../test/helpers/agent-browser-daemon";
import { AGENT_BROWSER_DAEMON_SNAPSHOTS } from "./agent-browser-cli-output.generated";
import { daemonSnapshotText, runInDaemon } from "./agent-browser-daemon";

const SESSION = "ses_direct_line";

const run = (args: string[], signal?: AbortSignal) =>
  runInDaemon({ args, sessionName: SESSION, signal });

describe("daemonSnapshotText", () => {
  // The two are recorded from the installed release, of the same page.
  it.each(AGENT_BROWSER_DAEMON_SNAPSHOTS)(
    "prints snapshot $# as the CLI does",
    ({ answer, printed }) => {
      expect(
        daemonSnapshotText(JSON.parse(answer))?.replaceAll(
          /nonce=\S+/g,
          "nonce=NONCE",
        ),
      ).toBe(printed);
    },
  );

  it("reads no text from a shape it does not know", () => {
    expect(
      daemonSnapshotText({ snapshot: { kind: "patch", tree: "- link" } }),
    ).toBeUndefined();
  });
});

describe("runInDaemon", () => {
  it("sends one of the wrapper's own commands and gives back its answer, however it is cut up", async () => {
    let asked: unknown;
    await daemonAnswering(SESSION, (request, socket) => {
      asked = request;
      const line = Buffer.from(
        `${JSON.stringify({ data: { result: "café" }, success: true })}\n`,
      );
      // Inside the two bytes of the é.
      const middle = line.indexOf("é") + 1;
      socket.write(line.subarray(0, middle), () => {
        setImmediate(() => socket.write(line.subarray(middle)));
      });
    });

    const output = await run(["--json", "eval", "document.title"]);

    expect(asked).toEqual({
      action: "evaluate",
      id: expect.any(String),
      script: "document.title",
    });
    expect(output).toEqual({
      exitCode: 0,
      stderr: "",
      stdout: '{"data":{"result":"café"},"success":true}\n',
    });
  });

  it("leaves a command to the CLI when no daemon is running, or it is the agent's own", async () => {
    expect(await run(["tab", "list", "--json"])).toBeUndefined();

    await daemonAnswering(SESSION, (_request, socket) => {
      socket.write('{"success":true}\n');
    });
    expect(await run(["click", "@e1"])).toBeUndefined();
    expect(await run(["wait", "--load", "load", "--url", "x"])).toBeUndefined();
  });

  it("fails a command the daemon was sent and never answered, which may have run", async () => {
    await daemonAnswering(SESSION, (_request, socket) => {
      socket.destroy();
    });

    expect(await run(["tab", "list", "--json"])).toMatchObject({ exitCode: 1 });
  });

  it("gives the daemon's refusal as the CLI does", async () => {
    await daemonAnswering(SESSION, (_request, socket) => {
      socket.write('{"success":false,"error":"Timed out after 5000ms"}\n');
    });

    expect(await run(["wait", "--load", "domcontentloaded"])).toEqual({
      exitCode: 1,
      stderr: "✗ Timed out after 5000ms\n",
      stdout: "",
    });
  });

  it("stops waiting once the call is canceled", async () => {
    const call = new AbortController();
    await daemonAnswering(SESSION, () => {
      call.abort();
    });

    expect(
      await run(["wait", "--load", "domcontentloaded"], call.signal),
    ).toMatchObject({ exitCode: 1 });
  });
});
