import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import { setConnectionEnabled } from "../../model-access/provider-connections";

/** The accounts main signs out of. */
export const models = {
  /** Forgets that an account was turned off, as signing out of it does, so a sign-in again starts it on. */
  forgetTurnedOff: base
    .input(type<{ id: string }>())
    .handler(async ({ input }) => {
      await setConnectionEnabled(input.id, true);
    }),
};
