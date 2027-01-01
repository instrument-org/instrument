import { InstrumentLead } from "@/client/components/toast-brand-leads";
import { toast } from "@/client/lib/toast";
import { downloadLine } from "@/client/lib/update-progress";
import { useAtomValue } from "jotai";
import { useEffect } from "react";

import { voiceDownloadAtom } from "./player";

const TOAST_ID = "voice-download";
/** A voice alone is a quarter of a megabyte, here before a toast could be read. */
const LEAST_SHOWN_BYTES = 5e6;

/** The voice's download while something in this window waits to be read in it, as an update's shows. */
export function VoiceDownloadToast() {
  const download = useAtomValue(voiceDownloadAtom);
  const isShown =
    download !== undefined && download.progress.total > LEAST_SHOWN_BYTES;
  useEffect(() => {
    if (download && isShown) {
      const { total, transferred } = download.progress;
      toast.loading("Downloading the voice", {
        id: TOAST_ID,
        lead: <InstrumentLead />,
        line: downloadLine(download),
        progress: (transferred / total) * 100,
      });
    }
  }, [download, isShown]);
  useEffect(
    () => () => {
      if (isShown) {
        toast.dismiss(TOAST_ID);
      }
    },
    [isShown],
  );
  return null;
}
