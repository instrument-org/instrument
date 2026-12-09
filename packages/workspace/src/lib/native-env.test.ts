import { describe, expect, it, vi } from "vitest";

import { withSystemCertificates, withSystemProxy } from "./native-env";

const proxyNamed = () => "http://corp:8080";

describe("withSystemProxy", () => {
  it("leaves the environment as it is when the system names no proxy", () => {
    const env = { HOME: "/home/mac-user", PATH: "/usr/bin" };
    expect(withSystemProxy(env, () => undefined)).toEqual(env);
  });

  it("adds the proxy the system names for the outside web, loopback going direct", () => {
    const proxyFor = vi.fn(proxyNamed);
    expect(withSystemProxy({ PATH: "/usr/bin" }, proxyFor))
      .toMatchInlineSnapshot(`
        {
          "HTTPS_PROXY": "http://corp:8080",
          "HTTP_PROXY": "http://corp:8080",
          "NO_PROXY": "localhost,127.0.0.1,::1",
          "PATH": "/usr/bin",
          "http_proxy": "http://corp:8080",
          "https_proxy": "http://corp:8080",
          "no_proxy": "localhost,127.0.0.1,::1",
        }
      `);
    expect(proxyFor).toHaveBeenCalledWith("https://pypi.org/");
  });

  it.each([
    { https_proxy: "http://mine:3128" },
    { ALL_PROXY: "socks5://mine:1080" },
  ])("keeps a proxy already set: %o", (own) => {
    const env = { PATH: "/usr/bin", ...own };
    expect(withSystemProxy(env, proxyNamed)).toEqual(env);
  });

  it("keeps the hosts already set to go direct", () => {
    const env = withSystemProxy({ no_proxy: ".internal" }, proxyNamed);
    expect(env.no_proxy).toBe(".internal");
    expect(env.NO_PROXY).toBeUndefined();
    expect(env.HTTPS_PROXY).toBe("http://corp:8080");
  });
});

describe("withSystemCertificates", () => {
  const written = () => "/runtime/preload/certificates.pem";

  it("names the certificates the computer trusts", () => {
    expect(withSystemCertificates({ PATH: "/usr/bin" }, written)).toEqual({
      PATH: "/usr/bin",
      SSL_CERT_FILE: "/runtime/preload/certificates.pem",
    });
  });

  it.each([
    { SSL_CERT_FILE: "/etc/corp.pem" },
    { ssl_cert_file: "/etc/corp.pem" },
  ])("keeps a certificate file already set: %o", (own) => {
    const env = { PATH: "/usr/bin", ...own };
    expect(withSystemCertificates(env, written)).toEqual(env);
  });

  it("leaves the environment as it is when no file was written", () => {
    const env = { PATH: "/usr/bin" };
    expect(withSystemCertificates(env, () => undefined)).toEqual(env);
  });
});
