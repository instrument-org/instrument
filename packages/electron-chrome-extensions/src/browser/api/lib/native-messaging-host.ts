import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { app } from 'electron'
import debug from 'debug'
import { ExtensionSender, IpcEvent } from '../../router'
import { readRegistryKey } from './winreg'

const d = debug('electron-chrome-extensions:nativeMessaging')

interface NativeConfig {
  name: string
  description: string
  path: string
  type: 'stdio'
  allowed_origins: string[]
}

function isValidConfig(config: any): config is NativeConfig {
  return (
    typeof config === 'object' &&
    config !== null &&
    typeof config.name === 'string' &&
    typeof config.description === 'string' &&
    typeof config.path === 'string' &&
    config.type === 'stdio' &&
    Array.isArray(config.allowed_origins)
  )
}

async function getConfigSearchPaths(application: string) {
  const appJson = `${application}.json`
  let searchPaths: string[]
  switch (process.platform) {
    case 'darwin':
      searchPaths = [
        path.join('/Library/Google/Chrome/NativeMessagingHosts', appJson),
        // Also look under Chrome's directory since some apps only install their
        // config there
        path.join(
          os.homedir(),
          'Library',
          'Application Support',
          'Google/Chrome/NativeMessagingHosts',
          appJson,
        ),
        path.join(app.getPath('userData'), 'NativeMessagingHosts', appJson),
        // Where an app writes for the other Chromium browsers, which is all
        // a Mac that never had Chrome has.
        ...[
          'Google/Chrome Beta',
          'Google/Chrome Dev',
          'Google/Chrome Canary',
          'Chromium',
          'Microsoft Edge',
          'BraveSoftware/Brave-Browser',
          'Arc/User Data',
          'Vivaldi',
        ].map((browser) =>
          path.join(
            os.homedir(),
            'Library',
            'Application Support',
            browser,
            'NativeMessagingHosts',
            appJson,
          ),
        ),
      ]
      break
    case 'linux':
      searchPaths = [
        path.join('/etc/opt/chrome/native-messaging-hosts/', appJson),
        path.join(os.homedir(), '.config/google-chrome/NativeMessagingHosts/', appJson),
        path.join(app.getPath('userData'), 'NativeMessagingHosts', appJson),
      ]
      break
    case 'win32': {
      searchPaths = (
        await Promise.allSettled([
          readRegistryKey('HKLM', `Software\\Google\\Chrome\\NativeMessagingHosts\\${application}`),
          readRegistryKey('HKCU', `Software\\Google\\Chrome\\NativeMessagingHosts\\${application}`),
          // Edge's keys after Chrome's: an app writes its manifest's place for both, and every Windows computer has Edge.
          readRegistryKey('HKLM', `Software\\Microsoft\\Edge\\NativeMessagingHosts\\${application}`),
          readRegistryKey('HKCU', `Software\\Microsoft\\Edge\\NativeMessagingHosts\\${application}`),
        ])
      )
        .map((result) => (result.status === 'fulfilled' ? result.value : undefined))
        .filter(Boolean) as string[]
      break
    }
    default:
      throw new Error('Unsupported platform')
  }
  return searchPaths
}

async function readNativeMessagingHostConfig(
  application: string,
): Promise<NativeConfig | undefined> {
  const searchPaths = await getConfigSearchPaths(application)
  d('searching', searchPaths)
  for (const filePath of searchPaths) {
    try {
      const data = await fs.readFile(filePath)
      const config = JSON.parse(data.toString())
      if (isValidConfig(config)) {
        // On Windows a manifest may name its helper by a path from its own folder, as Chrome reads it.
        if (process.platform === 'win32' && !path.isAbsolute(config.path)) {
          config.path = path.join(path.dirname(filePath), config.path)
        }
        d('read config in %s', filePath, config)
        return config
      } else {
        d('%s contained invalid config', filePath, config)
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        d('unable to read %s', filePath)
      } else {
        d('unknown error', error)
      }
      continue
    }
  }
}
/** Chrome refuses a message from a native messaging host larger than this. */
const NATIVE_MESSAGE_MAX_BYTES = 1024 * 1024

/**
 * Open connections one extension may hold before its oldest is closed. Chrome
 * has no such cap; it is here so that an extension reconnecting without
 * disconnecting cannot start helper processes without end.
 */
