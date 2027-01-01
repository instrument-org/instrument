import { InstrumentLead } from "@/client/components/toast-brand-leads";
import { toast } from "@/client/lib/toast";
import { downloadLine } from "@/client/lib/update-progress";
import { useAtomValue } from "jotai";
import { useEffect, useState } from "react";

import { voiceDownloadAtom } from "./player";

const TOAST_ID = "voice-download";
/** Longer than it takes to fail with no connection, which has a toast of its own. */
const SHOW_AFTER_MS = 500;
/** A voice alone is a quarter of a megabyte, here before a toast could be read. */
const LEAST_SHOWN_BYTES = 5e6;

/** The voice's download while something in this window waits to be read in it, as an update's shows. */
export function VoiceDownloadToast() {
  const download = useAtomValue(voiceDownloadAtom);
  const isLarge =
    download !== undefined && download.progress.total > LEAST_SHOWN_BYTES;
  const [isShown, setIsShown] = useState(false);
  useEffect(() => {
    if (!isLarge) {
      return;
    }
    const timeout = setTimeout(() => {
      setIsShown(true);
    }, SHOW_AFTER_MS);
    return () => {
      clearTimeout(timeout);
      setIsShown(false);
      toast.dismiss(TOAST_ID);
    };
  }, [isLarge]);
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
  return null;
}
