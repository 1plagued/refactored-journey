# Packetfall

A network simulator where an AI agent breaks the network and you fix it.

Early days, but playable. See [PLAN.md](PLAN.md) for what's next.

## Install

| System | Download |
|---|---|
| Windows | [Packetfall-windows.exe](https://github.com/1plagued/refactored-journey/releases/latest/download/Packetfall-windows.exe) |
| macOS 13 or newer | [Packetfall-mac.dmg](https://github.com/1plagued/refactored-journey/releases/latest/download/Packetfall-mac.dmg) |
| Ubuntu, Debian and Mint | [Packetfall-linux.deb](https://github.com/1plagued/refactored-journey/releases/latest/download/Packetfall-linux.deb) |
| Other Linux | [Packetfall-linux.AppImage](https://github.com/1plagued/refactored-journey/releases/latest/download/Packetfall-linux.AppImage) |

The app isn't signed, because certificates cost money. So the first time you open it:

- **Windows** may say it protected your PC. Press **More info**, then **Run anyway**. On PCs with Smart App
  Control on, Windows can block unsigned apps completely, and it has no way to let a single one through.
- **macOS**: drag Packetfall into Applications and open it. When macOS refuses, go to System Settings, then
  **Privacy & Security**, and press **Open Anyway** next to its name.
- **The AppImage** has to be made executable first. That's a checkbox in the file's properties.

For a new version, press **Check for updates** at the bottom of the ticket list. Windows and Linux update
from there. On a Mac it opens the download page. Your labs are kept.

## Play

Pick a tier to get a random broken office network, click devices to open their consoles, and press
**Check my fix** when you think you've got it.

Labs are saved in `.packetfall` in your home folder.

## Let an agent make the lab

In the app's ticket list, under **Your agent**, press **Connect** next to the Claude app or Claude
Code. For any other agent, open **Another agent** and paste the settings it shows. Agents start
Packetfall from where it is now, so connect again if you move it.

Then ask for something like "give me a tier 2 ticket, no spoilers". The ticket shows up in the app by
itself, and so do any hints you ask for.

## Run it from this folder

Needs [Node](https://nodejs.org) 22.18 or newer. The first run downloads Electron.

```
npm install
npm run app
```

Prefer a terminal? `npm run play -- --new` makes a lab there, and `npm run play -- <lab id>` plays one
your agent made. Type `help` to start.

## Work on it

`npm test` runs the tests, `npm run test:app` drives the real app, and `npm run typecheck` checks
types. `npm run dist -w apps/desktop` builds the installer for your system. [CLAUDE.md](CLAUDE.md)
explains the layout and the rules, and how to release a version.
