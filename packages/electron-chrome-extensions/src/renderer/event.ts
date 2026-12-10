import { ipcRenderer } from 'electron'

const formatIpcName = (name: string) => `crx-${name}`

type Dispatch = (...args: any[]) => void

// Each event name a context listens to, with the main world's dispatchers
// for it by subscription id. The main world keeps the listeners
// themselves: a function crossing the context bridge arrives as a new
// function each time, so one passed to removeListener could never be
// matched here to the one passed to addListener.
const subscriptions = new Map<
  string,
  {
    dispatches: Map<number, Dispatch>
    receive: (event: Electron.IpcRendererEvent, ...args: any[]) => void
  }
>()
let nextSubscriptionId = 1

export const addExtensionListener = (extensionId: string, name: string, dispatch: Dispatch) => {
  let subscription = subscriptions.get(name)
  if (!subscription) {
    const dispatches = new Map<number, Dispatch>()
    const receive = (_event: Electron.IpcRendererEvent, ...args: any[]) => {
      for (const each of [...dispatches.values()]) {
        try {
          each(...args)
        } catch (error) {
          console.error(error)
        }
      }
    }
    subscription = { dispatches, receive }
    subscriptions.set(name, subscription)
    ipcRenderer.on(formatIpcName(name), receive)
    ipcRenderer.send('crx-add-listener', extensionId, name)
  }
  const id = nextSubscriptionId++
  subscription.dispatches.set(id, dispatch)
  return id
}

export const removeExtensionListener = (extensionId: string, name: string, id: number) => {
  const subscription = subscriptions.get(name)
  if (!subscription || !subscription.dispatches.delete(id) || subscription.dispatches.size > 0) {
    return
  }
  subscriptions.delete(name)
  ipcRenderer.removeListener(formatIpcName(name), subscription.receive)
  ipcRenderer.send('crx-remove-listener', extensionId, name)
}
