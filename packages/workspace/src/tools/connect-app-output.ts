import { z } from "zod";

/** What `connect_app` did about one app: put it on the card, found it connected, or could not ask. */
const ConnectAppResultSchema = z.discriminatedUnion("state", [
  z.object({
    /** For a command line whose sign-in the app may use (`commandSignIn`), the command. */
    command: z.string().optional(),
    /**
     * For a connected app whose saved key is asked to go to further
     * addresses of its service, those addresses, each an origin. A build that
     * does not read it draws the app as connected.
     */
    hosts: z.array(z.string()).optional(),
    /**
     * What the card asks for: a browser sign-in, a key, leave to run a
     * server on this machine, the steps of a way on this computer, a
     * sign-in on the service's own site, or nothing.
     */
    kind: z.enum(["key", "none", "run", "sign-in", "steps", "web"]),
    name: z.string(),
    /**
     * For an X app with no Grok plan signed in on this computer, that the row
     * signs in to the plan its search runs on rather than to its site. A build
     * that does not read it draws the site's sign-in.
     */
    plan: z.literal("grok").optional(),
    /** For a local app, what would run: the package, in words. */
    runs: z.string().optional(),
    /** The service's origin, for the card's icon. */
    site: z.string().optional(),
    slug: z.string(),
    state: z.literal("asked"),
    /** For a web app, the site the work happens on. */
    url: z.string().optional(),
  }),
  z.object({
    /** For further addresses its key was asked to go to, that it goes to them already. */
    hosts: z.array(z.string()).optional(),
    name: z.string(),
    /** For an app asked for by its site (`url`), that it is not itself connected on this computer. */
    notConnected: z.literal(true).optional(),
    /** For a connected web app whose site this chat has opened, where the agent may see it signed out. */
    openedHere: z.literal(true).optional(),
    /** That this call recorded the sign-in the agent saw on the app's site. */
    seen: z.literal(true).optional(),
    slug: z.string(),
    state: z.literal("connected"),
    /** For an app asked for by its site and set up another way: where the site is. */
    url: z.string().optional(),
    /** For an app this call recorded that the directory doesn't list, that the chat may offer to suggest it. */
    suggest: z.literal(true).optional(),
  }),
  z.object({
    /** That what could not be asked for is its key going to further addresses, which leaves the app as it was. */
    hosts: z.array(z.string()).optional(),
    message: z.string(),
    slug: z.string(),
    state: z.literal("failure"),
  }),
]);

export type ConnectAppResult = z.output<typeof ConnectAppResultSchema>;

/**
 * A call's output: one result per app it named, in the order it named them.
 * A call recorded before one call could name several apps stored its one
 * app's result bare, which is read as a list of one (`connectAppResults`).
 */
export const ConnectAppOutputSchema = z.union([
  z.object({ apps: z.array(ConnectAppResultSchema).min(1) }),
  ConnectAppResultSchema,
]);

export type ConnectAppOutput = z.output<typeof ConnectAppOutputSchema>;

/** Every app a call's output names, whichever shape it was recorded in. */
export function connectAppResults(
  output: ConnectAppOutput,
): ConnectAppResult[] {
  return "apps" in output ? output.apps : [output];
}

/** An app with a row on a call's card: asked for, and needing something of the user. */
export type CardRow = Extract<ConnectAppResult, { state: "asked" }> & {
  kind: "key" | "run" | "sign-in" | "steps" | "web";
};

/** The apps a call put on its card for the user to answer, in its order. */
export function askedOnCard(output: ConnectAppOutput): CardRow[] {
  return connectAppResults(output).flatMap((result) =>
    result.state === "asked" && result.kind !== "none"
      ? [{ ...result, kind: result.kind }]
      : [],
  );
}
