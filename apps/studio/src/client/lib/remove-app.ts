import { rpcClient } from "@/client/rpc/client";
import { captureException } from "@/client/lib/capture-exception";

/**
 * Takes an app out of the workspace, or one of its further connections, and
 * lets the connect banner offer its service again where the whole app went.
 */
export async function removeApp({ slug }: { slug: string }): Promise<void> {
  const { service } = await rpcClient.workspace.apps.remove.call({ slug });
  if (service !== undefined) {
    // The app is gone whether or not the banner hears of it.
    await rpcClient.apps.connectBannerServiceRemoved
      .call({ service })
      .catch(captureException);
  }
}
