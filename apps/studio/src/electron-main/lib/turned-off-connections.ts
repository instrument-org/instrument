import { captureServerException } from "./capture-server-exception";
import { hostClient, isWorkspaceNotStarted } from "./workspace-host-client";

/**
 * Forgets that an account was turned off, as signing out of it does, so a
 * sign-in again starts it on. The host keeps which connections are off.
 */
export async function forgetTurnedOff(id: string): Promise<void> {
  try {
    await hostClient().internal.models.forgetTurnedOff({ id });
  } catch (error) {
    if (!isWorkspaceNotStarted(error)) {
      captureServerException(error);
    }
  }
}
