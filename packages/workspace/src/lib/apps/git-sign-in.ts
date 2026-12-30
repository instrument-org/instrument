import { gitWithoutSignIn } from "../../model-text/commands/command-sign-in-model-text";
import { type AskAppCommandGate } from "./command-gate";
import {
  commandSignIn,
  personsProgram,
  readCommandToken,
} from "./command-sign-ins";

const GITHUB = "https://github.com";

/** Where git's credential helper reads the token, for one run of git. */
const TOKEN_VARIABLE = "INSTRUMENT_GITHUB_TOKEN";

/**
 * Sends ssh remotes on github.com over https, the only transport git has here
 * (`GIT_ALLOW_PROTOCOL`). The repository's own config keeps the address as it
 * was written.
 */
const HTTPS_FOR_SSH = [
  `url.${GITHUB}/.insteadOf=git@github.com:`,
  `url.${GITHUB}/.insteadOf=ssh://git@github.com/`,
];

/**
 * Answers for github.com over https alone. git asks a helper only once the
 * server has refused it without one, so a public repository is read with no
 * sign-in. git runs a helper that starts with `!` through its shell.
 */
const CREDENTIAL_HELPER = `credential.${GITHUB}.helper=!f() { if test "$1" = get; then echo username=x-access-token; echo "password=$${TOKEN_VARIABLE}"; fi; }; f`;

/** What git says where github.com wants a sign-in and it has none. */
const WANTS_SIGN_IN =
  // oxlint-disable-next-line studio/no-word-matching -- git exits 128 for every failure, and the bundled git is built with English alone.
  /could not read (?:Username|Password) for 'https:\/\/(?:[^@/\s]*@)?github\.com/;

/** What git says where github.com turned down the sign-in it was given. */
const SIGN_IN_REFUSED =
  // oxlint-disable-next-line studio/no-word-matching -- git exits 128 for every failure, and the bundled git is built with English alone.
  /Authentication failed for 'https:\/\/(?:[^@/\s]*@)?github\.com/;

export type GitSignIn = {
  /** Config for this run, each a `-c` of its own, after any that resets the helpers. */
  config: readonly string[];
  env: Readonly<Record<string, string>>;
  /** Said beside what git printed, on either stream, where that shows github.com wanted a sign-in it did not get. */
  noteFor: (printed: string) => string | undefined;
  token: string | undefined;
};

/**
 * What a git command that talks to a remote runs with: the person's `gh`
 * sign-in for github.com, once they connected `gh` as an app. It is asked for
 * on each run and stored nowhere.
 */
export async function gitSignIn(
  askAppCommandGate: AskAppCommandGate,
): Promise<GitSignIn> {
  const gh = commandSignIn("gh");
  if (gh?.way.kind !== "token") {
    throw new Error("gh gives its sign-in as a token");
  }
  const without = (why: Parameters<typeof gitWithoutSignIn>[1]): GitSignIn => ({
    config: HTTPS_FOR_SSH,
    env: {},
    noteFor: (printed) =>
      WANTS_SIGN_IN.test(printed) ? gitWithoutSignIn(gh, why) : undefined,
    token: undefined,
  });
  const gate = await askAppCommandGate(gh.command);
  if (gate === undefined || !("signIn" in gate)) {
    return without("not-connected");
  }
  if (gate.signIn !== "use") {
    return without("declined");
  }
  const program = await personsProgram(gh);
  const token = program && (await readCommandToken(program, gh.way));
  return token === undefined
    ? without("signed-out")
    : {
        config: [...HTTPS_FOR_SSH, CREDENTIAL_HELPER],
        env: { [TOKEN_VARIABLE]: token },
        noteFor: (printed) =>
          SIGN_IN_REFUSED.test(printed)
            ? gitWithoutSignIn(gh, "refused")
            : undefined,
        token,
      };
}