export const NATIVE_HOSTS_PER_EXTENSION = 8

/** How long a helper asked to end has before it is killed outright. */
const NATIVE_HOST_KILL_AFTER_MS = 5e3

/** How much of a helper's error output is kept for the line logged when it ends. */
const NATIVE_HOST_STDERR_TAIL = 2e3

export class NativeMessagingHost {
  private process?: ReturnType<typeof spawn>
  private sender?: ExtensionSender
  readonly connectionId: string
  connected: boolean = false
  private destroyed = false
  private stderrTail = ''
  private pending?: any[]
  private received?: Buffer
  readonly keepAlive: boolean
  readonly extensionId: string
  private application: string
  private onDestroyed?: (host: NativeMessagingHost) => void
  /** The version id of the worker that opened it; undefined for a page. */
  readonly workerVersionId?: number
  private workerTask?: { end(): void }
  private resolveResponse?: (message: any) => void
  private rejectResponse?: (error: Error) => void

  ready?: Promise<void>

  /**
   * A helper process the extension talks to over stdio. It lives no longer
   * than what opened it: the extension's port (keepAlive) or one message
   * (not), the worker or page that sent it, and the extension itself. While a
   * port is open its worker is kept running, as Chrome does.
   */
  constructor(
    extensionId: string,
    sender: ExtensionSender,
    connectionId: string,
    application: string,
    keepAlive: boolean = true,
    onDestroyed?: (host: NativeMessagingHost) => void,
  ) {
    this.extensionId = extensionId
    this.application = application
    this.onDestroyed = onDestroyed
    this.keepAlive = keepAlive
    this.sender = sender
    this.connectionId = connectionId

    const untypedSender = sender as any
    // A worker sender has a version id; a page sender is a WebContents.
    this.workerVersionId =
      typeof untypedSender?.versionId === 'number' ? untypedSender.versionId : undefined
    if (keepAlive && typeof untypedSender?.startTask === 'function') {
      try {
        this.workerTask = untypedSender.startTask()
      } catch (error) {
        d('startTask failed', error)
      }
    }
    untypedSender?.once?.('destroyed', this.onSenderDestroyed)
    // A page's ports close once it has navigated to another document, or
    // its renderer goes, as in Chrome (ExtensionMessagePort closes on a
    // committed cross-document navigation, not one that only starts).
    if (typeof untypedSender?.getURL === 'function') {
      untypedSender.on('did-navigate', this.onSenderNavigated)
      untypedSender.on('render-process-gone', this.onSenderGone)
    }

    if (keepAlive) {
      this.sender.ipc.on(`crx-native-msg-${connectionId}`, this.receiveExtensionMessage)
    }
    this.ready = this.launch(application, extensionId)
  }

  private describe() {
    return `${this.application} for ${this.extensionId}${this.process?.pid ? ` pid=${this.process.pid}` : ''}`
  }

  private onSenderDestroyed = () => {
    this.destroy('its page closed')
  }

  private onSenderNavigated = () => {
    this.destroy('its page navigated away')
  }

  private onSenderGone = () => {
    this.destroy("its page's renderer went away")
  }

