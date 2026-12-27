import { type } from "@orpc/server";

import {
  disconnectApp,
  disconnectWholeApp,
  forgetAccount,
  type ConnectionPatch,
  recordConnection,
  recordHostsAnswered,
} from "../../apps/connection";
import { namedAppAccounts } from "../../apps/elsewhere";
import { type AppSlug } from "../../apps/manifest";
import { base } from "../../../rpc/base";
import { keyBase } from "./key-base";

/** How main records an app's sign-ins and connections. */
export const appConnections = {
  /** Disconnects an app, or one further way of it, on this computer (`disconnectApp`). */
  disconnectApp: keyBase
    .input(type<{ slug: string }>())
    .handler(({ input }) => disconnectApp(input.slug)),
  /** Disconnects an app with every further way of it (`disconnectWholeApp`). */
  disconnectWholeApp: keyBase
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
  /** Every account the workspace's apps are named with, on this computer and the others. */
  namedAppAccounts: base.handler(() => namedAppAccounts()),
  /** Records where an app's connection moved, keeping what the patch does not name. */
  recordConnection: base
    .input(
      type<{
        patch: ConnectionPatch;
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
