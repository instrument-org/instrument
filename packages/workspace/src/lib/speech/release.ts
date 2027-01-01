// The speech model and voices the app makes speech with, and the hashes and
// sizes that pin them: Gradium's Phonon, English, 31 million parameters, with
// its weights stored in 8 bits. The app downloads them (`download.ts`), and a
// checkout has them from apps/studio/scripts/download-speech.ts, each checked
// against these. The engine that runs it is the `phonon-tts` package, whose
// exact version is in this package's package.json: test a new engine with this
// model, and a new model with that engine.

import type { SpeechVoiceId } from "@instrument-org/shared/speech";
import { createHash } from "node:crypto";

type PinnedFile = { bytes: number; file: string; sha256: string };

export const SPEECH_MODEL = {
  files: {
    // First, so the mirror never has the model without it.
    LICENSE: {
      bytes: 11_357,
      file: "LICENSE",
      sha256:
        "c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4",
    },
    "config.json": {
      bytes: 4_634,
      file: "config.json",
      sha256:
        "b5d0f88353638370d94035b7d73d7d6577c0554d78f8d7ecfd40490aae39ae85",
    },
    "model.gguf": {
      bytes: 64_512_352,
      file: "model.q8.gguf",
      sha256:
        "a7d9aad2cd6dc66473f24a08bc6d2939030ef4d751ef82349361fbef3272dbae",
    },
    "tokenizer.json": {
      bytes: 277_967,
      file: "tokenizer.json",
      sha256:
        "691a00068fa7b989f2f3e5ae5daa2d1a5bb319f2d5360deafcfb19a8bb6e7936",
    },
  } satisfies Record<string, PinnedFile>,
  repository: "gradium/phonon-31m-en",
  revision: "a924866d9e6e2ad91fc3c797d3ef28587f021026",
};

