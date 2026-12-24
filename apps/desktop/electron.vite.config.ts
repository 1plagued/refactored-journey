import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

/** Lists the licenses of everything that ends up in the bundle. The installers carry these files. */
const license = { fileName: 'licenses.md' }

/** The page may only load its own files. Left out in dev, where Vite needs inline scripts. */
const POLICY = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:"

// Every package is a dev dependency, so all code is bundled and the app ships without node_modules.
export default defineConfig({
  main: {
    // The MCP server ships inside the app, so agents can start it without Node or this repo.
    build: { license, rolldownOptions: { input: { index: 'src/main/index.ts', mcp: 'src/main/mcp.ts' } } },
  },
  preload: {
    // Sandboxed preload scripts can't be ES modules.
    build: { rolldownOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } } },
  },
  renderer: {
    // Keep fonts as files. Inlined ones would be data: URLs, which the policy blocks.
    build: { license, assetsInlineLimit: 0 },
    plugins: [
      react(),
      {
        name: 'content-security-policy',
        apply: 'build',
        transformIndexHtml: () => [
          { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: POLICY }, injectTo: 'head-prepend' },
        ],
      },
    ],
  },
})
