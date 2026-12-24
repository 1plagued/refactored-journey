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

Packetfall has an MCP server. To add it to Claude Code, run this from the repo folder:

```
claude mcp add packetfall -- node "<full path to this repo>/packages/mcp/src/main.ts"
```

Then ask for something like "give me a tier 2 ticket, no spoilers". The lab
shows up in the app's ticket list. In a terminal, play it by its id:

```
npm run play -- <lab id>
```

## Work on it

`npm test` runs the tests, `npm run test:app` drives the real app, and `npm run typecheck` checks
types. [CLAUDE.md](CLAUDE.md) explains
the layout and the rules.
