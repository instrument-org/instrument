// Builds dist/ as the npm release laid it out (package.json `exports`):
// CommonJS and ESM builds of main's entry and of the browser action element,
// and the session preload, one file the app loads by path.
const esbuild = require('esbuild')

const outdir = process.env.OUT_DIR || 'dist'
const prod = process.env.NODE_ENV === 'production'

const external = [
  'node:crypto',
  'node:events',
  'node:fs',
  'node:module',
  'node:os',
  'node:path',
  'node:stream',
  'node:stream/promises',
  'electron',
  'debug',
  'electron-chrome-extensions/preload',
]

function createConfig(opts) {
  return {
    bundle: true,
    target: 'es2020',
    sourcemap: !prod,
    minify: false,
    external,
    ...opts,
    outfile: `${outdir}/${opts.outfile}`,
    // The ESM build reads its own folder from `import.meta`, which has no
    // `__dirname`.
    define: opts.format === 'esm' ? { __dirname: 'import.meta.dirname' } : {},
  }
}

const configs = [
  createConfig({ entryPoints: ['src/index.ts'], outfile: 'cjs/index.js', platform: 'node' }),
  createConfig({
    entryPoints: ['src/index.ts'],
    outfile: 'esm/index.mjs',
    platform: 'node',
    format: 'esm',
  }),
  createConfig({
    entryPoints: ['src/preload.ts'],
    outfile: 'chrome-extension-api.preload.js',
    platform: 'browser',
    sourcemap: false,
  }),
  createConfig({
    entryPoints: ['src/browser-action.ts'],
    outfile: 'cjs/browser-action.js',
    platform: 'browser',
    format: 'cjs',
    sourcemap: false,
  }),
  createConfig({
    entryPoints: ['src/browser-action.ts'],
    outfile: 'esm/browser-action.mjs',
    platform: 'browser',
    format: 'esm',
    sourcemap: false,
  }),
]

Promise.all(configs.map((config) => esbuild.build(config))).catch(() => {
  process.exitCode = 1
})
