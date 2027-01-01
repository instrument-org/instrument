import { describe, expect, it } from "vitest";

import { textOfSource } from "./mail-source";

const headers = `Received: from mail.example.test
From: Nora Vale <nora@example.test>
Subject: Greenhouse
MIME-Version: 1.0
`;

describe("textOfSource", () => {
  it.each([
    [
      "one plain part, its lines ended as mail ends them",
      `${headers}Content-Type: text/plain\n\nHello,\nsee you there.\n`.replaceAll(
        "\n",
        "\r\n",
      ),
      "Hello,\nsee you there.",
    ],
    [
      "quoted-printable, in the charset it names",
      `${headers}Content-Type: text/plain; charset=iso-8859-1\nContent-Transfer-Encoding: quoted-printable\n\nCr=E8me br=\n=FBl=E9e\n`,
      "Crème brûlée",
    ],
    [
      "quoted-printable wrapped after a space, which stays",
      `${headers}Content-Type: text/html\nContent-Transfer-Encoding: quoted-printable\n\n<p>The time =\nfor all, by <a =\nhref=3D"https://example.test">bus</a></p>`,
      "The time for all, by bus",
    ],
    [
      "base64, cut short inside a group",
      `${headers}Content-Type: text/plain; charset="utf-8"\nContent-Transfer-Encoding: base64\n\n${btoa("Bring the seeds").slice(0, 17)}`,
      "Bring the se",
    ],
    [
      "8-bit text, which Mail gives a character for each byte",
      `${headers}Content-Type: text/plain; charset=utf-8\nContent-Transfer-Encoding: 8bit\n\nCaf\u00C3\u00A9 \u00E2\u0080\u0093 noon`,
      "Café – noon",
    ],
    [
      "HTML alone",
      `${headers}Content-Type: text/html\n\n<head><title>x</title><style>p{}</style></head><p>Tea &amp; cake</p><p>at<br>four</p>`,
      "Tea & cake\nat\nfour",
    ],
  ])("reads %s", (_, source, expected) => {
    expect(textOfSource(source)).toBe(expected);
  });

  it("takes the plain words once, and none of what is attached", () => {
    const source = `${headers}Content-Type: multipart/mixed;
 boundary="MIX"

A preamble no one sees.
--MIX
Content-Type: multipart/alternative; boundary=ALT

--ALT
Content-Type: text/html

<p>The budget is <b>attached</b>, in color.</p>
--ALT
Content-Type: text/plain

The budget is attached.
--ALT--
--MIX
Content-Type: text/plain; name="notes.txt"
Content-Disposition: attachment; filename="notes.txt"

Not part of the message.
--MIX
Content-Type: application/octet-stream
Content-Disposition: attachment; filename="empty.dat"
Content-Transfer-Encoding: base64


--MIX
Content-Type: text/plain

Sent from the shed
--MIX--
`;
    expect(textOfSource(source)).toBe(
      "The budget is attached.\n\nSent from the shed",
    );
  });
});