  /** Ends the helper and releases everything held for it; safe to call more than once. */
  destroy(reason = 'closed') {
    if (this.destroyed) return
    this.destroyed = true
    this.connected = false
    const child = this.process
    if (this.keepAlive || reason !== 'answered') {
      const tail = this.stderrTail.trim()
      console.info(
        `native messaging: closed ${this.describe()} (${reason})${tail ? `; its last error output: ${tail.slice(-500)}` : ''}`,
      )
    }
    if (child) {
      this.process = undefined
      if (child.exitCode === null && child.signalCode === null) {
        child.stdin?.end()
        child.kill()
        setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) {
            console.warn(`native messaging: pid=${child.pid} ignored SIGTERM; killing it`)
            child.kill('SIGKILL')
          }
        }, NATIVE_HOST_KILL_AFTER_MS).unref()
      }
    }
    try {
      this.workerTask?.end()
    } catch (error) {
      d('ending the worker task failed', error)
    }
    this.workerTask = undefined
    const sender = this.sender as any
    this.sender = undefined
    sender?.off?.('destroyed', this.onSenderDestroyed)
    sender?.off?.('did-navigate', this.onSenderNavigated)
    sender?.off?.('render-process-gone', this.onSenderGone)
    if (this.keepAlive && sender && !sender.isDestroyed?.()) {
      sender.ipc.off(`crx-native-msg-${this.connectionId}`, this.receiveExtensionMessage)
      sender.send(`crx-native-msg-${this.connectionId}-disconnect`)
    }
    this.pending = undefined
    this.received = undefined
    // As in Chrome, a one-off message whose host goes away unanswered fails
    // rather than waiting forever.
    this.rejectResponse?.(new Error('Native host has exited.'))
    this.resolveResponse = this.rejectResponse = undefined
    this.onDestroyed?.(this)
  }

  private async launch(application: string, extensionId: string) {
    const config = await readNativeMessagingHostConfig(application)
    if (this.destroyed) return
    if (!config) {
      this.destroy(`no host manifest for ${application}`)
      return
    }

    const extensionUrl = `chrome-extension://${extensionId}/`
    if (!config.allowed_origins?.includes(extensionUrl)) {
      this.destroy(`${application} does not allow this extension`)
      return
    }

    let isFile = false
    try {
      const stat = await fs.stat(config.path)
      isFile = stat.isFile()
    } catch (error) {
      d('launch: unable to find %s', config.path, error)
    }

    if (this.destroyed) return
    if (!isFile) {
      this.destroy(`no helper at ${config.path}`)
      return
    }

    d('launch: spawning %s for %s', config.path, extensionId)
    const child = spawn(config.path, [extensionUrl], {
      shell: false,
    })
    this.process = child

    child.stdout!.on('data', this.receive)
    child.stderr!.on('data', (data) => {
      d('stderr: %s', data.toString())
      this.stderrTail = (this.stderrTail + data.toString()).slice(-NATIVE_HOST_STDERR_TAIL)
    })
    // Writing to a helper that has exited fails here, not at the write.
    child.stdin!.on('error', (error) => {
      this.destroy(`writing to it failed: ${error.message}`)
    })
    child.on('error', (error) => {
      this.destroy(`it could not run: ${error.message}`)
    })
    child.on('exit', (code, signal) => {
      if (this.process === child) {
        this.destroy(`it exited, ${signal ? `signal ${signal}` : `code ${code}`}`)
      }
    })

    this.connected = true
    if (this.keepAlive) {
      console.info(`native messaging: opened ${this.describe()}`)
    }

    if (this.pending && this.pending.length > 0) {
      d('sending %d pending messages', this.pending.length)
      this.pending.forEach((msg) => this.send(msg))
      this.pending = []
    }
  }

  private receiveExtensionMessage = (_event: IpcEvent, message: any) => {
    this.send(message)
  }

  private send(json: any) {
    d('send', json)
    if (this.destroyed) return

    if (!this.connected) {
      const pending = this.pending || (this.pending = [])
      pending.push(json)
      d('send: pending')
      return
    }

    const body = Buffer.from(JSON.stringify(json) ?? 'null', 'utf8')
    const buffer = Buffer.alloc(4 + body.length)
    buffer.writeUInt32LE(body.length, 0)
    body.copy(buffer, 4)
    this.process!.stdin!.write(buffer)
  }

  private receive = (data: Buffer) => {
    if (this.destroyed) return
    this.received = this.received ? Buffer.concat([this.received, data]) : data
    while (this.received.length >= 4) {
      const length = this.received.readUInt32LE(0)
      if (length > NATIVE_MESSAGE_MAX_BYTES) {
        this.destroy(`it sent a message of ${length} bytes, over Chrome's limit`)
        return
      }
      if (this.received.length < 4 + length) break
      const body = this.received.subarray(4, 4 + length)
      this.received = this.received.subarray(4 + length)
      let message
      try {
        message = JSON.parse(body.toString())
      } catch (error) {
        d('receive: unparsable message', error)
        continue
      }
      d('receive: %s', message)
      if (this.keepAlive && this.sender) {
        if ((this.sender as any).isDestroyed?.()) {
          this.destroy('its worker or page is gone')
          return
        }
        this.sender.send(`crx-native-msg-${this.connectionId}`, message)
      } else {
        this.resolveResponse?.(message)
      }
    }
  }

  sendAndReceive(message: any) {
    const response = new Promise((resolve, reject) => {
      this.resolveResponse = resolve
      this.rejectResponse = reject
    })
    this.send(message)
    return response
  }
}
