import { ExtensionContext } from '../context'
import { ExtensionEvent, HandlerCallback } from '../router'
import { matchesPattern } from './common'

enum CookieStoreID {
  Default = '0',
  Incognito = '1',
}

const onChangedCauseTranslation: { [key: string]: string } = {
  'expired-overwrite': 'expired_overwrite',
}

const createCookieDetails = (cookie: Electron.Cookie): chrome.cookies.Cookie => ({
  ...cookie,
  domain: cookie.domain || '',
  hostOnly: Boolean(cookie.hostOnly),
  session: Boolean(cookie.session),
  path: cookie.path || '',
  httpOnly: Boolean(cookie.httpOnly),
  secure: Boolean(cookie.secure),
  storeId: CookieStoreID.Default,
})

/** What an extension has: its manifest's, and what it was granted since. */
const accessOf = (ctx: ExtensionContext, extension: Electron.Extension) => {
  const manifest: chrome.runtime.Manifest = extension.manifest
  const granted = ctx.store.impl.grantedPermissions?.(extension)
  const permissions: string[] = [
    ...(manifest.permissions || []),
    ...(granted?.permissions || []),
  ]
  // A version 2 manifest lists its sites among its permissions.
  const origins = [
    ...(manifest.host_permissions || []),
    ...permissions,
    ...(granted?.origins || []),
  ]
  return { hasCookies: permissions.includes('cookies'), origins }
}

/** Whether a pattern among `origins` names the site of `url`, whatever its port or path. */
const reachesSite = (origins: string[], url: string) => {
  if (!URL.canParse(url)) return false
  const { hostname, protocol } = new URL(url)
  if (protocol !== 'http:' && protocol !== 'https:') return false
  return origins.some((origin) => {
    if (origin === '<all_urls>') return true
    const site = /^([^:/]+:\/\/[^/:]+)(:[^/]*)?\//.exec(origin.toLowerCase())?.[1]
    if (!site) return false
    // `*.example.com` names example.com too.
    return [site, site.replace('://*.', '://')].some((pattern) =>
      matchesPattern(pattern, `${protocol}//${hostname}`),
    )
  })
}

/** Whether a site the cookie is sent to is among `origins`. */
const reachesCookie = (origins: string[], { domain = '', secure }: Electron.Cookie) => {
  const host = domain.replace(/^\./, '')
  return (secure ? ['https'] : ['https', 'http']).some((scheme) =>
    reachesSite(origins, `${scheme}://${host}/`),
  )
}

export class CookiesAPI {
  private get cookies() {
    return this.ctx.session.cookies
  }

  constructor(private ctx: ExtensionContext) {
    const register = this.ctx.router.apiHandler()
    const handle = (name: string, callback: HandlerCallback) =>
      register(name, (event: ExtensionEvent, ...args) => {
        if (!accessOf(this.ctx, event.extension).hasCookies) {
          throw new Error(`${name} requires an extension with cookies permissions`)
        }
        return callback(event, ...args)
      })
    handle('cookies.get', this.get.bind(this))
    handle('cookies.getAll', this.getAll.bind(this))
    handle('cookies.set', this.set.bind(this))
    handle('cookies.remove', this.remove.bind(this))
    handle('cookies.getAllCookieStores', this.getAllCookieStores.bind(this))

    this.cookies.addListener('changed', this.onChanged)
  }

  private checkSite({ extension }: ExtensionEvent, url: string) {
    if (!reachesSite(accessOf(this.ctx, extension).origins, url)) {
      throw new Error(`No host permissions for cookies at url: "${url}".`)
    }
  }

  private async get(
    event: ExtensionEvent,
    details: chrome.cookies.CookieDetails,
  ): Promise<chrome.cookies.Cookie | null> {
    this.checkSite(event, details.url)
    // TODO: storeId
    const cookies = await this.cookies.get({
      url: details.url,
      name: details.name,
    })

    // TODO: If more than one cookie of the same name exists for the given URL,
    // the one with the longest path will be returned. For cookies with the
    // same path length, the cookie with the earliest creation time will be returned.
    return cookies.length > 0 ? createCookieDetails(cookies[0]) : null
  }

  private async getAll(
    event: ExtensionEvent,
    details: chrome.cookies.GetAllDetails,
  ): Promise<chrome.cookies.Cookie[]> {
    // TODO: storeId
    const cookies = await this.cookies.get({
      url: details.url,
      name: details.name,
      domain: details.domain,
      path: details.path,
      secure: details.secure,
      session: details.session,
    })

    const { origins } = accessOf(this.ctx, event.extension)
    return cookies.filter((cookie) => reachesCookie(origins, cookie)).map(createCookieDetails)
  }

  private async set(
    event: ExtensionEvent,
    details: chrome.cookies.SetDetails,
  ): Promise<chrome.cookies.Cookie | null> {
    this.checkSite(event, details.url)
    await this.cookies.set(details)
    const cookies = await this.cookies.get(details)
    return cookies.length > 0 ? createCookieDetails(cookies[0]) : null
  }

  private async remove(
    event: ExtensionEvent,
    details: chrome.cookies.CookieDetails,
  ): Promise<chrome.cookies.CookieDetails | null> {
    this.checkSite(event, details.url)
    try {
      await this.cookies.remove(details.url, details.name)
    } catch {
      return null
    }
    return details
  }

  private async getAllCookieStores(event: ExtensionEvent): Promise<chrome.cookies.CookieStore[]> {
    const tabIds = Array.from(this.ctx.store.tabs)
      .map((tab) => (tab.isDestroyed() ? undefined : tab.id))
      .filter(Boolean) as number[]
    return [{ id: CookieStoreID.Default, tabIds }]
  }

  private onChanged = (
    event: Electron.Event,
    cookie: Electron.Cookie,
    cause: string,
    removed: boolean,
  ) => {
    const changeInfo: chrome.cookies.CookieChangeInfo = {
      cause: onChangedCauseTranslation[cause] || cause,
      cookie: createCookieDetails(cookie),
      removed,
    }

    const sessionExtensions = this.ctx.session.extensions || this.ctx.session
    for (const extension of sessionExtensions.getAllExtensions()) {
      const { hasCookies, origins } = accessOf(this.ctx, extension)
      if (hasCookies && reachesCookie(origins, cookie)) {
        this.ctx.router.sendEvent(extension.id, 'cookies.onChanged', changeInfo)
      }
    }
  }
}
