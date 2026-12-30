import { X509Certificate } from "node:crypto";
import tls from "node:tls";

/**
 * Adds the certificates this computer trusts to the ones Node trusts in this
 * process, so its requests get through a company network that inspects TLS
 * with its own root, as Chromium's already do. Node otherwise trusts only
 * its bundled list, and every model call there fails with
 * `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`. Main, the workspace's host process and
 * the shell's process each call it, before their first connection. Reading the
 * system store takes about 12 ms.
 *
 * Expired ones are left out. Windows keeps them in its store, and Electron's
 * TLS can build a site's chain through one where a current certificate would
 * do, failing the connection with `CERT_HAS_EXPIRED`.
 */
export function trustSystemCertificates(
  log: Pick<Console, "info" | "warn">,
): void {
  try {
    const bundled = tls.getCACertificates("default");
    const system = tls.getCACertificates("system");
    const current = withoutExpired(system, Date.now());
    tls.setDefaultCACertificates([...new Set([...bundled, ...current])]);
    log.info(
      `Trusting ${current.length} certificates from the system store, ${system.length - current.length} expired left out`,
    );
  } catch (error) {
    log.warn("Couldn't read the system's certificates", error);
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
