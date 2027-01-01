import { aboutFile, fileLine } from "@/client/components/toast-leads";
import { downloadBlob } from "@/client/lib/download-blob";
import { toast } from "@/client/lib/toast";
import { nameOnDisk } from "@instrument-org/shared";

import { type EditedPdf, writePdf } from "./pdf-edits";

const toastId = (hostPath: string) => `pdf-edits:${hostPath}`;

/** Asks where to save the edited file, beside the one it was made from. */
export function savePdfCopy(hostPath: string, data: Uint8Array<ArrayBuffer>) {
  downloadBlob({
    blob: new Blob([data], { type: "application/pdf" }),
    filename: nameOnDisk(hostPath),
    hostPath,
    url: "",
  });
}

function saveCopyAction(hostPath: string, data: Uint8Array<ArrayBuffer>) {
  return {
    label: "Save a copy",
    onClick: () => {
      savePdfCopy(hostPath, data);
    },
  };
}

/** The file was left with edits that are not in it. */
export function sayUnsaved(hostPath: string, edited: EditedPdf) {
  toast("Unsaved changes", {
    ...aboutFile({ path: hostPath }),
    action: {
      label: "Save",
      onClick: () => {
        void writePdf(hostPath, edited).then(
          (written) => {
            if (written.ok) {
              toast("Changes saved", aboutFile({ path: hostPath }));
            } else {
              sayChangedOnDisk(hostPath, edited.data);
            }
          },
          (error: unknown) => {
            sayNotSaved(hostPath, edited.data, error);
          },
        );
      },
    },
    description: "Your changes will be here when you open the file again.",
    id: toastId(hostPath),
  });
}

/** The file is open again, with the edits a toast was offering to save. */
export function dismissUnsaved(hostPath: string) {
  toast.dismiss(toastId(hostPath));
}

/** Something else has written the file since the person began to edit it. */
export function sayChangedOnDisk(
  hostPath: string,
  data: Uint8Array<ArrayBuffer>,
) {
  toast.warning("This file has changed since you opened it", {
    action: saveCopyAction(hostPath, data),
    description: "Save a copy to keep both versions.",
    id: toastId(hostPath),
    line: fileLine({ path: hostPath }),
  });
}

export function sayNotSaved(
  hostPath: string,
  data: null | Uint8Array<ArrayBuffer>,
  cause: unknown,
) {
  toast.error("Couldn’t save the file", {
    ...(data && { action: saveCopyAction(hostPath, data) }),
    cause,
    line: fileLine({ path: hostPath }),
  });
}

export function sayDiscarded(hostPath: string, restore: () => void) {
  toast("Changes discarded", {
    ...aboutFile({ path: hostPath }),
    action: { label: "Undo", onClick: restore },
  });
}
