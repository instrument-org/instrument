// The public types name `chrome.*`, so a consumer reads them with this
// package's @types/chrome; TypeScript keeps the directive only when asked.
/// <reference types="chrome" preserve="true" />

export * from './browser'
export { setSessionPartitionResolver } from './browser/partition'
