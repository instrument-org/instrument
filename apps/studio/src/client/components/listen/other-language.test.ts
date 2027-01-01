import { expect, it } from "vitest";

import { otherLanguageOf } from "./other-language";

it.each([
  ["a word", "Done."],
  ["a short line it takes for another language", "Mix flour, butter, sugar."],
  [
    "English about other places",
    "I emailed José García and Müller GmbH about the São Paulo invoice.",
  ],
  [
    "English that quotes Spanish",
    "The Spanish for “where is the station” is “¿dónde está la estación?”, and people often answer “todo recto”.",
  ],
  ["no letters", "42"],
])("reads %s", async (_, text) => {
  expect(await otherLanguageOf(text)).toBeUndefined();
});

it.each([
  ["Spanish", "Sí, ya está todo listo."],
  ["Portuguese", "Enviei a fatura para a equipe hoje de manhã bem cedo."],
  ["German", "Ich habe die Rechnung an das Team geschickt und warte."],
  ["Japanese", "会議の要約です。"],
  ["Hindi", "मैंने आज सुबह टीम को चालान भेजा।"],
])("names %s", async (language, text) => {
  expect(await otherLanguageOf(text)).toBe(language);
});
