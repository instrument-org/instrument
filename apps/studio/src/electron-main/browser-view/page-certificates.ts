import { type Certificate } from "electron";

/** What the site card says about a site's certificate. */
export type PageCertificate = {
  /** SHA-256 of the certificate, as Chromium names it (`sha256/<base64>`). */
  fingerprint: string;
  issuedBy: string;
  issuedTo: string;
  /** When it stops being valid, in ms since the epoch. */
  validExpiry: number;
  /** When it starts being valid, in ms since the epoch. */
  validStart: number;
};

/** How many hosts' certificates are kept, the least recently seen dropped first. */
const KEPT = 300;

/**
 * The certificate each host last presented to the browser, as its connection
 * was verified, for the site card. Only the newest few hundred hosts are
 * kept, and nothing is written to disk.
 */
export function createPageCertificates() {
  const byHost = new Map<string, PageCertificate>();
  return {
    note(hostname: string, certificate: Certificate) {
      byHost.delete(hostname);
      byHost.set(hostname, {
        fingerprint: certificate.fingerprint,
        issuedBy:
          certificate.issuer.commonName ||
          certificate.issuer.organizations[0] ||
          certificate.issuerName,
        issuedTo: certificate.subject.commonName || certificate.subjectName,
        validExpiry: certificate.validExpiry * 1000,
        validStart: certificate.validStart * 1000,
      });
      if (byHost.size > KEPT) {
        const oldest = byHost.keys().next().value;
        if (oldest !== undefined) {
          byHost.delete(oldest);
        }
      }
    },
    of(hostname: string): PageCertificate | undefined {
      return byHost.get(hostname);
    },
  };
}

/** The certificates the browser's pages were served with this run. */
export const pageCertificates = createPageCertificates();
