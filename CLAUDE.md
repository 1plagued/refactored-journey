# Packetfall

A desktop network simulator. An AI agent breaks a network over MCP, and the player fixes it
through a Cisco-style CLI. The roadmap and the reasons behind decisions are in `PLAN.md`. That file is
kept out of git, so it's only on the owner's computer: don't commit it or link to it.

## Commands

Needs Node 22.18 or newer. Node runs the TypeScript directly, so there is no build step.

- `npm install`
- `npm run app`: build and open the desktop app (`npm run app:dev` reloads as you edit)
- `npm test`: all tests except the app's
- `npm run test:app`: build the app and drive it in a hidden window
- `npm run dist -w apps/desktop`: build this system's installers into `apps/desktop/dist`
- `npm run test:installers -w apps/desktop`: build them, then install, update and drive the result. Outside
  CI it skips whatever would change the computer itself
- `node --test packages/engine/test/forwarding.test.ts`: one test file
- `npm run typecheck`
- `npm run play`: play the newest lab in a terminal, or make one if there are none
- `npm run mcp`: start the MCP server on stdio

## Layout

- `packages/engine`: network model, forwarding, CLI, faults, lab proof and grading
- `packages/store`: lab files on disk (`PACKETFALL_HOME`, default `~/.packetfall`)
- `packages/mcp`: MCP server, a thin layer over engine and store
- `packages/play`: terminal client
- `apps/desktop`: Electron app. `src/main` owns the files, `src/preload` is the bridge, and
  `src/renderer` is the window. `src/shared/api.ts` lists everything the window can ask for.
  `src/main/mcp.ts` is the MCP server agents start, and `agents.ts` connects them to it

## Rules that must hold

1. **The engine decides what the network does.** Never let a client, an MCP tool or a model say
   whether something is reachable. Call the engine.
2. **The engine stays pure.** No dependencies, no Node APIs, no I/O, no clock, no `Math.random`.
   Randomness comes from a seed that is passed in.
3. **No lab ships unproven.** Every lab goes through `proveLab`: healthy, then broken, then fixed.
   The fix is a list of CLI commands, so the proof also shows the player can type it.
4. **No spoilers over MCP.** Before a lab is solved, tools return symptoms only, plus one hint at a
   time from `give_hint`. Never return the fault, its device or its fix.
5. **One grader.** Every client grades with `LabStore.grade`, so they can't disagree.
6. **The window is untrusted.** The renderer has no Node access and no network. It never receives the
   fault: `labs.ts` sends only the hints already given, and the cause once the lab is solved.
7. **It runs on Windows, macOS and Linux.** Use `node:path` and `node:os` for paths. Keep npm
   scripts free of shell syntax such as `&&`, `rm` or `VAR=x`.
8. **Nothing but MCP messages on stdout in `packages/mcp`.** Log to stderr.

## Conventions

- Only TypeScript that Node can strip: no enums, namespaces or constructor parameter properties.
  Imports end in `.ts`, and type imports use `import type`.
- Config is plain JSON (`NetworkConfig`). ARP and MAC tables live in `Network` and are never saved.
- Adding a fault: add it to `faults.ts` with its fix commands and three hints. `faults.test.ts`
  picks it up and proves every place it can be applied.
- Adding a CLI command: add a pattern to the table for its mode in `cli/`. Abbreviations, `?` and
  tab completion come from the pattern.
- Everything in `apps/desktop` is a dev dependency on purpose. It all gets bundled.
- The icon is `apps/desktop/build/icon.svg`. After editing it, run `npm run icon -w apps/desktop`.
- `LabStore.watch` sees other programs' changes because every write starts as a temporary file in the
  labs folder. Write lab files through `#write` only, or the app won't notice.
- Tests must never touch real agent settings. `drive.ts` swaps the home and settings folders.
- The app's version is the one in `apps/desktop/package.json`. Updates compare it, so raise it for every
  release.
- To release: merge the new version, start the Release workflow from GitHub's Actions tab, then check the draft
  and publish it. Never publish it yourself: every installed app is offered it.
- Installer names in `electron-builder.ts` carry no version. An AppImage has to keep its name when it updates,
  or agents lose it.
- `updates.ts` never checks or downloads by itself. To practise in a copy that runs from source, put a
  `dev-app-update.yml` in `apps/desktop`. See the update test in `app.e2e.ts`.
- Console keys live in `line-editor.ts`, which needs no terminal or window to test.
- When behavior differs from real gear on purpose, list it in `PLAN.md` under "Where it's simpler
  than real gear", if you have that file.
- Use our own names and icons, not Cisco's.
- Tests describe network behavior ("floods an unknown destination in the same VLAN only"), not
  function names.

## Scope

v0.1 was the engine, five faults, MCP and terminal play. v0.2 was the desktop app. v0.3 connected
agents to it live. v0.4 is installers and updates. Don't add OSPF, spanning tree, ACLs or
DHCP early. Story mode is v10. Keep it possible, but don't build for it.
