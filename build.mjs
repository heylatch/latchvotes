// Builds dist/server.js (Node, CommonJS), dist/client.js (game client, IIFE) and the vote card from web-src/ into
// web/index.html and one minified web/app.js. web/style.css and web/fonts/ are used as they are.
import { build } from 'esbuild'
import { copyFileSync } from 'node:fs'

const common = { bundle: true, logLevel: 'warning', legalComments: 'none', charset: 'utf8' }

await build({ ...common, entryPoints: ['src/server/main.ts'], outfile: 'dist/server.js', platform: 'node', target: 'node22', format: 'cjs' })
await build({ ...common, entryPoints: ['src/client/main.ts'], outfile: 'dist/client.js', platform: 'browser', target: 'es2020', format: 'iife' })
await build({
  ...common,
  entryPoints: ['web-src/main.ts'],
  outfile: 'web/app.js',
  platform: 'browser',
  target: 'es2020',
  format: 'iife',
  minify: true,
  // the QR code library's license notice stays, at the end of the file
  legalComments: 'eof',
})
copyFileSync('web-src/index.html', 'web/index.html')
console.log('built dist/server.js, dist/client.js and web/app.js')
