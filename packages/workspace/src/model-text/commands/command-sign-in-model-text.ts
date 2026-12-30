import {
  type CommandSignIn,
  type CommandStanding,
} from "../../lib/apps/command-sign-ins";
import { TOOL_NAMES } from "../../tools/name";
import { APP_COMMAND } from "./app-command";

/** Why the command waits: its app is not connected, with the service's own connection offered first where there is one. */
export function commandWaitsOnApp(
  { command, slug }: CommandSignIn,
  {
    connectedAs,
    service,
  }: {
    /** The slug of the service's own app, where that is connected. */
    connectedAs: string | undefined;
    service: string;
  },
): string {
  return connectedAs === undefined
    ? `\`${command}\` is ${service}'s command line, and it is not connected yet. Ask with ${TOOL_NAMES.connectApp} for "${slug}", with no \`${APP_COMMAND.name} new\` first: you are woken once it is connected. Do not look for its files on disk instead.`
    : `${service} is connected, but not through \`${command}\`. \`${APP_COMMAND.name} tools ${connectedAs}\` lists what it can do. If the work needs \`${command}\` itself, ask with ${TOOL_NAMES.connectApp} for "${slug}".`;
}

/** Said in place of asking for a Mac app (`REACHABLE_APPS`) the person already connected, for a program its tools stand in for. */
export function toolsInstead(
  program: string,
  app: string,
  connectedAs: string,
): string {
  return `${app} is connected, so use its tools and don't ask again: \`${APP_COMMAND.name} tools ${connectedAs}\` lists them. Only work they can't do, like handing over a file, needs \`${program}\` itself: ask for ${app} with ${TOOL_NAMES.askPermission} then.`;
}

/** Said beside what the command printed, where it ran with no sign-in. */
export function ranWithoutSignIn(
  { command, signIn }: CommandSignIn,
  why: "declined" | "signed-out" | "unsupported",
): string {
  switch (why) {
    case "declined": {
      return `\`${command}\` ran without the user's sign-in, which they chose not to connect, so it may say they are signed out when they are not. Don't ask them to sign in; ask to connect it again only if they bring it up.`;
    }
    case "signed-out": {
      return `\`${command}\` is connected but is no longer signed in on this computer. Ask the user to run \`${signIn}\` in their own terminal.`;
    }
    case "unsupported": {
      return `\`${command}\` ran without the user's sign-in, which commands can't reach on this computer, so it may say they are signed out when they are not. Use the service as a connected app (\`${APP_COMMAND.name}\`), or ask them to run the command in their own terminal.`;
    }
  }
}

/** Said beside git's own error, where github.com wanted a sign-in: `git` uses this command's, and has none for this reason. */
export function gitWithoutSignIn(
  { command, signIn, slug }: CommandSignIn,
  why: "declined" | "not-connected" | "refused" | "signed-out",
): string {
  switch (why) {
    case "declined": {
      return `git has no sign-in for github.com: it uses the user's \`${command}\` sign-in, which they chose not to connect. Ask to connect it again only if they bring it up.`;
    }
    case "not-connected": {
      return `git uses the user's \`${command}\` sign-in for github.com, and \`${command}\` is not connected yet. Ask with ${TOOL_NAMES.connectApp} for "${slug}", with no \`${APP_COMMAND.name} new\` first: you are woken once it is connected, and git then works as it is.`;
    }
    case "refused": {
      return `git gave github.com the user's \`${command}\` sign-in, and GitHub turned it down: it has expired or was revoked. No other way of passing it will work. Ask the user to run \`${signIn}\` in their own terminal, then try again.`;
    }
    case "signed-out": {
      return `git uses the user's \`${command}\` sign-in for github.com, and \`${command}\` is connected but no longer signed in on this computer. Ask the user to run \`${signIn}\` in their own terminal.`;
    }
  }
}

/**
 * Why the command can't be asked for as it stands on this computer;
 * undefined where it can. The first line alone is shown to the person.
 */
export function commandCannotConnect(
  { command, signIn }: CommandSignIn,
  standing: CommandStanding | { kind: "unsupported" },
): string | undefined {
  switch (standing.kind) {
    case "not-installed": {
      return `${command} isn’t installed on this computer.`;
    }
    case "signed-in": {
      return undefined;
    }
    case "signed-out": {
      return `${command} isn’t signed in on this computer.\nAsk the user to run \`${signIn}\` in their own terminal, then ask again.`;
    }
    case "too-old": {
      return `The version of ${command} on this computer is too old to connect.\nAsk the user to update it, then ask again.`;
    }
    case "unsupported": {
      return `${command} can’t be connected on this computer.\nConnect the service itself instead, or ask the user to run the command in their own terminal.`;
    }
  }
}
