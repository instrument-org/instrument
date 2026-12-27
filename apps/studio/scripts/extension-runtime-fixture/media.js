// Opens each dialog and asks for each media device as the page loads, before
// anything else can run, and keeps what each was answered with.

/**
 * @param {() => Promise<unknown>} ask
 * @returns {Promise<string>}
 */
const answered = (ask) =>
  ask().then(
    () => "allowed",
    (/** @type {unknown} */ error) =>
      error instanceof DOMException ? error.name : String(error),
  );

/** @returns {Promise<unknown>} */
const speechError = () => {
  const Recognition =
    /** @type {new () => EventTarget & { start: () => void }} */ (
      Reflect.get(globalThis, "webkitSpeechRecognition")
    );
  const speech = new Recognition();
  return new Promise((resolve) => {
    speech.addEventListener("error", (event) => {
      resolve("error" in event ? event.error : undefined);
    });
    speech.start();
  });
};

Reflect.set(
  globalThis,
  "mediaAnswers",
  (async () => {
    const dialogs = [alert("Hi"), confirm("Sure?"), prompt("Name?")];
    const devices = navigator.mediaDevices.enumerateDevices();
    navigator.mediaDevices.addEventListener("devicechange", () => {});
    return {
      defaultSpeaker: await answered(() => new Audio().setSinkId("")),
      devices: (await devices).length,
      dialogs: JSON.stringify(dialogs),
      microphone: await answered(() =>
        navigator.mediaDevices.getUserMedia({ audio: true }),
      ),
      namedSpeaker: await answered(() => new Audio().setSinkId("speaker")),
      // An async function, so what the constructor throws is a rejection.
      namedSpeakerContext: await answered(
        async () => new AudioContext({ sinkId: "speaker" }),
      ),
      screen: await answered(() =>
        navigator.mediaDevices.getDisplayMedia({ video: true }),
      ),
      speech: await speechError(),
    };
  })(),
);
