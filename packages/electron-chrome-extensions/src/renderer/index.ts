import { ipcRenderer, contextBridge, webFrame } from 'electron'
import { addExtensionListener, removeExtensionListener } from './event'

export const injectExtensionAPIs = () => {
  interface ExtensionMessageOptions {
    noop?: boolean
    defaultResponse?: any
    serialize?: (...args: any[]) => any[]
  }

  const invokeExtension = async function (
    extensionId: string,
    fnName: string,
    options: ExtensionMessageOptions = {},
    ...args: any[]
  ) {
    const callback = typeof args[args.length - 1] === 'function' ? args.pop() : undefined

    if (process.env.NODE_ENV === 'development') {
      console.log(fnName, args)
    }

    if (options.noop) {
      console.warn(`${fnName} is not yet implemented.`)
      if (callback) callback(options.defaultResponse)
      return Promise.resolve(options.defaultResponse)
    }

    if (options.serialize) {
      args = options.serialize(...args)
    }

    const result = await ipcRenderer.invoke('crx-msg', extensionId, fnName, ...args)

    // A refused call rejects, as Chrome's do; the main world's caller
    // turns that into runtime.lastError for a callback.
    if (result && typeof result === 'object' && '__crxError' in result) {
      throw new Error(result.__crxError)
    }

    if (process.env.NODE_ENV === 'development') {
      console.log(fnName, '(result)', result)
    }

    if (callback) {
      callback(result)
    } else {
      return result
    }
  }

  type ConnectNativeCallback = (connectionId: string, send: (message: any) => void) => void
  const connectNative = (
    extensionId: string,
    application: string,
    receive: (message: any) => void,
    disconnect: () => void,
    callback: ConnectNativeCallback,
  ) => {
    const connectionId = (contextBridge as any).executeInMainWorld({
      func: () => crypto.randomUUID(),
    })
    invokeExtension(extensionId, 'runtime.connectNative', {}, connectionId, application)
    const onMessage = (_event: Electron.IpcRendererEvent, message: any) => {
      receive(message)
    }
    ipcRenderer.on(`crx-native-msg-${connectionId}`, onMessage)
    ipcRenderer.once(`crx-native-msg-${connectionId}-disconnect`, () => {
      ipcRenderer.off(`crx-native-msg-${connectionId}`, onMessage)
      disconnect()
    })
    const send = (message: any) => {
      ipcRenderer.send(`crx-native-msg-${connectionId}`, message)
    }
    callback(connectionId, send)
  }

  const disconnectNative = (extensionId: string, connectionId: string) => {
    invokeExtension(extensionId, 'runtime.disconnectNative', {}, connectionId)
  }

  // Each tab's window and whether it is the one shown there, which
  // Electron leaves out of a message sender's tab (its `active` is
  // always false). Main sends them to running background workers as they
  // change; a context asks once when it starts, without listening for an
  // event, which would wake a stopped worker on every tab switch.
  type TabState = { windowId: number; active: boolean }
  let tabStates = new Map<number, TabState>()
  let tabStatesSent = false
  const readTabStates = (states: [number, number, boolean][]) =>
    new Map(states.map(([id, windowId, active]) => [id, { windowId, active }]))
  ipcRenderer.on('crx-tab-states', (_event, states: [number, number, boolean][]) => {
    tabStatesSent = true
    tabStates = readTabStates(states)
  })
  const askTabStates = (extensionId: string) => {
    invokeExtension(extensionId, 'tabs.query', {}, {}).then(
      (tabs) => {
        if (tabStatesSent || !Array.isArray(tabs)) return
        tabStates = readTabStates(tabs.map((tab) => [tab.id, tab.windowId, tab.active]))
      },
      () => {},
    )
  }
  const tabState = (tabId: number) => tabStates.get(tabId) ?? null

  const electronContext = {
    invokeExtension,
    addExtensionListener,
    removeExtensionListener,
    connectNative,
    disconnectNative,
    askTabStates,
    tabState,
  }

  // Function body to run in the main world.
  // IMPORTANT: This must be self-contained, no closure variable will be included!
  function mainWorldScript() {
    // Use context bridge API or closure variable when context isolation is disabled.
    const electron = ((globalThis as any).electron as typeof electronContext) || electronContext

    const chrome = globalThis.chrome || {}
    const extensionId = chrome.runtime?.id

    // NOTE: This uses a synchronous IPC to get the extension manifest.
    // To avoid this, JS bindings for RendererExtensionRegistry would be
    // required.
    // OFFSCREEN_DOCUMENT contexts do not have this function defined.
    const manifest: chrome.runtime.Manifest =
      (extensionId && chrome.runtime.getManifest?.()) || ({} as any)

    if (extensionId) electron.askTabStates(extensionId)

    // An event whose listeners see the sender's tab with its `active` and
    // `windowId` filled in, as Chrome's do (KeePassXC fills only an
    // active tab).
    const withSenderTab = (
      event: any,
      senderOf: (args: any[]) => chrome.runtime.MessageSender | undefined,
    ) => {
      if (!event) return event
      const wrapped = new WeakMap<Function, Function>()
      const wrap = (listener: Function) => {
        let each = wrapped.get(listener)
        if (!each) {
          each = function (this: unknown, ...args: any[]) {
            const tab = senderOf(args)?.tab
            const state = tab && electron.tabState(tab.id!)
            if (state) {
              tab.active = state.active
              tab.windowId = state.windowId
            }
            return listener.apply(this, args)
          }
          wrapped.set(listener, each)
        }
        return each
      }
      return {
        addListener: (listener: Function) => event.addListener(wrap(listener)),
        removeListener: (listener: Function) =>
          event.removeListener(wrapped.get(listener) ?? listener),
        hasListener: (listener: Function) => event.hasListener(wrapped.get(listener) ?? listener),
        hasListeners: () => event.hasListeners(),
      }
    }

    const invokeExtension =
      (fnName: string, opts: ExtensionMessageOptions = {}) =>
      (...args: any[]) => {
        const callback = typeof args[args.length - 1] === 'function' ? args.pop() : undefined
        const result = electron.invokeExtension(extensionId, fnName, opts, ...args)
        if (!callback) return result
        result.then(
          (value) => callback(value),
          (error) => {
            const runtime = chrome.runtime as any
            if (runtime) runtime.lastError = { message: error?.message ?? String(error) }
            try {
              callback()
            } finally {
              if (runtime) delete runtime.lastError
            }
          },
        )
      }

    function imageData2base64(imageData: ImageData) {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      if (!ctx) return null

      canvas.width = imageData.width
      canvas.height = imageData.height
      ctx.putImageData(imageData, 0, 0)

      return canvas.toDataURL()
    }

    const installedListeners = new Set<Function>()
    let askedInstalled = false
    const installedEvent = {
      addListener(callback: Function) {
        installedListeners.add(callback)
        if (askedInstalled) return
        askedInstalled = true
        invokeExtension('runtime.takeInstalled')()!.then((details: unknown) => {
          if (!details) return
          for (const listener of [...installedListeners]) {
            try {
              listener(details)
            } catch (error) {
              console.error(error)
            }
          }
        })
      },
      removeListener(callback: Function) {
        installedListeners.delete(callback)
      },
      hasListener(callback: Function) {
        return installedListeners.has(callback)
      },
      hasListeners() {
        return installedListeners.size > 0
      },
    }

    // A chrome.events.Event, as Chromium's EventEmitter: listeners held
    // here, in the extension's own world, each added once; a dispatch
    // calls those there were as it began, in the order added, and one
    // throwing does not keep the rest from being called. The context
    // listens across the bridge only while the event has a listener.
    class ExtensionEvent<T extends Function> implements chrome.events.Event<T> {
      constructor(private name: string) {}

      private listeners: T[] = []
      private subscriptionId: number | null = null
      private dispatch = (...args: any[]) => {
        for (const listener of [...this.listeners]) {
          try {
            listener(...args)
          } catch (error) {
            console.error('Error in event handler:', error)
          }
        }
      }

      addListener(callback: T) {
        if (typeof callback !== 'function' || this.listeners.includes(callback)) return
        this.listeners.push(callback)
        if (this.subscriptionId === null) {
          this.subscriptionId = electron.addExtensionListener(extensionId, this.name, this.dispatch)
        }
      }
      removeListener(callback: T) {
        const index = this.listeners.indexOf(callback)
        if (index === -1) return
        this.listeners.splice(index, 1)
        if (this.listeners.length === 0 && this.subscriptionId !== null) {
          electron.removeExtensionListener(extensionId, this.name, this.subscriptionId)
          this.subscriptionId = null
        }
      }
      hasListener(callback: T): boolean {
        return this.listeners.includes(callback)
      }
      hasListeners(): boolean {
        return this.listeners.length > 0
      }

      getRules(callback: (rules: chrome.events.Rule[]) => void): void
      getRules(ruleIdentifiers: string[], callback: (rules: chrome.events.Rule[]) => void): void
      getRules(ruleIdentifiers: any, callback?: any) {
        throw new Error('Method not implemented.')
      }
      removeRules(ruleIdentifiers?: string[] | undefined, callback?: (() => void) | undefined): void
      removeRules(callback?: (() => void) | undefined): void
      removeRules(ruleIdentifiers?: any, callback?: any) {
        throw new Error('Method not implemented.')
      }
      addRules(
        rules: chrome.events.Rule[],
        callback?: ((rules: chrome.events.Rule[]) => void) | undefined,
      ): void {
        throw new Error('Method not implemented.')
      }
    }

    // A browser setting no extension can change here. Each method answers
    // as Chrome's do, by callback and promise: an extension that awaits
    // `get` (NordPass, at the start of its worker) stops at an undefined.
    // chrome.types.ChromeSetting<any>
    class ChromeSetting {
      constructor(
        private value: unknown,
        private levelOfControl = 'not_controllable',
      ) {}
      set(_details: unknown, callback?: () => void) {
        callback?.()
        return Promise.resolve()
      }
      get(_details: unknown, callback?: (result: unknown) => void) {
        const result = { value: this.value, levelOfControl: this.levelOfControl }
        callback?.(result)
        return Promise.resolve(result)
      }
      clear(_details: unknown, callback?: () => void) {
        callback?.()
        return Promise.resolve()
      }
      onChange = {
        addListener: () => {},
      }
    }

    class Event<T extends Function> implements Partial<chrome.events.Event<T>> {
      private listeners: T[] = []

      _emit(...args: any[]) {
        this.listeners.forEach((listener) => {
          listener(...args)
        })
      }

      addListener(callback: T): void {
        this.listeners.push(callback)
      }
      removeListener(callback: T): void {
        const index = this.listeners.indexOf(callback)
        if (index > -1) {
          this.listeners.splice(index, 1)
        }
      }
    }

    class NativePort implements chrome.runtime.Port {
      private connectionId: string = ''
      private connected = false
      private pending: any[] = []

      name: string = ''

      _init = (connectionId: string, send: (message: any) => void) => {
        this.connected = true
        this.connectionId = connectionId
        this._send = send

        this.pending.forEach((msg) => this.postMessage(msg))
        this.pending = []

        Object.defineProperty(this, '_init', { value: undefined })
      }

      _send(message: any) {
        this.pending.push(message)
      }

      _receive(message: any) {
        ;(this.onMessage as any)._emit(message)
      }

      _disconnect() {
        this.disconnect()
      }

      postMessage(message: any) {
        this._send(message)
      }
      disconnect() {
        if (this.connected) {
          electron.disconnectNative(extensionId, this.connectionId)
          ;(this.onDisconnect as any)._emit()
          this.connected = false
        }
      }
      onMessage: chrome.runtime.PortMessageEvent = new Event() as any
      onDisconnect: chrome.runtime.PortDisconnectEvent = new Event() as any
    }

    type DeepPartial<T> = {
      [P in keyof T]?: DeepPartial<T[P]>
    }

    type APIFactoryMap = {
      [apiName in keyof typeof chrome]: {
        shouldInject?: () => boolean
        factory: (
          base: DeepPartial<(typeof chrome)[apiName]>,
        ) => DeepPartial<(typeof chrome)[apiName]>
      }
    }

    const browserActionFactory = (base: DeepPartial<typeof globalThis.chrome.browserAction>) => {
      const api = {
        ...base,

        setTitle: invokeExtension('browserAction.setTitle'),
        getTitle: invokeExtension('browserAction.getTitle'),

        setIcon: invokeExtension('browserAction.setIcon', {
          serialize: (details: chrome.action.TabIconDetails) => {
            if (details.imageData) {
              if (manifest.manifest_version === 3) {
                // TODO(mv3): might need to use offscreen document to serialize
                console.warn(
                  'action.setIcon with imageData is not yet supported by electron-chrome-extensions',
                )
                details.imageData = undefined
              } else if (details.imageData instanceof ImageData) {
                details.imageData = imageData2base64(details.imageData) as any
              } else {
                details.imageData = Object.entries(details.imageData).reduce(
                  (obj: any, pair: any[]) => {
                    obj[pair[0]] = imageData2base64(pair[1])
                    return obj
                  },
                  {},
                )
              }
            }

            return [details]
          },
        }),

        setPopup: invokeExtension('browserAction.setPopup'),
        getPopup: invokeExtension('browserAction.getPopup'),

        setBadgeText: invokeExtension('browserAction.setBadgeText'),
        getBadgeText: invokeExtension('browserAction.getBadgeText'),

        setBadgeBackgroundColor: invokeExtension('browserAction.setBadgeBackgroundColor'),
        getBadgeBackgroundColor: invokeExtension('browserAction.getBadgeBackgroundColor'),

        getUserSettings: invokeExtension('browserAction.getUserSettings'),

        enable: invokeExtension('browserAction.enable', { noop: true }),
        disable: invokeExtension('browserAction.disable', { noop: true }),

        openPopup: invokeExtension('browserAction.openPopup'),

        onClicked: new ExtensionEvent('browserAction.onClicked'),
      }

      return api
    }

    /**
     * Factories for each additional chrome.* API.
     */
    const apiDefinitions: Partial<APIFactoryMap> = {
      action: {
        shouldInject: () => manifest.manifest_version === 3 && !!manifest.action,
        factory: browserActionFactory,
      },

      // Answered by the app over its own bookmarks.
      bookmarks: {
        shouldInject: () => !!manifest.permissions?.includes('bookmarks'),
        factory: (base) => {
          return {
            ...base,
            create: invokeExtension('bookmarks.create'),
            get: invokeExtension('bookmarks.get'),
            getChildren: invokeExtension('bookmarks.getChildren'),
            getRecent: invokeExtension('bookmarks.getRecent'),
            getSubTree: invokeExtension('bookmarks.getSubTree'),
            getTree: invokeExtension('bookmarks.getTree'),
            move: invokeExtension('bookmarks.move'),
            remove: invokeExtension('bookmarks.remove'),
            removeTree: invokeExtension('bookmarks.removeTree'),
            search: invokeExtension('bookmarks.search'),
            update: invokeExtension('bookmarks.update'),
            onChanged: new ExtensionEvent('bookmarks.onChanged'),
            onChildrenReordered: new ExtensionEvent('bookmarks.onChildrenReordered'),
            onCreated: new ExtensionEvent('bookmarks.onCreated'),
            onImportBegan: new ExtensionEvent('bookmarks.onImportBegan'),
            onImportEnded: new ExtensionEvent('bookmarks.onImportEnded'),
            onMoved: new ExtensionEvent('bookmarks.onMoved'),
            onRemoved: new ExtensionEvent('bookmarks.onRemoved'),
          }
        },
      },

      browserAction: {
        shouldInject: () => manifest.manifest_version === 2 && !!manifest.browser_action,
        factory: browserActionFactory,
      },

      commands: {
        factory: (base) => {
          return {
            ...base,
            getAll: invokeExtension('commands.getAll'),
            onCommand: new ExtensionEvent('commands.onCommand'),
          }
        },
      },

      contextMenus: {
        factory: (base) => {
          let menuCounter = 0
          const menuCallbacks: {
            [key: string]: chrome.contextMenus.CreateProperties['onclick']
          } = {}
          const menuCreate = invokeExtension('contextMenus.create')

          let hasInternalListener = false
          const addInternalListener = () => {
            api.onClicked.addListener((info, tab) => {
              const callback = menuCallbacks[info.menuItemId]
              if (callback && tab) callback(info, tab)
            })
            hasInternalListener = true
          }

          const api = {
            ...base,
            create: function (
              createProperties: chrome.contextMenus.CreateProperties,
              callback?: Function,
            ) {
              if (typeof createProperties.id === 'undefined') {
                createProperties.id = `${++menuCounter}`
              }
              if (createProperties.onclick) {
                if (!hasInternalListener) addInternalListener()
                menuCallbacks[createProperties.id] = createProperties.onclick
                delete createProperties.onclick
              }
              menuCreate(createProperties, callback)
              return createProperties.id
            },
            update: invokeExtension('contextMenus.update', { noop: true }),
            remove: invokeExtension('contextMenus.remove'),
            removeAll: invokeExtension('contextMenus.removeAll'),
            onClicked: new ExtensionEvent<
              (info: chrome.contextMenus.OnClickData, tab: chrome.tabs.Tab) => void
            >('contextMenus.onClicked'),
          }

          return api
        },
      },

      cookies: {
        factory: (base) => {
          return {
            ...base,
            get: invokeExtension('cookies.get'),
            getAll: invokeExtension('cookies.getAll'),
            set: invokeExtension('cookies.set'),
            remove: invokeExtension('cookies.remove'),
            getAllCookieStores: invokeExtension('cookies.getAllCookieStores'),
            onChanged: new ExtensionEvent('cookies.onChanged'),
          }
        },
      },

      // Answered by the app over its own download list, but for the
      // stand-ins left marked noop.
      downloads: {
        factory: (base) => {
          return {
            ...base,
            acceptDanger: invokeExtension('downloads.acceptDanger', { noop: true }),
            cancel: invokeExtension('downloads.cancel'),
            download: invokeExtension('downloads.download'),
            erase: invokeExtension('downloads.erase'),
            getFileIcon: invokeExtension('downloads.getFileIcon'),
            open: invokeExtension('downloads.open'),
            pause: invokeExtension('downloads.pause'),
            removeFile: invokeExtension('downloads.removeFile'),
            resume: invokeExtension('downloads.resume'),
            search: invokeExtension('downloads.search'),
            setUiOptions: invokeExtension('downloads.setUiOptions', { noop: true }),
            show: invokeExtension('downloads.show'),
            showDefaultFolder: invokeExtension('downloads.showDefaultFolder'),
            onChanged: new ExtensionEvent('downloads.onChanged'),
            onCreated: new ExtensionEvent('downloads.onCreated'),
            onDeterminingFilename: new ExtensionEvent('downloads.onDeterminingFilename'),
            onErased: new ExtensionEvent('downloads.onErased'),
          }
        },
      },

      extension: {
        factory: (base) => {
          return {
            ...base,
            isAllowedFileSchemeAccess: invokeExtension('extension.isAllowedFileSchemeAccess', {
              noop: true,
              defaultResponse: false,
            }),
            isAllowedIncognitoAccess: invokeExtension('extension.isAllowedIncognitoAccess', {
              noop: true,
              defaultResponse: false,
            }),
            // TODO: Add native implementation
            getViews: () => [],
          }
        },
      },

      // Answered by the app over its own history, but for addUrl, a
      // stand-in: a page an extension adds would read as the person's.
      history: {
        shouldInject: () => !!manifest.permissions?.includes('history'),
        factory: (base) => {
          return {
            ...base,
            addUrl: invokeExtension('history.addUrl', { noop: true }),
            deleteAll: invokeExtension('history.deleteAll'),
            deleteRange: invokeExtension('history.deleteRange'),
            deleteUrl: invokeExtension('history.deleteUrl'),
            getVisits: invokeExtension('history.getVisits'),
            search: invokeExtension('history.search'),
            onVisited: new ExtensionEvent('history.onVisited'),
            onVisitRemoved: new ExtensionEvent('history.onVisitRemoved'),
          }
        },
      },

      // Answered by the app: the web sign-in flow alone, since the
      // browser has no Google account for getAuthToken to hand out.
      identity: {
        shouldInject: () => !!manifest.permissions?.includes('identity'),
        factory: (base) => {
          return {
            ...base,
            getRedirectURL: (path = '') =>
              `https://${extensionId}.chromiumapp.org/${String(path).replace(/^\//, '')}`,
            launchWebAuthFlow: invokeExtension('identity.launchWebAuthFlow'),
          }
        },
      },

      sidePanel: {
        shouldInject: () => !!manifest.permissions?.includes('sidePanel'),
        factory: (base) => {
          return {
            ...base,
            close: invokeExtension('sidePanel.close'),
            getLayout: invokeExtension('sidePanel.getLayout'),
            getOptions: invokeExtension('sidePanel.getOptions'),
            getPanelBehavior: invokeExtension('sidePanel.getPanelBehavior'),
            open: invokeExtension('sidePanel.open'),
            setOptions: invokeExtension('sidePanel.setOptions'),
            setPanelBehavior: invokeExtension('sidePanel.setPanelBehavior'),
            onClosed: new ExtensionEvent('sidePanel.onClosed'),
            onOpened: new ExtensionEvent('sidePanel.onOpened'),
          }
        },
      },

      i18n: {
        shouldInject: () => manifest.manifest_version === 3,
        factory: (base) => {
          // Electron configuration prevented this API from being available.
          // https://github.com/electron/electron/pull/45031
          if (base.getMessage) {
            return base
          }

          return {
            ...base,
            getUILanguage: () => 'en-US',
            getAcceptLanguages: (callback: any) => {
              const results = ['en-US']
              if (callback) {
                queueMicrotask(() => callback(results))
              }
              return Promise.resolve(results)
            },
            getMessage: (messageName: string) => messageName,
          }
        },
      },

      notifications: {
        factory: (base) => {
          return {
            ...base,
            clear: invokeExtension('notifications.clear'),
            create: invokeExtension('notifications.create'),
            getAll: invokeExtension('notifications.getAll'),
            getPermissionLevel: invokeExtension('notifications.getPermissionLevel'),
            update: invokeExtension('notifications.update'),
            onClicked: new ExtensionEvent('notifications.onClicked'),
            onButtonClicked: new ExtensionEvent('notifications.onButtonClicked'),
            onClosed: new ExtensionEvent('notifications.onClosed'),
          }
        },
      },

      permissions: {
        factory: (base) => {
          const request = invokeExtension('permissions.request')
          return {
            ...base,
            contains: invokeExtension('permissions.contains'),
            getAll: invokeExtension('permissions.getAll'),
            remove: invokeExtension('permissions.remove'),
            // As Chrome's, refused outside a user gesture, so a page cannot
            // stack up permission dialogs. A worker has no user activation
            // to read here, and in Chrome an action click lends it one, so
            // its requests go through.
            request: (...args: any[]) => {
              if ((globalThis as any).navigator?.userActivation?.isActive !== false) {
                return request(...args)
              }
              const error = new Error('This function must be called during a user gesture')
              const callback = typeof args[args.length - 1] === 'function' ? args.pop() : undefined
              if (!callback) return Promise.reject(error)
              const runtime = chrome.runtime as any
              if (runtime) runtime.lastError = { message: error.message }
              try {
                callback()
              } finally {
                if (runtime) delete runtime.lastError
              }
            },
            onAdded: new ExtensionEvent('permissions.onAdded'),
            onRemoved: new ExtensionEvent('permissions.onRemoved'),
          }
        },
      },

      privacy: {
        factory: (base) => {
          return {
            ...base,
            network: {
              networkPredictionEnabled: new ChromeSetting(false),
              webRTCIPHandlingPolicy: new ChromeSetting('default'),
            },
            services: {
              // Off, and the asking extension's: the in-app browser saves
              // and fills nothing itself, so a password manager is already
              // the one that does (Bitwarden asks to be made it otherwise).
              autofillAddressEnabled: new ChromeSetting(false, 'controlled_by_this_extension'),
              autofillCreditCardEnabled: new ChromeSetting(false, 'controlled_by_this_extension'),
              passwordSavingEnabled: new ChromeSetting(false, 'controlled_by_this_extension'),
            },
            websites: {
              hyperlinkAuditingEnabled: new ChromeSetting(true),
            },
          }
        },
      },

      runtime: {
        factory: (base) => {
          return {
            ...base,
            onMessage: withSenderTab(base?.onMessage, (args) => args[1]),
            onMessageExternal: withSenderTab(base?.onMessageExternal, (args) => args[1]),
            onConnect: withSenderTab(base?.onConnect, (args) => args[0]?.sender),
            onConnectExternal: withSenderTab(base?.onConnectExternal, (args) => args[0]?.sender),
            connectNative: (application: string) => {
              const port = new NativePort()
              const receive = port._receive.bind(port)
              const disconnect = port._disconnect.bind(port)
              const callback: ConnectNativeCallback = (connectionId, send) => {
                port._init(connectionId, send)
              }
              electron.connectNative(extensionId, application, receive, disconnect, callback)
              return port
            },
            // Electron never dispatches onInstalled, so a worker asks what
            // happened to it once its first listener is added.
            ...(typeof document === 'undefined' ? { onInstalled: installedEvent } : {}),
            openOptionsPage: invokeExtension('runtime.openOptionsPage'),
            sendNativeMessage: invokeExtension('runtime.sendNativeMessage'),
          }
        },
      },

      storage: {
        factory: (base) => {
          const local = base && base.local
          return {
            ...base,
            // TODO: provide a backend for browsers to opt-in to
            managed: local,
            sync: local,
          }
        },
      },

      tabs: {
        factory: (base) => {
          const api = {
            ...base,
            create: invokeExtension('tabs.create'),
            executeScript: async function (
              arg1: unknown,
              arg2: unknown,
              arg3: unknown,
            ): Promise<any> {
              // Electron's implementation of chrome.tabs.executeScript is in
              // C++, but it doesn't support implicit execution in the active
              // tab. To handle this, we need to get the active tab ID and
              // pass it into the C++ implementation ourselves.
              if (typeof arg1 === 'object') {
                const [activeTab] = await api.query({
                  active: true,
                  windowId: chrome.windows.WINDOW_ID_CURRENT,
                })
                return api.executeScript(activeTab.id, arg1, arg2)
              } else {
                return (base.executeScript as typeof chrome.tabs.executeScript)(
                  arg1 as number,
                  arg2 as chrome.tabs.InjectDetails,
                  arg3 as () => {},
                )
              }
            },
            get: invokeExtension('tabs.get'),
            getCurrent: invokeExtension('tabs.getCurrent'),
            getAllInWindow: invokeExtension('tabs.getAllInWindow'),
            insertCSS: invokeExtension('tabs.insertCSS'),
            query: invokeExtension('tabs.query'),
            reload: invokeExtension('tabs.reload'),
            update: invokeExtension('tabs.update'),
            remove: invokeExtension('tabs.remove'),
            goBack: invokeExtension('tabs.goBack'),
            goForward: invokeExtension('tabs.goForward'),
            onCreated: new ExtensionEvent('tabs.onCreated'),
            onRemoved: new ExtensionEvent('tabs.onRemoved'),
            onUpdated: new ExtensionEvent('tabs.onUpdated'),
            onActivated: new ExtensionEvent('tabs.onActivated'),
            onReplaced: new ExtensionEvent('tabs.onReplaced'),
          }
          return api
        },
      },

      topSites: {
        factory: () => {
          return {
            get: invokeExtension('topSites.get', { noop: true, defaultResponse: [] }),
          }
        },
      },

      webNavigation: {
        factory: (base) => {
          return {
            ...base,
            getFrame: invokeExtension('webNavigation.getFrame'),
            getAllFrames: invokeExtension('webNavigation.getAllFrames'),
            onBeforeNavigate: new ExtensionEvent('webNavigation.onBeforeNavigate'),
            onCommitted: new ExtensionEvent('webNavigation.onCommitted'),
            onCompleted: new ExtensionEvent('webNavigation.onCompleted'),
            onCreatedNavigationTarget: new ExtensionEvent(
              'webNavigation.onCreatedNavigationTarget',
            ),
            onDOMContentLoaded: new ExtensionEvent('webNavigation.onDOMContentLoaded'),
            onErrorOccurred: new ExtensionEvent('webNavigation.onErrorOccurred'),
            onHistoryStateUpdated: new ExtensionEvent('webNavigation.onHistoryStateUpdated'),
            onReferenceFragmentUpdated: new ExtensionEvent(
              'webNavigation.onReferenceFragmentUpdated',
            ),
            onTabReplaced: new ExtensionEvent('webNavigation.onTabReplaced'),
          }
        },
      },

      webRequest: {
        factory: (base) => {
          return {
            ...base,
            onHeadersReceived: new ExtensionEvent('webRequest.onHeadersReceived'),
          }
        },
      },

      windows: {
        factory: (base) => {
          return {
            ...base,
            WINDOW_ID_NONE: -1,
            WINDOW_ID_CURRENT: -2,
            get: invokeExtension('windows.get'),
            getCurrent: invokeExtension('windows.getCurrent'),
            getLastFocused: invokeExtension('windows.getLastFocused'),
            getAll: invokeExtension('windows.getAll'),
            create: invokeExtension('windows.create'),
            update: invokeExtension('windows.update'),
            remove: invokeExtension('windows.remove'),
            onCreated: new ExtensionEvent('windows.onCreated'),
            onRemoved: new ExtensionEvent('windows.onRemoved'),
            onFocusChanged: new ExtensionEvent('windows.onFocusChanged'),
            onBoundsChanged: new ExtensionEvent('windows.onBoundsChanged'),
          }
        },
      },
    }

    // Initialize APIs
    Object.keys(apiDefinitions).forEach((key: any) => {
      const apiName: keyof typeof chrome = key
      const baseApi = chrome[apiName] as any
      const api = apiDefinitions[apiName]!

      // Allow APIs to opt-out of being available in this context.
      if (api.shouldInject && !api.shouldInject()) return

      // A getter that cannot be redefined: Chromium puts its own bindings
      // back over a configurable property when an extension's permissions
      // change, and a Proxy an extension wraps `chrome` in (NordPass) may
      // answer its own objects for an accessor, which a frozen data
      // property forbids. Writes are ignored, as freezing ignored them.
      const value = api.factory(baseApi)
      Object.defineProperty(chrome, apiName, {
        get: () => value,
        set: () => {},
        enumerable: true,
        configurable: false,
      })
    })

    // Remove access to internals
    delete (globalThis as any).electron

    if ('browser' in globalThis) {
      Object.defineProperty(globalThis, 'browser', {
        value: chrome,
        enumerable: true,
        configurable: true,
        writable: true,
      })
    }

    void 0 // no return
  }

  if (!process.contextIsolated) {
    console.warn(`injectExtensionAPIs: context isolation disabled in ${location.href}`)
    mainWorldScript()
    return
  }

  try {
    // Expose extension IPC to main world
    contextBridge.exposeInMainWorld('electron', electronContext)

    // Mutate global 'chrome' object with additional APIs in the main world.
    if ('executeInMainWorld' in contextBridge) {
      ;(contextBridge as any).executeInMainWorld({
        func: mainWorldScript,
      })
    } else {
      // TODO(mv3): remove webFrame usage
      webFrame.executeJavaScript(`(${mainWorldScript}());`)
    }
  } catch (error) {
    console.error(`injectExtensionAPIs error (${location.href})`)
    console.error(error)
  }
}
