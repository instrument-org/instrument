import type { BrowserTargetId } from "@instrument-org/workspace/electron";
import type { AuthInfo, Certificate, WebContents } from "electron";

import type { GuestCertificateRequest, GuestSignIn } from "@/shared/browser";

import { isPotentiallyTrustworthy } from "@/shared/potentially-trustworthy";

/** What a person typed into a site's sign-in dialog. */
export interface Credentials {
  password: string;
  username: string;
}

/**
 * What tabs' pages are waiting on the person for, each with the reply
 * Chromium is waiting for, in the order they were asked. A request is
 * answered once: by the person, or with nothing when its guest navigates
 * away, stops, or goes.
 */
export function createGuestRequests<Request, Answer>(onChange: () => void) {
  const pending = new Map<
    string,
    {
      guestId: number;
      reply: (answer?: Answer) => void;
      request: Request;
    }
  >();
  let next = 0;

  return {
    /** Records a request and answers its id. */
    add(
      guestId: number,
      request: Request,
      reply: (answer?: Answer) => void,
    ): string {
      next += 1;
      const id = String(next);
      pending.set(id, { guestId, reply, request });
      onChange();
      return id;
    },
    /**
     * Answers request `id`, with nothing for null (Cancel). False when it is
     * no longer waiting.
     */
    answer(id: string, answer: Answer | null): boolean {
      const waiting = pending.get(id);
      if (!waiting) {
        return false;
      }
      pending.delete(id);
      onChange();
      waiting.reply(answer ?? undefined);
      return true;
    },
    /** Cancels everything guest `guestId` is waiting on. */
    dropGuest(guestId: number) {
      const dropped = [...pending].filter(
        ([, waiting]) => waiting.guestId === guestId,
      );
      if (dropped.length === 0) {
        return;
      }
      for (const [id] of dropped) {
        pending.delete(id);
      }
      onChange();
      for (const [, { reply }] of dropped) {
        reply();
      }
    },
    /** The requests waiting, oldest first, as the window draws them. */
    list(): (Request & { id: string })[] {
      return [...pending].map(([id, { request }]) => ({ ...request, id }));
    },
  };
}

/**
 * The sign-ins pages are waiting on (HTTP basic or digest auth, or a proxy
 * asking). Credentials pass straight to Chromium, whose own auth cache is the
 * only place they are kept.
 */
export function createSignInRequests(onChange: () => void) {
  const requests = createGuestRequests<Omit<GuestSignIn, "id">, Credentials>(
    onChange,
  );
  return {
    ...requests,
    add(
      { guestId, ...request }: Omit<GuestSignIn, "id"> & { guestId: number },
      reply: (credentials?: Credentials) => void,
    ): string {
      return requests.add(guestId, request, reply);
    },
  };
}

export type SignInRequests = ReturnType<typeof createSignInRequests>;

/**
 * The certificates a person chose to trust anyway, by site and fingerprint,
 * for as long as the app runs, and the one each guest's page was last
 * refused, which "Continue" trusts. Nothing here is written to disk.
 */
export function createCertificateExceptions(onChange: () => void) {
  const allowed = new Set<string>();
  const refused = new Map<number, { fingerprint: string; host: string }>();
  const keyOf = (host: string, fingerprint: string) =>
    `${host}\n${fingerprint}`;

  return {
    /**
     * Whether trusted anyway: the page's own address only with a
     * certificate the person allowed for its site. The page's own refusal
     * is kept for "Continue"; anything the page loads with a bad
     * certificate is refused without one.
     */
    decide(
      guestId: number,
      url: string,
      fingerprint: string,
      isMainFrame: boolean,
    ): boolean {
      const host = URL.parse(url)?.host;
      if (!host) {
        return false;
      }
      if (allowed.has(keyOf(host, fingerprint))) {
        return true;
      }
      if (isMainFrame) {
        refused.set(guestId, { fingerprint, host });
      }
      return false;
    },
    /**
     * Trusts the certificate guest `guestId` was last refused, when it was
     * for `url`'s site. False when there is none to trust.
     */
    allowRefused(guestId: number, url: string): boolean {
      const host = URL.parse(url)?.host;
      const last = refused.get(guestId);
      if (!host || last?.host !== host) {
        return false;
      }
      refused.delete(guestId);
      allowed.add(keyOf(host, last.fingerprint));
      onChange();
      return true;
    },
    /**
     * Stops trusting every certificate let through for `host`, so its next
     * load meets the warning again. False when none was.
     */
    forgetHost(host: string): boolean {
      const keys = [...allowed].filter((key) => key.split("\n")[0] === host);
      for (const key of keys) {
        allowed.delete(key);
      }
      if (keys.length > 0) {
        onChange();
      }
      return keys.length > 0;
    },
    forgetGuest(guestId: number) {
      refused.delete(guestId);
    },
    /** The sites with a certificate trusted anyway, which the address field calls not secure. */
    hosts(): string[] {
      return [...new Set([...allowed].map((key) => key.split("\n")[0] ?? ""))]
        .filter(Boolean)
        .sort();
    },
  };
}

export type CertificateExceptions = ReturnType<
  typeof createCertificateExceptions
>;

/**
 * The sites asking which certificate to identify the person with, as a
 * browser's certificate picker does, answered with the fingerprint of the one
 * picked. The pick is kept by site for as long as the app runs, so the site's
 * next ask is answered with it; Cancel is not kept. Nothing here is written
 * to disk.
 */
