import { BrowserWindow } from 'electron'
import { ExtensionContext } from '../context'
import { ExtensionEvent } from '../router'
import { validateExtensionUrl } from './common'
import debug from 'debug'

const d = debug('electron-chrome-extensions:windows')

const getWindowState = (win: Electron.BaseWindow): chrome.windows.Window['state'] => {
  if (win.isMaximized()) return 'maximized'
  if (win.isMinimized()) return 'minimized'
  if (win.isFullScreen()) return 'fullscreen'
  return 'normal'
}

export class WindowsAPI {
  static WINDOW_ID_NONE = -1
  static WINDOW_ID_CURRENT = -2

  /** Windows `windows.create` made as popups, reported with that type. */
  private popupWindows?: WeakSet<Electron.BaseWindow>

  constructor(private ctx: ExtensionContext) {
    const handle = this.ctx.router.apiHandler()
    handle('windows.get', this.get.bind(this))
    handle('windows.getCurrent', this.getCurrent.bind(this))
    handle('windows.getLastFocused', this.getLastFocused.bind(this))
    handle('windows.getAll', this.getAll.bind(this))
    handle('windows.create', this.create.bind(this))
    handle('windows.update', this.update.bind(this))
    handle('windows.remove', this.remove.bind(this))

    this.ctx.store.on('window-added', this.observeWindow.bind(this))
  }

  private observeWindow(window: Electron.BrowserWindow) {
    const windowId = window.id

    window.on('focus', () => {
      this.onFocusChanged(windowId)
    })

    window.on('resized', () => {
      this.onBoundsChanged(windowId)
    })

    window.once('closed', () => {
      this.ctx.store.windowDetailsCache.delete(windowId)
      this.ctx.store.removeWindow(window)
      this.onRemoved(windowId)
    })

    this.onCreated(windowId)

    d(`Observing window[${windowId}]`)
  }

  private createWindowDetails(win: Electron.BaseWindow) {
    const details: Partial<chrome.windows.Window> = {
      id: win.id,
      focused: win.isFocused(),
      top: win.getPosition()[1],
      left: win.getPosition()[0],
      width: win.getSize()[0],
      height: win.getSize()[1],
      tabs: Array.from(this.ctx.store.tabs)
        .filter((tab) => {
          const ownerWindow = this.ctx.store.tabToWindow.get(tab)
          return ownerWindow?.isDestroyed() ? false : ownerWindow?.id === win.id
        })
        .map((tab) => this.ctx.store.tabDetailsCache.get(tab.id) as chrome.tabs.Tab)
        .filter(Boolean),
      incognito: !this.ctx.session.isPersistent(),
      // What windows.create asked for, as Chrome reports a popup window.
      type: this.popupWindows?.has(win) ? 'popup' : 'normal', // TODO
      state: getWindowState(win),
      alwaysOnTop: win.isAlwaysOnTop(),
      sessionId: 'default', // TODO
    }

    this.ctx.store.windowDetailsCache.set(win.id, details)
    return details
  }

  private getWindowDetails(win: Electron.BaseWindow) {
    if (this.ctx.store.windowDetailsCache.has(win.id)) {
      return this.ctx.store.windowDetailsCache.get(win.id)
    }
    const details = this.createWindowDetails(win)
    return details
  }

  private getWindowFromId(id: number, event?: ExtensionEvent) {
    if (id === WindowsAPI.WINDOW_ID_CURRENT) {
      return this.getCallerWindow(event) ?? this.ctx.store.getCurrentWindow()
    } else {
      return this.ctx.store.getWindowById(id)
    }
  }

  /**
   * The window a page calling in is a tab of, or an action popup's, which
   * Chrome takes as its current window before the last focused one
   * (ChromeExtensionFunctionDetails::GetCurrentWindowController).
   */
  private getCallerWindow(event?: ExtensionEvent) {
    if (event?.type !== 'frame') return undefined
    let window: Electron.BaseWindow | null | undefined = this.ctx.store.tabToWindow.get(
      event.sender,
    )
    if (!window && !event.sender.isDestroyed()) {
      const parent = BrowserWindow.fromWebContents(event.sender)?.getParentWindow()
      if (parent && this.ctx.store.windows.has(parent)) window = parent
    }
    return window && !window.isDestroyed() ? window : undefined
  }

