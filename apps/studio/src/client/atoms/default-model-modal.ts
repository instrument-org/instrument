import type { LastConnection } from "@/client/components/setup/last-connection";

import { studioModalAtom } from "@/client/atoms/studio-modal";
import { getDefaultStore } from "jotai";

export const defaultModelModalAtom = studioModalAtom<{
  connection: LastConnection;
}>();

/**
 * Asks for the default model once `connection` was made somewhere with no
 * model step of its own (Settings, an AI's page, a plan that started on the
 * website).
 */
export function openDefaultModelModal(connection: LastConnection) {
  getDefaultStore().set(defaultModelModalAtom, { connection });
}
