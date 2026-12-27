import {
  claudeAccountStatus,
  claudeAccountStatusKnown,
} from "@/electron-main/lib/claude-account";
import { hostAccountPeople } from "@/electron-main/lib/get-ai-provider-configs";
import { keyFiles } from "@/electron-main/lib/main-services/key-files";
import {
  platformApiQueryClient,
  platformApiRpcClient,
} from "@/electron-main/platform-api/client";
import { hasToken } from "@/electron-main/platform-api/utils";
import { z } from "zod";

/**
 * The signed-in account's name and email, for the workspace to tell its
 * agents whose work it is, or undefined while nobody is signed in. The
 * Instrument account answers first, read through the same cached query the
 * Settings screen reads, so it costs a request only when that has gone stale;
 * without one, the first ChatGPT account signed in for a plan answers from what
 * its ID token said. A request that fails falls through the same way rather
 * than erroring, since a session's context must be built whatever the
 * network is doing.
 */
export async function getSignedInUser(): Promise<
  undefined | { email: string; name?: string }
> {
  if (!hasToken()) {
    return chatGPTAccountUser();
  }
  try {
    const me = await platformApiQueryClient.fetchQuery(
      platformApiRpcClient.users.getMe.queryOptions(),
    );
    return { email: me.email, name: me.name };
  } catch {
    return chatGPTAccountUser();
  }
}

type Person = { email: string; name?: string };

/**
 * Who the first ChatGPT account with a session belongs to, as its ID token
 * named them; undefined while none has one.
 */
function chatGPTAccountUser(): Person | undefined {
  const person = hostAccountPeople().find(
    (candidate) => candidate.type === "chatgpt-account" && candidate.signedIn,
  );
  return person && { email: person.email, name: person.name };
}

/**
 * How long a report waits to learn who is signed in before going with what
 * it already knows.
 */
const PEOPLE_WAIT_MS = 10_000;

/**
 * Every account signed in that is known without a request, for a report to
 * take out of what it sends: the Instrument account as last fetched, every
 * ChatGPT and Grok account kept here, and each Claude account as Claude Code
 * last named it.
 */
export function knownSignedInPeople(): Person[] {
  const me = platformApiQueryClient.getQueryData(
    platformApiRpcClient.users.getMe.queryKey(),
  );
  const claude = claudeAccountStatus();
  return [
    ...(me ? [{ email: me.email, name: me.name }] : []),
    ...hostAccountPeople().map(({ email, name, providerConfigId }) => ({
      email,
      name,
      providerConfigId,
    })),
    ...claude.accounts.flatMap((account) =>
      account.kind === "signed-in" && account.email
        ? [{ email: account.email }]
        : [],
    ),
  ];
}

/**
 * The address of the ChatGPT, Grok or Claude account `providerConfigId`
 * names, else of the first one signed in, in that order, for a reply to a
 * report sent signed out of Instrument.
 */
export function subscriptionAddress(
  providerConfigId: string | undefined,
): string | undefined {
  const accounts = [
    ...hostAccountPeople(),
    ...claudeAccountStatus().accounts.flatMap((account) =>
      account.kind === "signed-in" && account.email
        ? [{ email: account.email, providerConfigId: account.id }]
        : [],
    ),
  ];
  return (
    accounts.find((account) => account.providerConfigId === providerConfigId) ??
    accounts[0]
  )?.email;
}

/** The part of the ChatGPT and Grok accounts' key files that names people. */
const AccountsFileSchema = z.object({
  registrations: z.record(
    z.string(),
    z.object({
      email: z.string().optional().catch(undefined),
      name: z.string().optional().catch(undefined),
    }),
  ),
});

/**
 * Everyone the ChatGPT or Grok accounts in the key file `file` name, read
 * straight from it; none where it isn't there or can't be read.
 */
async function peopleInAccountsFile(
  file: "chatgpt-account" | "grok-account",
): Promise<Person[]> {
  const read = await keyFiles.read(file);
  return read.kind === "read"
    ? Object.values(
        AccountsFileSchema.parse(JSON.parse(read.json)).registrations,
      ).flatMap(({ email, name }) => (email ? [{ email, name }] : []))
    : [];
}

/**
 * The same, once the Instrument account has been asked for and Claude Code
 * has been read, each given `PEOPLE_WAIT_MS` at most. While the host has
 * told no ChatGPT or Grok account, as before it has started or where it never
 * does, theirs are read from the files it keeps them in. `unknownAccount` says
 * the app is signed in to Instrument but could not learn whose account it is.
 */
export async function signedInPeople(): Promise<{
  people: Person[];
  unknownAccount: boolean;
}> {
  const settled = <T>(work: Promise<T>) => {
    const done = work.catch(() => undefined);
    return Promise.race([
      done,
      new Promise<undefined>((resolve) => {
        const timer = setTimeout(resolve, PEOPLE_WAIT_MS);
        void done.then(() => clearTimeout(timer));
      }),
    ]);
  };
  const signedIn = hasToken();
  const hasHostTold = hostAccountPeople().length > 0;
  const [chatGPT, grok] = await Promise.all([
    hasHostTold ? undefined : settled(peopleInAccountsFile("chatgpt-account")),
    hasHostTold ? undefined : settled(peopleInAccountsFile("grok-account")),
    signedIn
      ? settled(
          platformApiQueryClient.fetchQuery({
            ...platformApiRpcClient.users.getMe.queryOptions(),
            retry: false,
          }),
        )
      : undefined,
    settled(claudeAccountStatusKnown()),
  ]);
  return {
    people: [...knownSignedInPeople(), ...(chatGPT ?? []), ...(grok ?? [])],
    unknownAccount:
      signedIn &&
      platformApiQueryClient.getQueryData(
        platformApiRpcClient.users.getMe.queryKey(),
      ) === undefined,
  };
}
