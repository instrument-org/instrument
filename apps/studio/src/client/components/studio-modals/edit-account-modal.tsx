import { editAccountModalAtom } from "@/client/atoms/edit-account-modal";
import { AccountDialog } from "@/client/components/window/account-dialog";
import {
  findApp,
  useAppsBySlug,
} from "@/client/components/window/apps-by-slug";
import { rpcClient } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";
import { useAtom } from "jotai";

/** An account's name and mark, opened with `openEditAccount`. */
export function EditAccountModal() {
  const [editing, setEditing] = useAtom(editAccountModalAtom);
  const apps = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
  const drawn = useAppsBySlug();
  const app = editing === null ? undefined : findApp(apps.data, editing.slug);
  if (app === undefined) {
    return null;
  }
  return (
    <AccountDialog
      app={app}
      onOpenChange={(open) => {
        if (!open) {
          setEditing(null);
        }
      }}
      open
      serviceIcon={drawn.get(app.slug)?.icon}
      serviceSite={drawn.get(app.slug)?.site}
    />
  );
}
