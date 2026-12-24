# Packetfall

A network simulator where an AI agent breaks the network and you fix it.

Early days: the engine, the command line and the agent tools work, and you play in a terminal.
The desktop app is next. See [PLAN.md](PLAN.md).

## Play

Needs [Node](https://nodejs.org) 22.18 or newer.

```
npm install
npm run play -- --new
```

That makes a random broken office network. Type `help` to see what you can do, `connect SW1` to
open a console, and `check` when you think you've fixed it.

Labs are saved in `.packetfall` in your home folder.

## Let an agent make the lab

Packetfall has an MCP server. To add it to Claude Code, run this from the repo folder:

```
claude mcp add packetfall -- node "<full path to this repo>/packages/mcp/src/main.ts"
```

Then ask for something like "give me a tier 2 ticket, no spoilers". The agent gives you a lab id
to play:

```
npm run play -- <lab id>
```

## Work on it

`npm test` runs the tests and `npm run typecheck` checks types. [CLAUDE.md](CLAUDE.md) explains
the layout and the rules.
