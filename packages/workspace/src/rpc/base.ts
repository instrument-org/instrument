import { type AIGatewayTypedError } from "@instrument-org/ai-gateway";
import { type ErrorMap, type ORPCErrorConstructorMap, os } from "@orpc/server";

import { type TypedError } from "../lib/errors";
import { type Workspace } from "../lib/workspace";
import { type WorkspaceServices } from "../lib/workspace-services";
import { type WorkspaceConfig } from "../types";

export interface WorkspaceRPCContext {
  /**
   * Whether the workspace has started, for a call a window makes before it
   * has, when reading its services throws `WorkspaceNotStartedError`.
   */
  hasStarted: boolean;
  /** What the workspace runs on; a handler hands each area to what uses it. */
  services: WorkspaceServices;
  /** The window that made the call, where a host has more than one. */
  webContentsId?: number;
  workspaceConfig: WorkspaceConfig;
  workspaceRef: Workspace;
}

const ORPC_ERRORS = {
  FILE_SYSTEM_ERROR: {},
  GATEWAY_FETCH_ERROR: {},
  INVALID_INPUT: {},
  NOT_FOUND: {},
  PARSE_ERROR: {},
  STORAGE_ERROR: {},
  UNKNOWN: {},
} as const satisfies ErrorMap;

type WorkspaceErrorMap = ORPCErrorConstructorMap<typeof ORPC_ERRORS>;

export const base = os.$context<WorkspaceRPCContext>().errors(ORPC_ERRORS);

export function toORPCError(
  error: AIGatewayTypedError.Type | TypedError.Type,
  orpcErrors: WorkspaceErrorMap,
) {
  // The typed error rides along as the cause, and the throw it wrapped with it.
  // What crosses the wire is only a code and a sentence, and the sentence names
  // what we were doing rather than what went wrong -- one message for every way
  // a walk can fail. Reporting happens on this side of the boundary, where the
  // chain is still an object to read.
  const options = { cause: error, message: error.message };

  switch (error.type) {
    case "gateway-fetch-error": {
      return orpcErrors.GATEWAY_FETCH_ERROR(options);
    }
    case "gateway-not-found-error":
    case "gateway-not-listed-error":
    case "workspace-not-found-error": {
      return orpcErrors.NOT_FOUND(options);
    }
    case "gateway-parse-error":
    case "workspace-parse-error": {
      return orpcErrors.PARSE_ERROR(options);
    }
    case "workspace-filesystem-error": {
      return orpcErrors.FILE_SYSTEM_ERROR(options);
    }
    case "workspace-invalid-input-error": {
      return orpcErrors.INVALID_INPUT(options);
    }
    case "workspace-storage-error": {
      return orpcErrors.STORAGE_ERROR(options);
    }
    // No code of their own: each reaches the client, and the exception log, as an
    // unexpected failure. A type added to either union fails to compile below
    // until it is placed here or above.
    case "gateway-unknown-error":
    case "gateway-verification-failed-error":
    case "workspace-api-call-error":
    case "workspace-conflict-error":
    case "workspace-provider-limitation-error":
    case "workspace-unknown-error": {
      return orpcErrors.UNKNOWN(options);
    }
    default: {
      return error satisfies never;
    }
  }
}
