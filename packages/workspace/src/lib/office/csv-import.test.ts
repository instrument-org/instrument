import { expect, it } from "vitest";

import { csvImport } from "./csv-import";

const read = (text: string) => csvImport(new TextEncoder().encode(text));

it("keeps columns of codes, phone numbers and long numbers as text", () => {
  expect(
    read(
      'Name,Zip,Phone,Order,Part,Price\n"Ada, Ltd",10001,+441234567,5,12E4,2.50\nBo,02139,0044123456789,4111111111111111234,7,-0.5\n',
    ),
  ).toEqual({
    filter: "CSV:44,34,76,1,2/2/3/2/4/2/5/2,1033,false,false",
    textColumns: ["Zip", "Phone", "Order", "Part"],
  });
});

it.each([
  ["times, dates, signs and decimals", "a,b,c,d\n00:15,01/02/2026,+5,0.25\n"],
  ["a quoted field over two lines", 'a,b\n"x\n007",1\n'],
])("leaves %s to be read as they are", (_, text) => {
  expect(read(text)).toEqual({
    filter: "CSV:44,34,76,1,,1033,false,false",
    textColumns: [],
  });
});

it.each([
  [
    "semicolons with decimal commas",
    "Name;Sum\nBo;1.234,50\nAl;0,5\n",
    59,
    1031,
  ],
  ["semicolons with decimal points", "Name;Sum\nBo;1,5\nAl;12.5\n", 59, 1033],
  ["semicolons with no decimals", "Name;Sum\nBo;1.234\n", 59, 1033],
  ["tabs", "Name\tSum\nBo\t1,250\n", 9, 1033],
  ["commas inside quotes", '"a,b";c\n"d,e";f\n', 59, 1033],
  ["one column", "Name\nBo\n", 44, 1033],
])("reads %s", (_, text, separator, language) => {
  expect(read(text).filter).toBe(
    `CSV:${separator},34,76,1,,${language},false,false`,
  );
});

it.each([
  ["Windows-1252", Buffer.from("Name,Zip\nJürgen,007\n", "latin1"), 1],
  ["UTF-16", Buffer.from("\uFEFFName,Zip\nJürgen,007\n", "utf16le"), 65_535],
])("reads a %s file", (_, bytes, charset) => {
  expect(csvImport(bytes)).toEqual({
    filter: `CSV:44,34,${charset},1,2/2,1033,false,false`,
    textColumns: ["Zip"],
  });
});

it("reads a file with a quote that is never closed", () => {
  expect(read(`Name,Zip\nAda,007\n"Bo,1\n${"x".repeat(10_000_000)}\n`)).toEqual(
    {
      filter: "CSV:44,34,76,1,2/2,1033,false,false",
      textColumns: ["Zip"],
    },
  );
});
