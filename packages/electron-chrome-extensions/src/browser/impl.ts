/** App-specific implementation details for extensions. */
export interface ChromeExtensionImpl {
  createTab?(
    details: chrome.tabs.CreateProperties,
  ): Promise<[Electron.WebContents, Electron.BaseWindow]>
  selectTab?(tab: Electron.WebContents, window: Electron.BaseWindow): void
  /** An extension's `tabs.remove`: close the tab as a person would. The call answers once the tab is removed from the extensions (`removeTab`) or destroyed. */
  removeTab?(tab: Electron.WebContents, window: Electron.BaseWindow): void

  /**
   * Populate additional details to a tab descriptor which gets passed back to
   * background pages and content scripts.
   */
  assignTabDetails?(details: chrome.tabs.Tab, tab: Electron.WebContents): void

  createWindow?(details: chrome.windows.CreateData): Promise<Electron.BaseWindow>
  /** An extension's `windows.remove`: close the window as a person would. */
  removeWindow?(window: Electron.BaseWindow): void | Promise<void>

  requestPermissions?(
    extension: Electron.Extension,
    permissions: chrome.permissions.Permissions,
  ): Promise<boolean>

  /** Optional permissions the extension was granted before, for when it loads. */
  grantedPermissions?(
    extension: Electron.Extension,
  ): { origins: string[]; permissions: string[] } | undefined

  /** The file to draw for the extension's button in place of `iconPath`, the one it set (a path in its folder); undefined to draw its own. */
  actionIconPath?(extension: Electron.Extension, iconPath: string): string | undefined

  /** What happened to the extension that it has not been told, told once. */
  takeInstalled?(
    extension: Electron.Extension,
  ): { previousVersion?: string; reason: 'install' | 'update' } | null
}
