import {
  claudeAccountStatus,
  claudeAccountStatusKnown,
} from "@/electron-main/lib/claude-account";
import { hostAccountPeople } from "@/electron-main/lib/get-ai-provider-configs";
import {
  platformApiQueryClient,
  platformApiRpcClient,
} from "@/electron-main/platform-api/client";
import { hasToken } from "@/electron-main/platform-api/utils";

/**
 * The Instrument account's name and email, for the workspace to tell its
 * agents whose work it is, or undefined while nobody is signed in to one.
 * Read through the same cached query the Settings screen reads, so it costs a
 * request only when that has gone stale. Without an account, or where the
 * request fails, there is no answer, and the workspace takes the name from an
 * account of its own.
 */
export async function getSignedInUser(): Promise<
  undefined | { email: string; name?: string }
> {
  if (!hasToken()) {
    return undefined;
  }
  try {
    const me = await platformApiQueryClient.fetchQuery(
      platformApiRpcClient.users.getMe.queryOptions(),
    );
    return { email: me.email, name: me.name };
  } catch {
    return undefined;
  }
}

type Person = { email: string; name?: string };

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

/**
 * The same, once the Instrument account has been asked for and Claude Code
 * has been read, each given `PEOPLE_WAIT_MS` at most. `unknownAccount` says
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
  await Promise.all([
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
    people: knownSignedInPeople(),
    unknownAccount:
      signedIn &&
      platformApiQueryClient.getQueryData(
        platformApiRpcClient.users.getMe.queryKey(),
      ) === undefined,
  };
}
