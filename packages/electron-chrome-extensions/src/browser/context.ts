import { EventEmitter } from 'node:events'
import { ExtensionRouter } from './router'
import { ExtensionStore } from './store'

/** Shared context for extensions in a session. */
export interface ExtensionContext {
  emit: (typeof EventEmitter)['prototype']['emit']
  router: ExtensionRouter
  session: Electron.Session
  store: ExtensionStore
  /** The app's handler for an action click, set by `setActionClickHandler`. */
  actionClickHandler?: (extensionId: string, tab: Electron.WebContents) => boolean
}
