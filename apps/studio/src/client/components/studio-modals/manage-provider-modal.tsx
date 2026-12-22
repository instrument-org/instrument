import { manageProviderModalAtom } from "@/client/atoms/manage-provider-modal";
import { AIProviderEditDialog } from "@/client/components/ai-provider-edit-dialog";
import { useModalBack } from "@/client/hooks/use-modal-back";
import { useAtom } from "jotai";

/** A saved key's or a server's own sheet, from Settings or from where it failed. */
export function ManageProviderModal() {
  const [managing, setManaging] = useAtom(manageProviderModalAtom);
  const close = () => {
    setManaging(null);
  };
  useModalBack(close, managing !== null);
  return (
    managing && (
      <AIProviderEditDialog
        config={managing.config}
        key={managing.config.id}
        onOpenChange={(open) => {
          if (!open) {
            close();
          }
        }}
        onSuccess={close}
        open
        replacesKey={managing.replacesKey}
      />
    )
  );
}