  private getCurrent(event: ExtensionEvent) {
    const win = this.getWindowFromId(WindowsAPI.WINDOW_ID_CURRENT, event)
    return win ? this.getWindowDetails(win) : null
  }

  private get(event: ExtensionEvent, windowId: number) {
    const win = this.getWindowFromId(windowId, event)
    if (!win) return { id: WindowsAPI.WINDOW_ID_NONE }
    return this.getWindowDetails(win)
  }

  private getLastFocused(event: ExtensionEvent) {
    const win = this.ctx.store.getLastFocusedWindow()
    return win ? this.getWindowDetails(win) : null
  }

  private getAll(event: ExtensionEvent) {
    return Array.from(this.ctx.store.windows).map(this.getWindowDetails.bind(this))
  }

  private async create(event: ExtensionEvent, details: chrome.windows.CreateData) {
    if (details.url) {
      const urls = Array.isArray(details.url) ? details.url : [details.url]
      const resolved = urls.map((u) => validateExtensionUrl(u, event.extension))
      details = { ...details, url: Array.isArray(details.url) ? resolved : resolved[0] }
    }
    const win = await this.ctx.store.createWindow(event, details)
    if (details.type === 'popup' || details.type === 'panel') {
      this.popupWindows ??= new WeakSet()
      this.popupWindows.add(win)
      return this.createWindowDetails(win)
    }
    return this.getWindowDetails(win)
  }

  private async update(
    event: ExtensionEvent,
    windowId: number,
    updateProperties: chrome.windows.UpdateInfo = {},
  ) {
    const win = this.getWindowFromId(windowId, event)
    if (!win) return

    const props = updateProperties

    // As Chrome's Activate(): a window on screen comes to the front, and
    // one the app never shows (an extension's own) shows its tab instead.
    if (props.focused === true) {
      if (win.isVisible()) {
        win.focus()
      } else {
        const tab = this.ctx.store.getActiveTabFromWindow(win)
        if (tab && !tab.isDestroyed()) this.ctx.store.impl.selectTab?.(tab, win)
      }
    }

    if (props.state) {
      switch (props.state) {
        case 'maximized':
          win.maximize()
          break
        case 'minimized':
          win.minimize()
          break
        case 'normal': {
          if (win.isMinimized() || win.isMaximized()) {
            win.restore()
          }
          break
        }
      }
    }

    return this.createWindowDetails(win)
  }

  // As Chrome's windows.remove: the window is closed the way a person
  // closes it, and windows.onRemoved goes out once it has closed.
  private async remove(event: ExtensionEvent, windowId: number = WindowsAPI.WINDOW_ID_CURRENT) {
    const win = this.getWindowFromId(windowId, event)
    if (!win) {
      throw new Error(`No window with id: ${windowId}.`)
    }
    if (typeof this.ctx.store.impl.removeWindow === 'function') {
      await this.ctx.store.impl.removeWindow(win)
    } else {
      win.close()
    }
  }

  onCreated(windowId: number) {
    const window = this.ctx.store.getWindowById(windowId)
    if (!window) return
    const windowDetails = this.getWindowDetails(window)
    this.ctx.router.broadcastEvent('windows.onCreated', windowDetails)
  }

  onRemoved(windowId: number) {
    this.ctx.router.broadcastEvent('windows.onRemoved', windowId)
  }

  onFocusChanged(windowId: number) {
    if (this.ctx.store.lastFocusedWindowId === windowId) return

    this.ctx.store.lastFocusedWindowId = windowId
    this.ctx.router.broadcastEvent('windows.onFocusChanged', windowId)
  }

  onBoundsChanged(windowId: number) {
    const window = this.ctx.store.getWindowById(windowId)
    if (!window) return
    const windowDetails = this.createWindowDetails(window)
    this.ctx.router.broadcastEvent('windows.onBoundsChanged', windowDetails)
  }
}
