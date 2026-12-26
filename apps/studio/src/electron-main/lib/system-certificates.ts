import { X509Certificate } from "node:crypto";
import tls from "node:tls";

import { logger } from "./electron-logger";

/**
 * Adds the certificates this computer trusts to the ones Node trusts, so the
 * main process's requests get through a company network that inspects TLS
 * with its own root, as Chromium's already do. Node otherwise trusts only
 * its bundled list, and every model call there fails with
 * `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`. Reading the system store takes about
 * 12 ms, and it runs before the first connection.
 *
 * Expired ones are left out. Windows keeps them in its store, and Electron's
 * TLS can build a site's chain through one where a current certificate would
 * do, failing the connection with `CERT_HAS_EXPIRED`.
 */
export function trustSystemCertificates() {
  try {
    const bundled = tls.getCACertificates("default");
    const system = tls.getCACertificates("system");
    const current = withoutExpired(system, Date.now());
    tls.setDefaultCACertificates([...new Set([...bundled, ...current])]);
    logger.info(
      `Trusting ${current.length} certificates from the system store, ${system.length - current.length} expired left out`,
    );
  } catch (error) {
    logger.warn("Couldn't read the system's certificates", error);
  }
}

/** The certificates still in date at `now`, and any whose dates can't be read. */
export function withoutExpired(certificates: string[], now: number) {
  return certificates.filter((pem) => {
    try {
      return new X509Certificate(pem).validToDate.getTime() >= now;
    } catch {
      return true;
    }
  });
}
