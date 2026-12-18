/**
 * Files Print… sends to the printer as they are on disk: on the Mac through
 * the helper's PDFKit, elsewhere a PDF through Chromium's own PDF printing
 * and a picture Chromium draws. The rest are drawn by the app's own viewers
 * and have nothing to print as a file.
 */
const PRINTABLE_FILE = /\.(?:avif|bmp|gif|jpe?g|pdf|png|svg|webp)$/i;

export function isPrintableFile(path: string): boolean {
  return PRINTABLE_FILE.test(path);
}
