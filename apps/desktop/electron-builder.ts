import type { Configuration } from 'electron-builder'

/** The installers. `npm run dist` builds the ones for this system into dist. */
export default {
  appId: 'io.github.1plagued.packetfall',
  productName: 'Packetfall',
  copyright: 'Copyright © 2026 1plagued',
  extraMetadata: {
    // The npm name has a scope in it, which doesn't work as a program or folder name.
    name: 'packetfall',
    productName: 'Packetfall',
    // Lets Linux tell which windows are ours.
    desktopName: 'packetfall.desktop',
  },

  directories: { output: 'dist' },
  // Everything is bundled into out, so there are no node_modules to ship.
  files: ['out', 'package.json'],
  npmRebuild: false,
  extraResources: [
    { from: 'out/main/licenses.md', to: 'licenses/app.md' },
    { from: 'out/renderer/licenses.md', to: 'licenses/window.md' },
  ],

  // Installed apps look for updates here. DOWNLOADS in src/main/index.ts has to name the same repo.
  publish: { provider: 'github', owner: '1plagued', repo: 'refactored-journey' },

  // File names carry no version. The README can link to the newest one, and an AppImage keeps its name when it
  // updates, so agents that point at it still find it.
  win: { target: 'nsis', artifactName: 'Packetfall-windows.${ext}' },
  nsis: { oneClick: true, perMachine: false },

  mac: {
    target: { target: 'dmg', arch: 'universal' },
    artifactName: 'Packetfall-mac.${ext}',
    category: 'public.app-category.education',
    // We have no Apple certificate. Without this stand-in signature, macOS calls the app damaged and won't offer to
    // open it at all.
    identity: '-',
    hardenedRuntime: false,
  },

  linux: {
    target: ['AppImage', 'deb'],
    artifactName: 'Packetfall-linux.${ext}',
    executableName: 'packetfall',
    // App menus on Linux skip PNGs as big as ours.
    icon: 'build/icon.svg',
    syncDesktopName: true,
    category: 'Education',
    synopsis: 'Fix networks that an AI agent broke',
    maintainer: '1plagued <75226094+1plagued@users.noreply.github.com>',
  },
  deb: { packageName: 'packetfall' },
  // The default kind of AppImage needs FUSE 2, which Ubuntu stopped installing in 22.04.
  toolsets: { appimage: '1.0.3' },
} satisfies Configuration
