import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { ExtensionContext } from '../context'
import { ExtensionEvent } from '../router'
import { getExtensionManifest } from './common'
import { NATIVE_HOSTS_PER_EXTENSION, NativeMessagingHost } from './lib/native-messaging-host'

export class RuntimeAPI extends EventEmitter {
  private hosts = new Map<string, NativeMessagingHost>()

  constructor(private ctx: ExtensionContext) {
    super()

    // A stopped worker's ports are gone in Chrome too; its helpers go with them.
    this.ctx.session.serviceWorkers.on('running-status-changed', ({ runningStatus, versionId }) => {
      if (runningStatus === 'stopped') {
        this.destroyHosts((host) => host.workerVersionId === versionId, 'its worker stopped')
      }
    })
    ;(this.ctx.session.extensions || this.ctx.session).on(
      'extension-unloaded',
      (_event: Electron.Event, extension: Electron.Extension) => {
        this.destroyHosts(
          (host) => host.extensionId === extension.id,
          'its extension was unloaded',
        )
      },
    )

    const handle = this.ctx.router.apiHandler()
    handle('runtime.connectNative', this.connectNative, { permission: 'nativeMessaging' })
    handle('runtime.disconnectNative', this.disconnectNative, { permission: 'nativeMessaging' })
    handle('runtime.openOptionsPage', this.openOptionsPage)
    handle(
      'runtime.takeInstalled',
      ({ extension }) => this.ctx.store.impl.takeInstalled?.(extension) ?? null,
    )
    handle('runtime.sendNativeMessage', this.sendNativeMessage, { permission: 'nativeMessaging' })
  }

  private forgetHost = (host: NativeMessagingHost) => {
    if (this.hosts.get(host.connectionId) === host) {
      this.hosts.delete(host.connectionId)
    }
  }

  private destroyHosts(predicate: (host: NativeMessagingHost) => boolean, reason: string) {
    for (const host of [...this.hosts.values()]) {
      if (predicate(host)) host.destroy(reason)
    }
  }

  private connectNative = async (
    event: ExtensionEvent,
    connectionId: string,
    application: string,
  ) => {
    const extensionId = event.extension.id
    const open = [...this.hosts.values()].filter(
      (host) => host.keepAlive && host.extensionId === extensionId,
    )
    for (const host of open.slice(0, Math.max(0, open.length - NATIVE_HOSTS_PER_EXTENSION + 1))) {
      console.warn(
        `native messaging: ${extensionId} has ${open.length} connections open; closing its oldest`,
      )
      host.destroy('too many open connections')
    }
    this.hosts.get(connectionId)?.destroy('its connection id was reused')
    const host = new NativeMessagingHost(
      extensionId,
      event.sender!,
      connectionId,
      application,
      true,
      this.forgetHost,
    )
    this.hosts.set(connectionId, host)
  }

  private disconnectNative = (event: ExtensionEvent, connectionId: string) => {
    this.hosts.get(connectionId)?.destroy('the extension disconnected')
  }

  private sendNativeMessage = async (event: ExtensionEvent, application: string, message: any) => {
    const connectionId = randomUUID()
    const host = new NativeMessagingHost(
      event.extension.id,
      event.sender!,
      connectionId,
      application,
      false,
      this.forgetHost,
    )
    this.hosts.set(connectionId, host)
    // Chrome starts a host for each one-off message and ends it once the
    // reply is in; a host left running here stays for the app's lifetime.
    try {
      await host.ready
      if (!host.connected) {
        throw new Error('Specified native messaging host not found.')
      }
      return await host.sendAndReceive(message)
    } finally {
      host.destroy('answered')
    }
  }

  private openOptionsPage = async ({ extension }: ExtensionEvent) => {
    // TODO: options page shouldn't appear in Tabs API
    // https://developer.chrome.com/extensions/options#tabs-api

    const manifest = getExtensionManifest(extension)

    if (manifest.options_ui) {
      // Embedded option not support (!options_ui.open_in_new_tab)
      const url = `chrome-extension://${extension.id}/${manifest.options_ui.page}`
      await this.ctx.store.createTab({ url, active: true })
    } else if (manifest.options_page) {
      const url = `chrome-extension://${extension.id}/${manifest.options_page}`
      await this.ctx.store.createTab({ url, active: true })
    }
  }
}
