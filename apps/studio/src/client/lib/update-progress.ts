/**
 * The line under an update on its way: time left and speed where the speed is
 * known, the size so far where it isn't yet, and the wait when nothing has
 * arrived for a while.
 */
export function downloadLine({
  progress,
  speed,
  waiting,
}: {
  progress: { total: number; transferred: number };
  speed?: number;
  waiting?: boolean;
}) {
  if (waiting) {
    return "Waiting for network";
  }
  if (speed && progress.total) {
    const left = (progress.total - progress.transferred) / speed;
    return `${timeLeft(left)} · ${formatSpeed(speed)}`;
  }
  if (progress.total) {
    return `${formatMegabytes(progress.transferred)} of ${formatMegabytes(progress.total)} MB`;
  }
  return "Downloading…";
}

/** In coarse steps, so the line doesn't tick every second. */
function timeLeft(seconds: number) {
  if (seconds < 60) {
    return "Less than a minute left";
  }
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) {
    return minutes === 1
      ? "About 1 minute left"
      : `About ${minutes} minutes left`;
  }
  const hours = Math.round(minutes / 60);
  return hours === 1 ? "About 1 hour left" : `About ${hours} hours left`;
}

// Decimal units, as Finder and the browsers' download lists count them.
function formatSpeed(bytesPerSecond: number) {
  if (bytesPerSecond < 1e6) {
    return `${Math.max(1, Math.round(bytesPerSecond / 1e3))} KB/s`;
  }
  const megabytes = bytesPerSecond / 1e6;
  return `${megabytes < 10 ? megabytes.toFixed(1) : Math.round(megabytes)} MB/s`;
}

function formatMegabytes(bytes: number) {
  return Math.round(bytes / 1e6).toString();
}
