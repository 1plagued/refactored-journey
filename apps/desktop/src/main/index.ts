import { existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, autoUpdater as systemUpdater, BrowserWindow, clipboard, ipcMain, Menu, nativeTheme, session, shell } from 'electron'
import type { MenuItemConstructorOptions } from 'electron'
import { AppImageUpdater, autoUpdater } from 'electron-updater'
import { LabStore } from '@packetfall/store'
import icon from '../../build/icon.png?asset'
import { API_METHODS, LABS_CHANGED, UPDATE_STATUS } from '../shared/api.ts'
import type { Api } from '../shared/api.ts'
import { agentApi } from './agents.ts'
import { ownAppImage } from './appimage.ts'
import { labApi } from './labs.ts'
import { updateApi } from './updates.ts'

const here = fileURLToPath(new URL('.', import.meta.url))
const page = join(here, '../renderer/index.html')
/** Set by electron-vite in dev, so the page reloads as it is edited. */
const devServer = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']

/** Compares paths, not addresses, because Chromium and Node escape characters such as ~ and [ differently. */
function isOurPage(address: string): boolean {
  if (devServer) return address.startsWith(devServer)
  return address.startsWith('file:') && relative(page, fileURLToPath(address)) === ''
}

/** The same repo as in electron-builder.ts. */
const DOWNLOADS = 'https://github.com/1plagued/refactored-journey/releases/latest'
/** Lets a copy that runs from source practise updating. electron-updater reads this file, and installed apps ignore it. */
const practice = !app.isPackaged && existsSync(join(app.getAppPath(), 'dev-app-update.yml'))

let window: BrowserWindow | undefined

function open(): void {
  window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 860,
    minHeight: 560,
    show: false,
    title: 'Packetfall',
    icon,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#12191e' : '#e7ebee',
    webPreferences: { preload: join(here, '../preload/index.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  // Tests drive the app without putting a window in front of whatever you are doing.
  if (!process.env['PACKETFALL_HIDDEN']) window.once('ready-to-show', () => window?.show())
  window.on('closed', () => (window = undefined))
  // This is a single page with no links out. Nothing should ever navigate or open a window.
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  void (devServer ? window.loadURL(devServer) : window.loadFile(page))
}

function menu(): Menu {
  const view: MenuItemConstructorOptions[] = [
    { role: 'resetZoom' },
    { role: 'zoomIn' },
    { role: 'zoomOut' },
    { type: 'separator' },
    { role: 'togglefullscreen' },
    ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' } as const]),
  ]
  return Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' } as const] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { label: 'View', submenu: view },
    { role: 'windowMenu' },
  ])
}

function answerWindow(store: LabStore): void {
  // electron-updater calls anything with a deb's marker file a deb. The two are packed from one folder at the same
  // time, so an AppImage can end up with that file too.
  const updater = ownAppImage(process.execPath, process.env) ? new AppImageUpdater() : autoUpdater
  if (practice) updater.forceDevUpdateConfig = true
  // An AppImage starts its new version before this one has quit, and only one copy may run. electron-updater sends
  // this through Electron's own updater once the new version is in place.
  systemUpdater.on('before-quit-for-update', () => app.releaseSingleInstanceLock())
  const api: Api = {
    ...labApi(store),
    ...agentApi(() => ({
      home: app.getPath('home'),
      appData: app.getPath('appData'),
      env: process.env,
      program: process.execPath,
      server: join(here, 'mcp.js'),
      copy: (text) => clipboard.writeText(text),
    })),
    ...updateApi({
      version: app.getVersion(),
      ...((app.isPackaged || practice) && { updater }),
      // macOS only lets signed apps replace themselves, and we don't have a certificate yet.
      manual: process.platform === 'darwin',
      openDownloads: () => shell.openExternal(DOWNLOADS),
      tell: (status) => window?.webContents.send(UPDATE_STATUS, status),
    }),
  }
  for (const name of API_METHODS) {
    const run = api[name] as (...args: unknown[]) => Promise<unknown>
    ipcMain.handle(name, (event, ...args) => {
      if (!event.senderFrame || !isOurPage(event.senderFrame.url)) throw new Error('Only the Packetfall window can do that.')
      return run(...args)
    })
  }
}

app.setName('Packetfall')
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  app.on('activate', () => {
    if (!window && app.isReady()) open()
  })
  void app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, allow) => allow(false))
    // Macs ignore the window's icon. An installed app gets its dock icon from the bundle instead.
    if (!app.isPackaged) app.dock?.setIcon(icon)
    Menu.setApplicationMenu(menu())
    const store = new LabStore()
    answerWindow(store)
    open()
    try {
      store.watch(() => window?.webContents.send(LABS_CHANGED))
    } catch (error) {
      // The list still refreshes whenever the window gets focus.
      console.error("Can't watch for new labs:", error)
    }
  })
}
