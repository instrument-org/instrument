import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/client/components/ui/alert-dialog";
import { APP_NAME } from "@instrument-org/shared";
import {
  CLOUD_SERVICE_NAMES,
  type CloudService,
} from "@instrument-org/workspace/client";

/**
 * Asked before setup makes an Instrument folder where a cloud service syncs
 * and none is: the service says nothing of one another computer made that
 * hasn't arrived, and making a second there keeps the two apart for good
 * (`workspaces.mayArrive`). Neither answer is Return's, so none is given by
 * accident; Esc goes back to the folder with nothing made.
 */
export function OtherComputerQuestion({
  onCreate,
  onOpenChange,
  onWait,
  open,
  service,
}: {
  onCreate: () => void;
  onOpenChange: (open: boolean) => void;
  onWait: () => void;
  open: boolean;
  service: CloudService;
}) {
  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            Do you already use {APP_NAME} on another computer?
          </AlertDialogTitle>
          <AlertDialogDescription>
            If you do, your chats and projects will show up here once your{" "}
            {APP_NAME} folder syncs
            {service === "other" ? "" : ` from ${CLOUD_SERVICE_NAMES[service]}`}
            .
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogAction onClick={onCreate} variant="outline">
            No, create a new folder
          </AlertDialogAction>
          <AlertDialogAction onClick={onWait} variant="outline">
            Yes, wait for my folder
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