export function createCertificateRequests(onChange: () => void) {
  const requests = createGuestRequests<
    Omit<GuestCertificateRequest, "id">,
    string
  >(onChange);
  const picked = new Map<string, string>();
  return {
    ...requests,
    /** The certificate picked for `site` earlier this run, when it is among `certificates`. */
    pickedFor(
      site: string,
      certificates: readonly Certificate[],
    ): Certificate | undefined {
      const fingerprint = picked.get(site);
      return certificates.find(
        (certificate) => certificate.fingerprint === fingerprint,
      );
    },
    remember(site: string, fingerprint: string) {
      picked.set(site, fingerprint);
    },
  };
}

export type CertificateRequests = ReturnType<typeof createCertificateRequests>;

/** What the picker shows of a certificate the person can identify themself with. */
function certificateChoiceOf(
  certificate: Certificate,
): GuestCertificateRequest["certificates"][number] {
  return {
    fingerprint: certificate.fingerprint,
    issuer: certificate.issuer.commonName || certificate.issuerName,
    subject: certificate.subject.commonName || certificate.subjectName,
    validExpiry: certificate.validExpiry,
  };
}

/** The site Chromium names as `host:port`, without the port when it is https's own. */
function certificateSiteOf(hostAndPort: string): string {
  return hostAndPort.replace(/:443$/, "");
}

/** The site a sign-in names: its host, and its port when not the scheme's own. */
export function signInSiteOf(authInfo: AuthInfo, url: string): string {
  const page = URL.parse(url);
  if (authInfo.isProxy) {
    return `${authInfo.host}:${authInfo.port}`;
  }
  const defaultPort = page?.protocol === "http:" ? 80 : 443;
  return authInfo.port && authInfo.port !== defaultPort
    ? `${authInfo.host}:${authInfo.port}`
    : authInfo.host;
}

/**
 * Whether Chromium's own sign-in dialog would leave out its "not private"
 * line (`LoginHandler::GetDialogStrings`): the address it names is
 * potentially trustworthy, the page's for a site and the proxy's for a proxy.
 * Electron does not say which scheme a proxy speaks, so a proxy is taken as
 * plain http, trustworthy only on localhost.
 */
export function isSignInTrustworthy(authInfo: AuthInfo, url: string): boolean {
  return isPotentiallyTrustworthy(
    authInfo.isProxy ? `http://${authInfo.host}:${authInfo.port}/` : url,
  );
}

/**
 * Asks the person for a guest's sign-ins and which certificate to identify
 * them with, and decides its certificate errors. A sign-in or certificate
 * ask still waiting is answered with nothing when the guest starts another
 * page, stops loading, or goes, since Chromium has given up on it by then.
 */
export function guardGuestSecurity(
  guest: WebContents,
  targetId: BrowserTargetId,
  {
    certificates,
    exceptions,
    signIns,
  }: {
    certificates: CertificateRequests;
    exceptions: CertificateExceptions;
    signIns: SignInRequests;
  },
) {
  const guestId = guest.id;
  guest.on("login", (event, details, authInfo, callback) => {
    event.preventDefault();
    signIns.add(
      {
        guestId,
        proxy: authInfo.isProxy,
        realm: authInfo.realm,
        site: signInSiteOf(authInfo, details.url),
        targetId,
        trustworthy: isSignInTrustworthy(authInfo, details.url),
      },
      (credentials) => {
        if (credentials) {
          callback(credentials.username, credentials.password);
        } else {
          callback();
        }
      },
    );
  });
  guest.on(
    "certificate-error",
    (event, url, _error, certificate, callback, isMainFrame) => {
      event.preventDefault();
      const allow = exceptions.decide(
        guestId,
        url,
        certificate.fingerprint,
        isMainFrame,
      );
      // Answered on a later turn: answering frees Chromium's request, and
      // Electron then emits the same event on `app` with that request's URL,
      // which crashes main natively (`App::AllowCertificateError`).
      setImmediate(() => {
        callback(allow);
      });
    },
  );
  // Chromium sends the first certificate on its own unless this is
  // prevented, and names the site as `host:port`. It never asks with none to
  // pick from; with one, sending it is still the person's call, as in a
  // browser.
  guest.on(
    "select-client-certificate",
    (event, hostAndPort, list, callback) => {
      event.preventDefault();
      // Electron's type leaves out that the callback also takes nothing,
      // which sends no certificate (`OnClientCertificateSelected`).
      const reply = callback as (certificate?: Certificate) => void;
      const site = certificateSiteOf(hostAndPort);
      const earlier = certificates.pickedFor(site, list);
      if (earlier) {
        reply(earlier);
        return;
      }
      certificates.add(
        guestId,
        { certificates: list.map(certificateChoiceOf), site, targetId },
        (fingerprint) => {
          const certificate = list.find(
            (each) => each.fingerprint === fingerprint,
          );
          if (certificate) {
            certificates.remember(site, certificate.fingerprint);
          }
          reply(certificate);
        },
      );
    },
  );
  const drop = () => {
    signIns.dropGuest(guestId);
    certificates.dropGuest(guestId);
  };
  guest.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) {
      drop();
    }
  });
  guest.on("did-stop-loading", drop);
  guest.once("destroyed", () => {
    drop();
    exceptions.forgetGuest(guestId);
  });
}
