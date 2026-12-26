import { X509Certificate } from "node:crypto";
import tls from "node:tls";
import { expect, it } from "vitest";

import { withoutExpired } from "./system-certificates";

it("leaves out a certificate once its end date has passed, and keeps one it can't read", () => {
  const [root = ""] = tls.rootCertificates;
  const ends = new X509Certificate(root).validToDate.getTime();
  const unreadable = "not a certificate";
  expect(withoutExpired([root, unreadable], ends)).toEqual([root, unreadable]);
  expect(withoutExpired([root, unreadable], ends + 1)).toEqual([unreadable]);
});
