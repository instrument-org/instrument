import { openLogin } from "@/client/atoms/login-modal";
import { useProviderSwitch } from "@/client/components/settings/provider-switch";
import { useManageConnection } from "@/client/hooks/use-manage-connection";
import { useSignInAgain } from "@/client/hooks/use-sign-in-again";
import { openPlans } from "@/client/lib/billing-website";
import { type ModelAction, type ModelNotice } from "@/client/lib/model-status";

/**
 * Does what a model's notice offers, wherever it is shown. Choosing and
 * switching are the surface's own, since each keeps its model its own way.
 */
export function useModelActions({
  onChoose,
  onRetry,
  onSwitch,
  onSwitchImage,
}: {
  onChoose: () => void;
  onRetry: () => void;
  onSwitch: (action: Extract<ModelAction, { kind: "switch" }>) => void;
  onSwitchImage?: (
    action: Extract<ModelAction, { kind: "switch-image" }>,
  ) => void;
}) {
  const manageConnection = useManageConnection();
  const providerSwitch = useProviderSwitch();
  const signInAgain = useSignInAgain();
  return {
    act: (action: ModelAction) => {
      switch (action.kind) {
        case "add-provider": {
          openLogin();
          break;
        }
        case "choose": {
          onChoose();
          break;
        }
        case "enable": {
          providerSwitch.setEnabled(action.id, true);
          break;
        }
        case "log-in": {
          openLogin({ instrumentOnly: true });
          break;
        }
        case "replace-key": {
          manageConnection(action.id, { replacesKey: true });
          break;
        }
        case "retry": {
          onRetry();
          break;
        }
        case "see-plans": {
          openPlans();
          break;
        }
        case "sign-in": {
          if (signInAgain.waiting(action.account)) {
            signInAgain.cancel(action.account);
            break;
          }
          signInAgain.signIn(action.account, action.accountId);
          break;
        }
        case "switch": {
          onSwitch(action);
          break;
        }
        case "switch-image": {
          onSwitchImage?.(action);
          break;
        }
      }
    },
    /** The notice with its sign-in as Cancel, while the one it started waits on the browser. */
    withCancel: (notice: ModelNotice): ModelNotice =>
      notice.action?.kind === "sign-in" &&
      signInAgain.waiting(notice.action.account)
        ? { ...notice, action: { ...notice.action, label: "Cancel" } }
        : notice,
  };
}
