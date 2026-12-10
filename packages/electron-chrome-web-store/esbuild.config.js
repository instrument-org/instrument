// Builds dist/ as the npm release laid it out (package.json `exports`):
// CommonJS and ESM builds of main's entry, and the store page's preload, one
// file the app loads by path.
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
  'adm-zip',
  'pbf',
  'electron-chrome-web-store/preload',
]

// Left in the CommonJS build, which cannot require an ES module.
const esmOnlyModules = ['pbf']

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
  createConfig({
    entryPoints: ['src/browser/index.ts'],
    outfile: 'cjs/browser/index.js',
    platform: 'node',
    external: external.filter((module) => !esmOnlyModules.includes(module)),
  }),
  createConfig({
    entryPoints: ['src/browser/index.ts'],
    outfile: 'esm/browser/index.mjs',
    platform: 'neutral',
    format: 'esm',
  }),
  createConfig({
    entryPoints: ['src/renderer/chrome-web-store.preload.ts'],
    outfile: 'chrome-web-store.preload.js',
    platform: 'browser',
    sourcemap: false,
  }),
]

Promise.all(configs.map((config) => esbuild.build(config))).catch(() => {
  process.exitCode = 1
})
