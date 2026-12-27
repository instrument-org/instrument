import { app } from 'electron'
import debug from 'debug'

const d = debug('electron-chrome-extensions:offscreen-guard')

/**
 * Runs in the main world of an offscreen document and of each frame in it,
 * before the page's own scripts. Opening a dialog, listing devices, listening
 * for one plugged in, asking for a camera, microphone or screen, recognizing
 * speech, and picking a speaker each end the app (`guardOffscreenDocuments`).
 *
 * IMPORTANT: This must be self-contained, no closure variable will be included!
 */
function offscreenScript() {
  const refusal = () => new DOMException('Permission denied', 'NotAllowedError')
  const refuse = () => Promise.reject(refusal())
  const define = (target: object, name: string, value: unknown) =>
    Object.defineProperty(target, name, { configurable: true, value, writable: true })
  const page = globalThis as any

  // As a person closing each would answer.
  define(page, 'alert', () => undefined)
  define(page, 'confirm', () => false)
  define(page, 'prompt', () => null)

  // Missing on a page that is not a secure context. The page gets an event
  // target of its own in place of the browser's, since adding a
  // `devicechange` listener to the browser's lists the devices.
  const real = page.navigator.mediaDevices
  if (real) {
    const devices = Object.setPrototypeOf(new EventTarget(), MediaDevices.prototype)
    define(devices, 'enumerateDevices', () => Promise.resolve([]))
    define(devices, 'getUserMedia', refuse)
    define(devices, 'getDisplayMedia', refuse)
    for (const name of ['getSupportedConstraints', 'setCaptureHandleConfig']) {
      define(devices, name, real[name].bind(real))
    }
    define(devices, 'ondevicechange', null)
    Object.defineProperty(Navigator.prototype, 'mediaDevices', {
      configurable: true,
      enumerable: true,
      get: () => devices,
    })
  }
  for (const name of ['getUserMedia', 'webkitGetUserMedia']) {
    if (name in Navigator.prototype) {
      define(
        Navigator.prototype,
        name,
        (_constraints: unknown, _onStream: unknown, onError?: (error: DOMException) => void) => {
          queueMicrotask(() => onError?.(refusal()))
        },
      )
    }
  }

  // '' is the default speaker, which needs no permission.
  for (const type of [page.HTMLMediaElement, page.AudioContext]) {
    const setSinkId = type?.prototype.setSinkId
    if (setSinkId) {
      define(type.prototype, 'setSinkId', function (this: unknown, sinkId: unknown) {
        return sinkId === '' ? setSinkId.call(this, '') : refuse()
      })
    }
  }
  const AudioContext = new Proxy(page.AudioContext, {
    construct: (target, args, newTarget) => {
      if (args[0]?.sinkId) throw refusal()
      return Reflect.construct(target, args, newTarget)
    },
  })
  define(page, 'AudioContext', AudioContext)
  define(AudioContext.prototype, 'constructor', AudioContext)

  for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) {
    if (page[name]) {
      define(page[name].prototype, 'start', function (this: EventTarget) {
        setTimeout(() => {
          this.dispatchEvent(
            new page.SpeechRecognitionErrorEvent('error', { error: 'not-allowed' }),
          )
          this.dispatchEvent(new Event('end'))
        })
      })
    }
  }
}

/**
 * Keeps an extension's offscreen document from closing the app when it, or a
 * frame in it, opens a dialog or asks about cameras, microphones or speakers.
 * Electron has no dialogs for the document's host, and answers the rest with a
 * check no extension passes: either ends the main process, before any
 * permission handler is asked. So the page is answered by `offscreenScript`
 * and never asks Electron.
 *
 * A session preload runs in an offscreen document but not in its frames, so
 * the script goes in over the debugger, attached as the document's first
 * navigation starts: its page has no scripts yet, and Chromium delivers the
 * commands to the renderer ahead of the document. A frame of another site has
 * a renderer of its own, which auto-attach pauses before its document until
 * the script is in.
 */
export function guardOffscreenDocuments(session: Electron.Session) {
  app.on('web-contents-created', (_event, contents) => {
    if (contents.session !== session || contents.getType() !== 'remote') return
    contents.once('did-start-navigation', ({ url }) => {
      // DevTools' own page is a remote contents of the session it inspects.
      if (url.startsWith('chrome-extension://')) addOffscreenScript(contents)
    })
  })
}

function addOffscreenScript(contents: Electron.WebContents) {
  const { debugger: cdp } = contents
  if (cdp.isAttached()) return

  /** A page closing ends its commands unanswered, which is no failure. */
  const send = (method: string, params?: object, sessionId?: string) =>
    cdp.sendCommand(method, params, sessionId).catch((error: unknown) => {
      d('%s was not answered: %s', method, error)
    })
  const prepare = (sessionId?: string) =>
    Promise.all([
      // Chromium runs new-document scripts only while the Page domain is on.
      send('Page.enable', undefined, sessionId),
      send(
        'Page.addScriptToEvaluateOnNewDocument',
        { runImmediately: true, source: `(${offscreenScript})()` },
        sessionId,
      ),
      send(
        'Target.setAutoAttach',
        {
          autoAttach: true,
          filter: [{ type: 'iframe' }],
          flatten: true,
          waitForDebuggerOnStart: true,
        },
        sessionId,
      ),
    ])

  cdp.on('message', (_event, method, params) => {
    if (method !== 'Target.attachedToTarget') return
    const { sessionId } = params
    // Waiting for the answers is needed even though commands run in order:
    // Chromium pauses the frame only after this event returns, so a resume
    // sent from inside it is lost and the frame never loads.
    void prepare(sessionId).then(() =>
      send('Runtime.runIfWaitingForDebugger', undefined, sessionId),
    )
  })
  try {
    cdp.attach('1.3')
    void prepare()
  } catch (error) {
    d('could not attach to %s: %s', contents.getURL(), error)
  }
}
