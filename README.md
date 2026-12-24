# Packetfall

A network simulator where an AI agent breaks the network and you fix it.

Early days, but playable. There are no installers yet, so you run it from this folder.
See [PLAN.md](PLAN.md) for what's next.

## Play

Needs [Node](https://nodejs.org) 22.18 or newer.

```
npm install
npm run app
```

The first run downloads Electron. Pick a tier to get a random broken office network, click devices
to open their consoles, and press **Check my fix** when you think you've got it.

Prefer a terminal? `npm run play -- --new` does the same thing there. Type `help` to start.

Labs are saved in `.packetfall` in your home folder.

## Let an agent make the lab

In the app's ticket list, under **Your agent**, press **Connect** next to the Claude app or Claude
Code. For any other agent, open **Another agent** and paste the settings it shows. Agents run
Packetfall from this folder, so connect again if you move it.

Then ask for something like "give me a tier 2 ticket, no spoilers". The ticket shows up in the app by
itself, and so do any hints you ask for. In a terminal, play it by its id:

```
npm run play -- <lab id>
```

## Work on it

`npm test` runs the tests, `npm run test:app` drives the real app, and `npm run typecheck` checks
types. [CLAUDE.md](CLAUDE.md) explains
the layout and the rules.
