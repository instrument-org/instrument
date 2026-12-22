// The scenarios of the same-behavior check: what each one's prompt says,
// the scripted model's replies to it, and what the driver does around the
// turn. Plain data with no workspace imports, so a studio-drive script run by
// plain node loads it as the headless run does.

import type { StubReply } from "../../../../.agents/skills/studio-chrome-devtools/scripts/drive/model-stub.mjs";

/** What a run serves and makes up for the scenarios to name. */
export interface ScenarioPlaces {
  /** A loopback page with a button, for the browser. */
  buttonPage: string;
  /** A loopback page of about 3 MB, for `web_fetch`. */
  largePage: string;
  /** A folder outside every folder the chat may open, for a permission card. */
  outsideFolder: string;
}

export interface Scenario {
  /** The driver answers the chat's permission cards with this. */
  answerAsks?: "allowed";
  /** Asked of the workspace before the prompt is sent. */
  before?: "createProject";
  /**
   * Crashes the workspace's host once the turn's background job has started
   * and its next `bash` call is running (Studio's `debug.host.crash`), then
   * sends this prompt in the same chat.
   * Where the crash is refused (the Workspace Process flag off), the chat is
   * stopped there instead, as the run without a crash to hold it against.
   * Its records differ between the two by design, so its snapshot is kept
   * to read and never compared.
   */
  crashHostOnceRunning?: { nextPrompt: string };
  /** Whether `chats.tasks` is part of what the scenario compares. */
  hasTasks?: boolean;
  id: number;
  /** Which runs it can be part of. */
  modes: readonly ("headless" | "studio")[];
  name: string;
  prompt: string;
  /** The scripted model's replies, by marker: the scenario's own and any its tasks open with. */
  scripts: Record<string, StubReply[]>;
  /** Stops the chat once a `bash` call of the turn has started. */
  stopOnceRunning?: boolean;
  /**
   * Quits the app once the turn's background job has started and its next
   * `bash` call is running (Studio's own quit, as `studio-drive stop` sends
   * it), then boots it again and reads the chat back.
   */
  quitOnceRunning?: boolean;
}

const bash = (command: string, extra: Record<string, unknown> = {}) => ({
  tools: [{ input: { command, ...extra }, tool: "bash" }],
});

export function scenarios(places: ScenarioPlaces): Scenario[] {
  return [
    {
      id: 1,
      modes: ["headless", "studio"],
      name: "shell",
      prompt: "[sb:shell] Write a note in the work folder and read it back.",
      scripts: {
        shell: [
          bash(
            "printf 'first line\\nsecond line\\n' > note.txt && ls && cat note.txt",
          ),
          { paceMs: 20, text: "Wrote note.txt, then read it back." },
        ],
      },
    },
    {
      id: 2,
      modes: ["headless", "studio"],
      name: "browser",
      prompt: "[sb:browser] Open the page, press its button and read it.",
      scripts: {
        browser: [
          bash(`agent-browser open ${places.buttonPage}`),
          bash("agent-browser snapshot -i"),
          bash("agent-browser find role button click --name 'Press me'"),
          bash("agent-browser get text body"),
          "Pressed the button.",
        ],
      },
    },
    {
      id: 3,
      modes: ["headless", "studio"],
      name: "web-fetch",
      prompt: "[sb:web-fetch] Fetch the large page.",
      scripts: {
        "web-fetch": [
          { tools: [{ input: { url: places.largePage }, tool: "web_fetch" }] },
          "Fetched it.",
        ],
      },
    },
    {
      hasTasks: true,
      id: 4,
      modes: ["headless", "studio"],
      name: "task",
      prompt: "[sb:task] Start a task that counts to three.",
      scripts: {
        task: [
          bash(
            "instrument task new --name 'Count' <<'EOF'\n[sb:task-child] Count to three.\nEOF",
          ),
          "Started the count.",
          "The count is done.",
        ],
        "task-child": [bash("echo one two three"), "one two three"],
      },
    },
    {
      id: 5,
      modes: ["headless", "studio"],
      name: "stop",
      prompt: "[sb:stop] Wait a minute.",
      scripts: {
        stop: [
          {
            text: "Waiting now.",
            ...bash("sleep 60", { yieldMs: 120_000 }),
          },
        ],
      },
      stopOnceRunning: true,
    },
    {
      answerAsks: "allowed",
      id: 6,
      modes: ["headless", "studio"],
      name: "permission",
      prompt: "[sb:permission] Look in the outside folder.",
      scripts: {
        permission: [
          {
            tools: [
              {
                input: {
                  kind: "folder",
                  reason: "So I can list what is in it.",
                  target: places.outsideFolder,
                },
                tool: "ask_permission",
              },
            ],
          },
          bash(`ls '${places.outsideFolder}'`),
          "Listed it.",
        ],
      },
    },
    {
      before: "createProject",
      id: 7,
      modes: ["headless", "studio"],
      name: "synced-store",
      prompt: "[sb:synced-store] Remember the team size.",
      scripts: {
        "synced-store": [
          bash(
            "instrument memory save team-size <<'EOF'\nThe team has six people.\nEOF",
          ),
          "Saved it.",
        ],
      },
    },
    {
      crashHostOnceRunning: {
        nextPrompt: "[sb:host-crash-after] Say you are back.",
      },
      id: 10,
      modes: ["studio"],
      name: "host-crash",
      prompt: "[sb:host-crash] Start a job in the background, then wait.",
      scripts: {
        "host-crash": [
          bash('node -e "setInterval(() => {}, 1000)" &'),
          bash('echo "background pid $(jobs -p)"'),
          {
            text: "Waiting now.",
            ...bash("sleep 60", { yieldMs: 120_000 }),
          },
          "Done waiting.",
        ],
        "host-crash-after": ["Back again."],
      },
    },
    // Last, since it quits the instance and boots it again.
    {
      id: 9,
      modes: ["studio"],
      name: "quit",
      prompt: "[sb:quit] Start a job in the background, then wait.",
      quitOnceRunning: true,
      scripts: {
        quit: [
          bash('node -e "setInterval(() => {}, 1000)" &'),
          bash('echo "background pid $(jobs -p)"'),
          {
            text: "Waiting now.",
            ...bash("sleep 60", { yieldMs: 120_000 }),
          },
          "Done waiting.",
        ],
      },
    },
  ];
}
