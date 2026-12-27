import { ORPCError } from "@orpc/server";

import { base } from "../../../rpc/base";
import { KeyFileError } from "../../model-access/key-store";

/**
 * A procedure that reads or saves a key file: one that couldn't be is a bad
 * request, whose message the window shows.
 */
export const keyBase = base.use(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    throw error instanceof KeyFileError
      ? new ORPCError("BAD_REQUEST", { cause: error, message: error.message })
      : error;
  }
});
