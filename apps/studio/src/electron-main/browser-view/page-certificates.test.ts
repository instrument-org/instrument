import { type Certificate } from "electron";
import { describe, expect, it } from "vitest";

import { createPageCertificates } from "./page-certificates";

const certificateFor = (commonName: string) =>
  ({
    fingerprint: `sha256/${commonName}`,
    issuer: { commonName: "Example CA", organizations: [] },
    issuerName: "Example CA",
    subject: { commonName },
    subjectName: commonName,
    validExpiry: 1_800_000_000,
    validStart: 1_700_000_000,
  }) as unknown as Certificate; // Only the fields the store reads.

describe("page certificates", () => {
  it("keeps what the site card shows, dates in ms", () => {
    const certificates = createPageCertificates();
    certificates.note("www.example.com", certificateFor("www.example.com"));
    expect(certificates.of("www.example.com")).toMatchInlineSnapshot(`
      {
        "fingerprint": "sha256/www.example.com",
        "issuedBy": "Example CA",
        "issuedTo": "www.example.com",
        "validExpiry": 1800000000000,
        "validStart": 1700000000000,
      }
    `);
    expect(certificates.of("other.example")).toBeUndefined();
  });

  it("drops the host seen longest ago past a few hundred", () => {
    const certificates = createPageCertificates();
    for (let index = 0; index <= 300; index += 1) {
      certificates.note(`host${index}.example`, certificateFor(`${index}`));
    }
    certificates.note("host1.example", certificateFor("1"));
    certificates.note("new.example", certificateFor("new"));
    expect(certificates.of("host0.example")).toBeUndefined();
    expect(certificates.of("host2.example")).toBeUndefined();
    expect(certificates.of("host1.example")).toBeDefined();
    expect(certificates.of("new.example")).toBeDefined();
  });
});
