import {
  type AIGatewayModelURI,
  readModelURI,
} from "@instrument-org/ai-gateway";

import { type DeviceId } from "../../schemas/device-id";
import { listComputers } from "../computers";
import { type ListedModelRef } from "./tasks-elsewhere";

/**
 * A model of this computer as another one lists it, by its kind of provider
 * and id; none where that computer lists no such model, which leaves the
 * choice to it.
 */
export async function listedOn(
  device: DeviceId,
  uri: AIGatewayModelURI.Type,
): Promise<ListedModelRef | undefined> {
  const computer = (await listComputers()).find(
    (each) => each.device === device,
  );
  const own = readModelURI(uri);
  const listed =
    own &&
    computer?.models?.find(
      ({ id, provider }) => id === own.canonicalId && provider === own.provider,
    );
  return listed
    ? { id: listed.id, name: listed.name, provider: listed.provider }
    : undefined;
}
