import { type } from "@orpc/server";

import { appChanged } from "../../apps/changed";
import { readConnection } from "../../apps/connection";
import { findAppIcon } from "../../apps/icon";
import { type AppSlug } from "../../apps/manifest";
import {
  listApps,
  listServicesToSetUp,
  listWays,
  loadApp,
} from "../../apps/store";
import { base } from "../../../rpc/base";

/** The apps in the workspace's store, as main lists and reads them. */
export const appStore = {
  /** Tells every list of apps to read again, and the chats what happened to one. */
  appChanged: base
    .input(
      type<{
        happened?: Parameters<typeof appChanged>[1];
        slug: string;
      }>(),
    )
    .handler(({ input }) => appChanged(input.slug, input.happened)),
  findAppIcon: base
    .input(type<{ slug: AppSlug }>())
    .handler(async ({ input }) => {
      const icon = await findAppIcon(input.slug);
      if (!icon) {
        return undefined;
      }
      // A Buffer arrives as a Uint8Array once it crosses a port.
      const bytes: Uint8Array = icon.bytes;
      return { bytes, fileName: icon.fileName };
    }),
  listApps: base.handler(() => listApps()),
  listServicesToSetUp: base.handler(() => listServicesToSetUp()),
  /** Every further way of every app. */
  listWays: base.handler(() => listWays()),
  /** The app, or why it could not be read. */
  loadApp: base.input(type<{ slug: string }>()).handler(async ({ input }) => {
    const loaded = await loadApp(input.slug);
    return loaded.isOk() ? { app: loaded.value } : { error: loaded.error };
  }),
  readConnection: base
    .input(type<{ slug: string }>())
    .handler(({ input }) => readConnection(input.slug)),
};
