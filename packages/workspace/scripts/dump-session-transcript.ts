import "./lib/define-globals-apply";

import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { chatAddressOf } from "@instrument-org/shared";

import { TASKS_DIR_NAME } from "../src/constants";
import { getSessionMarkdown } from "../src/lib/session-to-markdown";
import { ChatReads } from "../src/lib/chat-reads";
import {
  chatDir,
  chatSessionIn,
  loadChatIndex,
} from "../src/lib/record-folders";
import {
  ChatRecords,
  installChatRecords,
} from "../src/lib/records/chat-records";
import { setWorkspaceConfig } from "../src/lib/workspace-config";
import { workspacePlaces } from "../src/lib/workspace-places";
import { ChatDirSchema } from "../src/schemas/paths";
import { ChatIdSchema } from "../src/schemas/chat-id";
import { chatFolderInWorkspace } from "./lib/loose-chat-folder";
import { createStubWorkspaceConfig } from "./lib/stub-workspace-config";
import { workspaceOfRecord } from "./lib/workspace-of-record";
import { installProcessWide } from "../src/lib/process-wide";
import { installReporter } from "../src/lib/reporter";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    output: { short: "o", type: "string" },
    session: { short: "s", type: "string" },
  },
});

// pnpm runs a package's script in the package's folder, so a relative path
// is read against the folder it was typed in.
const typedIn = process.env.INIT_CWD ?? process.cwd();
const inputPath =
  positionals[0] === undefined
    ? undefined
    : path.resolve(typedIn, positionals[0]);
const outputPath =
  values.output === undefined
    ? undefined
    : path.resolve(typedIn, values.output);
// A chat's store holds its own session and each task's, so this names one;
// the chat's own is the default.
const wantedSessionId = values.session;

/** Ends the run with a message and no stack, for the digest to pass on. */
function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

if (!inputPath) {
  fail(
    [
      "Usage: pnpm run script:dump-session-transcript <chat-dir>",
      "  [--output <file>] [--session <id>]",
    ].join("\n"),
  );
}
if (!existsSync(inputPath)) {
  fail(`No folder at ${inputPath}`);
}

const dir = ChatDirSchema.parse(chatFolderInWorkspace(inputPath));

// Chats are found by scanning the workspace's `.instrument/chats/`.
const rootDir = workspaceOfRecord(dir);

const folderName = path.basename(dir);
const id = ChatIdSchema.parse(folderName);
const workspaceConfig = createStubWorkspaceConfig({
  rootDir,
  tasksDir: path.join(rootDir, TASKS_DIR_NAME),
});
setWorkspaceConfig(workspaceConfig);
installReporter(workspaceConfig.captureException);
installProcessWide({
  processWide: workspaceConfig,
  services: { files: workspaceConfig, preferences: workspaceConfig },
});
// The index passes over a log still only in the cloud (iCloud Drive), and
// would then know no chat by this id; reading the named chat's own session
// brings its log down first.
await chatSessionIn(dir);
await loadChatIndex();
// Every read of a chat goes through the records a workspace puts in place as
// it opens; this script opens none, so it puts its own there. It only reads.
installChatRecords(
  new ChatRecords({
    app: workspacePlaces().appVersion,
    device: workspacePlaces().deviceId,
    dirOf: chatDir,
  }),
);
const chatId = id;

const sessionsResult = await ChatReads.sessions({
  chatId,
  includeChildSessions: true,
});
if (sessionsResult.isErr()) {
  fail(
    `Failed to read the sessions of ${dir}: ${sessionsResult.error.message}`,
  );
}

const rootSessions = sessionsResult.value.filter(
  (session) => !session.parentId,
);
if (rootSessions.length > 1 && !wantedSessionId) {
  process.stderr.write(
    `Warning: found ${rootSessions.length} root sessions; using the first. Pass --session <id> to pick one:\n${rootSessions.map((session) => `  ${session.id}  ${session.title}`).join("\n")}\n`,
  );
}

const rootSession = wantedSessionId
  ? sessionsResult.value.find((session) => session.id === wantedSessionId)
  : rootSessions[0];
if (!rootSession) {
  fail(
    wantedSessionId
      ? `No session ${wantedSessionId} in ${dir}`
      : `No root session found in ${dir}`,
  );
}

const markdown = await getSessionMarkdown({
  developerNotes: true,
  frontMatter: {
    chat: chatAddressOf(chatId),
    source: dir,
    sourceType: "task-directory",
    startedWithApp: (
      await ChatReads.startedWithApp({ chatId, sessionId: rootSession.id })
    ).unwrapOr("unknown"),
    transcriptGeneratedAt: new Date().toISOString(),
  },
  markInherited: true,
  sessionId: rootSession.id,
  chatId,
});

if (outputPath) {
  await fs.writeFile(outputPath, markdown, "utf8");
  process.stdout.write(`Wrote transcript to ${outputPath}\n`);
} else {
  process.stdout.write(markdown);
}