/** Each voice's file, named by the id its maker gave it. */
const SPEECH_VOICE_FILES: Record<SpeechVoiceId, Omit<PinnedFile, "bytes">> = {
  zoey: {
    file: "NbpkqMVS3CJeq2j8",
    sha256: "97c7f8c253413574406ab80dd23f49c3ebb2517163b00a9bf86b9c4cf43e7e23",
  },
  juniper: {
    file: "NIWIOv5vTi5eRMj8",
    sha256: "444378eb06b7c492b86e8fc7d13e4db1a3c0cf3e68891a960bf6f0a41a13ef35",
  },
  everly: {
    file: "vjFyp2BcCyTlUmYb",
    sha256: "958ea94da14f46dd48c7f64adac11ed2ad2aa45f7ccd165dfebab5272664402e",
  },
  harper: {
    file: "4SZHfMpw-p46Ywgs",
    sha256: "6b3da6e2d796a20c51af892c482bd6509fb88267a221aff83c870843dee2a123",
  },
  hadley: {
    file: "bXwrkHhURL1VFJdG",
    sha256: "a879938aa9a2df0a8220bdadef88137929f71e887bd91e7db205bd5fa11661d2",
  },
  delia: {
    file: "nGzMHMPAWGaJFHOo",
    sha256: "a0c3dcb91b2247eca56536be9ae8e8becc1c807b1136c5fe101552d6a155b24a",
  },
  easton: {
    file: "LMDIYE0Oa377Qh6Z",
    sha256: "45c582673cb20edb04ddcca2b5a8865ddfb0a82599efadb269021e87d20fbdd4",
  },
  micah: {
    file: "40QrMVgAxFiUnP9f",
    sha256: "0de1098d1051686a138d068e83ff09deb5053328bc74ec9541a1fdb90bfc24da",
  },
  trevor: {
    file: "0zLApsZfVLLNaEGl",
    sha256: "dc1341c8937af5534e6bbcc5c0fc5e7c10312229b59061228074f93683fe2261",
  },
  russell: {
    file: "_6Aslh2DxfmnRLmP",
    sha256: "beae9e4030efce0a935fcb0f807dc0784d598bcaa87ad4aacb047436b1eaa411",
  },
  preston: {
    file: "qIxlZ7Ei8KvWlyQH",
    sha256: "6e04b84d3ae8751b22bca0a4f63936f9cb648f4f2182b2d0788071ea1c0b68a1",
  },
  miles: {
    file: "d9XCyhjo4JhkHF1d",
    sha256: "eab20e4f159b48cfbc01b1885804e24f681f80e7a64f909182763a4e3361bee8",
  },
  sterling: {
    file: "6MFfc37kq0sBjBjy",
    sha256: "0447c106505097813fd0101518973934e288341b187adbfb2d0bf9b4c9a0c02e",
  },
  marlowe: {
    file: "Bla6SbVMczYnOhfK",
    sha256: "f739e8c4c76ee7f92e7c94a82002748c8cd22e99582ac49f7b9b94cd63786e18",
  },
  brooklyn: {
    file: "D6COLz20Hw7uh3UK",
    sha256: "b7bf782fc1bc8b4f6200becee34d2b40f97a11bdcea0d0385e0880a3d70fda8f",
  },
  maeve: {
    file: "6PWnV0Nq4wu7RVBT",
    sha256: "56494ee67d533ad227ff0dfd0b1c13ff5aa91f1ad6e596e66c2986ba3005e844",
  },
  freya: {
    file: "GgfEkEJtxZR7gnpy",
    sha256: "eb3cd47418349e618408c16bea7153988b3ad04b41a6033039dd474a9a4dcd23",
  },
  pippa: {
    file: "uem82D50GRv2Dwma",
    sha256: "d41a8f01d6e33450f1ce062d332914da10beee99e585dab531750706f187c48a",
  },
  "elodie-rose": {
    file: "y9bQqIDnyxwqK01t",
    sha256: "21eade9d83b2e66b9364e1b6cd999a3a6704c000a71f27f34e05ace5cdfd58bb",
  },
  imogen: {
    file: "gDT1nz7Ie36ZhL-C",
    sha256: "1980ab3c35fa98a25b5f3b5e643fd852e14ca8a12a4a26b06aaf1abf2a8c68b1",
  },
  lottie: {
    file: "m9MxpY6IUGXtWp76",
    sha256: "a906ebf17e43fded12b3d6bd077abb2df33bc86eff51c1beeb82e5d416527db3",
  },
  alfie: {
    file: "X6NceqF285Gr04gb",
    sha256: "4de75497fff3030168e8aa6dca23ffeb332b1bc8c25d0bf3507ceadac953ae9c",
  },
  hugh: {
    file: "YyKcxPG7iIgS3jsK",
    sha256: "3169d74b47a54d1eb15e4c243f56393abe9fe90c7e1c308ecf96ee67618b152a",
  },
  edwin: {
    file: "zUCxzrOrugTSis03",
    sha256: "ff1d0735b8b45710462b1d1f846da040f970c6eb62c7c2f36dbfb8e5bde74f1e",
  },
  spencer: {
    file: "JOW0vchyswkQUMDS",
    sha256: "cc9ac1107b0ffce282374a19beb7bfa95847724e6b7afbac991b4ae4277d5e6d",
  },
  toby: {
    file: "dME3IWyZBvmh1n1q",
    sha256: "09ab315c7f4b72b4d71e66cb756184cedfb1f14d222d096e115bf95bfe7b29dc",
  },
  teddy: {
    file: "Zn7g6NxLqXlJb7Qi",
    sha256: "baea0ea9506f3237a5ebfc61afb7c72dbd189c5603b199ef42fbb00dbda379e0",
  },
  bryony: {
    file: "gfP44RlHwr2kEwk7",
    sha256: "bcc207a73b7885e45b49ab633d3377a10158292e3a7cef9cd6764ad107f1cb9b",
  },
  reuben: {
    file: "CF0NgaMwHMMrHZn0",
    sha256: "dc537478eaadc1a5257fcda2e3501ab81e14c111a5d95a5838f350db2afd0f1a",
  },
  tilly: {
    file: "4rdlkbxRv4m3UQTW",
    sha256: "1825368996affd46d115dc77a8e3b0b07dbc375e86109f8e3db44897d842c079",
  },
  "captain-silas-blackwater": {
    file: "xPDpsV3F592srkjA",
    sha256: "a09f615b0084980ebc4076d71550bf73ccd8d4df076bbbee4a9beb523a1379d9",
  },
  "morwenna-of-the-deep": {
    file: "nOykTmcH9ydsGGIc",
    sha256: "2ff2db91e70648623df8d42c0dcd7c336b2f14cb4362d602a20f292a4d862154",
  },
  "old-mortlake": {
    file: "lX3LavMNdlIbgEHH",
    sha256: "d3f9429205e5906dcd3c78edaf7c9d5148c7e389e34c82c86f72f154adb5d923",
  },
  azgorath: {
    file: "dGyGDKo2osj7h3s7",
    sha256: "83900e020c14946426614c6553c5a138ba6277e1aaa69832223bd0f0f8b73893",
  },
  "fennick-the-young-elf": {
    file: "cXoIXJ2llS8S0WOW",
    sha256: "a05944e4c69d61d10d66f689175ba0b081930df2d77b22f04d00ac40d3d69ecb",
  },
  "the-thing-under-the-stairs": {
    file: "GXaSqMEmOg12OIYb",
    sha256: "bfa37bac98aefbb9de80f792c47d01a0f9e3b94e73776169040c249c8b722759",
  },
  "vyrmathrax-the-ancient": {
    file: "xO8xQo3BrB8FuI6J",
    sha256: "63ab4b15427844a804480a1603774262e8903dee33cb279e2749860dbfaedd10",
  },
  "grub-the-ogre": {
    file: "cYtsRSxV5q9IMehn",
    sha256: "b30fa847686ec1eb6be8c5bea4b6a5c5076ea66c3ff053cf98210a155d8aad1e",
  },
  "master-aldric": {
    file: "gSgG5Tor0GPEnqzC",
    sha256: "a83430cc022b85c83753f859f9e44f406651646dab994fced8ef7a9a88005971",
  },
  "the-snow-queen": {
    file: "NIWoEurJHMJjyUTe",
    sha256: "bc8a8fcb95bb4f32d2d4376aa69d81b186b3ba2f8e9b6cb6a403b2b194590e85",
  },
  "sir-bramwell": {
    file: "y2eiKxtQo2B67deU",
    sha256: "b3cea6789aeb58822af16ba08c4e5105d7febb840dcb67b47f426c19d1a8f209",
  },
  "fairy-godmother": {
    file: "QXNr0SvkukLB4wPq",
    sha256: "f390c09f5e279c0f2171995a534b92f5ca5c83443906879da68fc27445f89d89",
  },
};

