import { EventPublisher, type } from "@orpc/server";

import {
  disconnectApp,
  disconnectWholeApp,
  forgetAccount,
  forgetAppsAsRemoved,
  publishAppSignIns,
  recordConnection,
  recordHostsAnswered,
} from "../../apps/connection";
import { namedAppAccounts } from "../../apps/elsewhere";
import { type AppSlug } from "../../apps/manifest";
import {
  completeMcpOAuth,
  pendingMcpOAuthSlug,
} from "../../apps/mcp/oauth-flow";
import { checkAppSignIns } from "../../apps/sign-in-lost";
import { toWireError, type WireError } from "../../bash-worker/protocol";
import { grokPlanSignedInHere, grokPlanSwitchedOnHere } from "../../apps/x-app";
import { base } from "../../../rpc/base";

/** How main records an app's sign-ins and connections. */
export const appConnections = {
  /** Asks each connected app whether its sign-in still holds; answers the ones that lost it. */
  checkAppSignIns: base.handler(() => checkAppSignIns()),
  /**
   * Finishes the parked sign-in `state` names with the code the provider
   * sent back: the app signed in, or why it could not be, or `expired` where
   * no sign-in waits on `state` (an old tab, or a second callback for one
   * another callback already took).
   */
  completeMcpOAuth: base
    .input(type<{ code: string; state: string }>())
    .handler(async ({ input }) => {
      // Read and taken in the same tick: the first of two callbacks at once
      // takes the sign-in, and the other finds none.
      if (pendingMcpOAuthSlug(input.state) === undefined) {
        return { expired: true as const };
      }
      const result = await completeMcpOAuth(input);
      if (result.isOk()) {
        return { connected: result.value };
      }
      // What the connection threw stays here: main reads only the message.
      const { message, reason } = result.error;
      return { error: { message, reason } };
    }),
  /** Disconnects an app, or one further way of it, on this computer (`disconnectApp`). */
  disconnectApp: base
    .input(type<{ slug: string }>())
    .handler(({ input }) => disconnectApp(input.slug)),
  /** Disconnects an app with every further way of it (`disconnectWholeApp`). */
  disconnectWholeApp: base
    .input(
      type<{
        event?: "disconnected" | "removed";
        slug: string;
      }>(),
    )
    .handler(({ input: { event, slug } }) =>
      disconnectWholeApp(slug, event && { event }),
    ),
  /** Drops the account an app is signed in as here, for a key that may reach another, taking the one the key's test answered with. */
  forgetAccount: base
    .input(type<{ answered?: string; slug: AppSlug }>())
    .handler(({ input }) => forgetAccount(input.slug, input.answered)),
  /**
   * Forgets what is stored here for apps removed on any computer, now and as
   * the apps change (`forgetAppsAsRemoved`), answering what went and each
   * error as it crosses (`toWireError`). Where each app stands here is
   * written for the workspace's other computers once the first look ends, so
   * none reads that a removed app is connected here.
   */
  forgetThenPublish: base.handler(async function* ({ signal }) {
    const events = new EventPublisher<{
      settled:
        | { error: WireError; failed: "forget" | "publish" }
        | { forgot: { count: number; slug: string }[] };
    }>();
    const heard = events.subscribe("settled", { signal });
    const failedTo = (failed: "forget" | "publish") => (error: unknown) => {
      events.publish("settled", { error: toWireError(error), failed });
    };
    void forgetAppsAsRemoved({
      onError: failedTo("forget"),
      onForgot: (forgot) => {
        events.publish("settled", { forgot });
      },
    })
      .catch(failedTo("forget"))
      .then(() => publishAppSignIns())
      .catch(failedTo("publish"));
    yield* heard;
  }),
  /** A Grok plan signed in here, which X's search runs on: answers the X app it set up, if any. */
  grokPlanSignedInHere: base.handler(() => grokPlanSignedInHere()),
  /** A Grok account switched on in Settings, which every X app here hears. */
  grokPlanSwitchedOnHere: base.handler(() => grokPlanSwitchedOnHere()),
  /** Every account the workspace's apps are named with, on this computer and the others. */
  namedAppAccounts: base.handler(() => namedAppAccounts()),
  /** Records where an app's connection moved, keeping what the patch does not name. */
  recordConnection: base
    .input(
      type<{
        patch: Parameters<typeof recordConnection>[1];
        slug: string;
      }>(),
    )
    .handler(({ input }) => recordConnection(input.slug, input.patch)),
  /** Keeps what the user said of an app's key going to further addresses. */
  recordHostsAnswered: base
    .input(
      type<{
        answer: Parameters<typeof recordHostsAnswered>[2];
        hosts: string[];
        slug: string;
      }>(),
    )
    .handler(({ input }) =>
      recordHostsAnswered(input.slug, input.hosts, input.answer),
    ),
};
