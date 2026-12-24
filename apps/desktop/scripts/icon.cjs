// Turns build/icon.svg into build/icon.png. Run "npm run icon -w apps/desktop" after editing the SVG.
const { app, BrowserWindow } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const SIZE = 1024
const build = join(__dirname, '../build')

app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: SIZE, height: SIZE, useContentSize: true, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } })
  const svg = readFileSync(join(build, 'icon.svg'), 'utf8')
  const page = `<style>*{margin:0}svg{display:block;width:${SIZE}px;height:${SIZE}px}</style>${svg}`
  await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`)
  const image = await window.webContents.capturePage({ x: 0, y: 0, width: SIZE, height: SIZE })
  writeFileSync(join(build, 'icon.png'), image.resize({ width: SIZE, height: SIZE }).toPNG())
  app.quit()
})