/** Every voice's file is this long. */
const VOICE_BYTES = 256_136;

export const SPEECH_VOICES_SOURCE = {
  repository: "gradium/phonon-voices",
  revision: "6eb682034a8b7ddf8b0cc14664975b93f1bcb403",
};

export type SpeechFile = {
  bytes: number;
  /** Where Instrument's download mirror keeps it (`mirrorUrl`). */
  mirror: { file: string; tool: string; version: string };
  /** Where it goes in the folder the engine reads. */
  path: string;
  sha256: string;
  /** Where its maker publishes it. */
  url: string;
  /** The voice it is, for one that is no part of the model. */
  voice?: SpeechVoiceId;
};

/** The model's files and then each voice's. */
export function speechFiles(): SpeechFile[] {
  const at = (
    { repository, revision }: { repository: string; revision: string },
    file: string,
    folder = "",
  ) => ({
    mirror: {
      file,
      tool: repository.split("/").at(-1) ?? repository,
      version: revision,
    },
    url: `https://huggingface.co/${repository}/resolve/${revision}/${folder}${file}`,
  });
  return [
    ...Object.entries(SPEECH_MODEL.files).map(
      ([name, { bytes, file, sha256 }]) => ({
        bytes,
        path: name,
        sha256,
        ...at(SPEECH_MODEL, file),
      }),
    ),
    // `as`: Object.entries gives plain strings.
    ...(
      Object.entries(SPEECH_VOICE_FILES) as [
        SpeechVoiceId,
        { file: string; sha256: string },
      ][]
    ).map(([voice, { file, sha256 }]) => ({
      bytes: VOICE_BYTES,
      path: `voices/${voice}.safetensors`,
      sha256,
      voice,
      ...at(SPEECH_VOICES_SOURCE, `${file}.safetensors`, "voices/"),
    })),
  ];
}

/**
 * Names this model and these voices together: the model's commit, then a
 * hash of every pin, so a change to any of them is another version.
 */
export function speechVersion(files = speechFiles()): string {
  const pins = createHash("sha256")
    .update(files.map(({ path, sha256 }) => `${path} ${sha256}`).join("\n"))
    .digest("hex");
  return `${SPEECH_MODEL.revision.slice(0, 12)}-${pins.slice(0, 12)}`;
}
