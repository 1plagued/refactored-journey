# Packetfall: plan

> Packetfall is the working name. `refactored-journey` was the placeholder.
> The name is free on npm as of 2026-12-24.

## What it is

A desktop network simulator where an AI agent breaks a network and you fix it.

1. You tell your agent "give me a nasty tier 2 ticket, no spoilers."
2. The agent uses Packetfall's MCP tools to build a network, break it, and write the ticket.
3. You troubleshoot in the app through a Cisco-style command line.
4. The app grades the fix. The agent can only hand out hints.

It has to run on Windows, macOS and Linux.

## The one rule everything hangs on

**The AI never decides what the network does. The engine does.**

An agent can ask for a fault, but only the engine applies it, simulates it and grades it.
Every lab is proven three ways before a player sees it:

| Check | Must be true |
|---|---|
| Before the break | Every connection that should work does |
| After the break | At least one of them fails |
| After the known fix, typed through the same CLI the player uses | Everything works again |

If any check fails, the lab is rejected. That means no unsolvable tickets.

## How it fits together

```
 your AI agent ──MCP──▶ packages/mcp ──┐
                                       ├──▶ packages/engine   (all the network logic)
 you ──▶ packages/play (terminal) ─────┤
 you ──▶ apps/desktop (v0.2) ──────────┘
                    packages/store = lab files on disk, shared by all of them
```

- **engine**: plain TypeScript with no dependencies, no file access and no UI. It can run
  anywhere, including a browser demo later.
- **store**: saves labs under `~/.packetfall/labs`, so the agent and the player see the same lab.
- **mcp**: a thin layer that turns tool calls into engine calls.
- **play**: a terminal client, so labs are playable before the real UI exists.

### Desktop shell: Electron, not Tauri

The earlier idea was Tauri. I changed it for these reasons:

- The engine and MCP server are TypeScript and need Node to run. Electron ships with Node.
  Tauri doesn't, so we'd have to compile and bundle a separate helper for each OS.
- Electron uses the same browser engine on all three systems. Tauri uses whatever each OS has,
  and Linux is the shaky one.
- Tauri also needs Rust for every build.

The cost is a much bigger download. Nothing before v0.2 depends on this choice, so it's cheap
to reverse until then.

## Roadmap

### v0.1: engine and first broken lab (done)
- [x] Hosts, switches, routers and cables
- [x] ARP, MAC learning, flooding, VLANs, trunks, static routes, TTL
- [x] `ping` and `traceroute` that follow the real forwarding path, with a hop-by-hop trace
- [x] CLI with modes, abbreviations, `?` help and tab completion
- [x] Five faults: wrong VLAN, bad gateway, wrong mask, shut interface, missing route
- [x] The three-way proof above
- [x] MCP tools: `create_topology`, `inject_fault`, `write_ticket`, `check_solution`, `give_hint`, `list_labs`
- [x] Playable in a terminal
- [x] Automated tests passing on Windows, macOS and Linux

**Done when:** an agent makes a lab over MCP, and you can fix it and get it graded.

### v0.2: the actual app (done)
- [x] Electron window with the topology on a canvas and a console tab per device
- [x] Ticket list, ticket panel, check button, hint button
- [x] Watch a ping move hop by hop, from the engine's own record of every cable crossed
- [x] Consoles that act like a console port: `?` answers at once, Tab, history, Ctrl+Z
- [x] Light and dark, following the system
- [x] Tests that drive the real app, passing on Windows, macOS and Linux
- [x] The map remembers where devices were dragged to, with a button to tidy it up
- [x] An app icon

### v0.3: agent and app live together (done)
- [x] A lab made by the agent shows up in the open app. Over an open ticket it is only announced
- [x] Tickets and hints from the agent appear in the open ticket as they are written
- [x] One-click setup for the Claude app and Claude Code, and settings to paste into any other agent
- [x] The MCP server ships inside the app, so agents don't need Node or this repo
- [x] **The risk:** starting that server from the app on Windows, where desktop apps handle input
  and output differently. The app tests do exactly this, and pass there

### v0.4: installers and updates
- [x] A **Check for updates** button: check, download, then restart to finish. It only looks when pressed
- [ ] Windows `.exe`, macOS `.dmg`, Linux AppImage and `.deb`, built automatically
- [ ] A real update from one installed version to the next, tried on each system. A test installs an old
  version, has it update itself, and checks that tickets and the agent's connection survive
- [ ] The first release. The Release workflow makes a draft, and publishing it is a person's job
- Releases go on this repo, which is public, so installed apps can see them
- Updates on macOS need a signed app. Until then the button opens the download page there. Once we can
  sign, set `manual` to false in `main/index.ts` and build a `.zip` next to the `.dmg`
- One Mac download covers Intel and Apple chips. It's twice the size, but nobody has to know which they have
- Windows and Linux are for Intel and AMD processors only, so far
- Agents start the MCP server with the app's own program, so leave Electron's `runAsNode` fuse on

### v1.0: something you'd hand to a stranger
- Drag-and-drop network builder, save and share labs as files
- More topologies, multi-fault tickets, difficulty that means something

### After v1, roughly in order
- Router-on-a-stick, layer 3 switches
- DHCP and DNS (it's always DNS)
- ACLs and NAT
- Spanning tree, port security, err-disabled ports
- OSPF, last, because it brings timers and neighbor states

### v10: story mode
You're the new hire on a network team. You learn the CLI from the first `enable`, then how to
troubleshoot in layers, then you take tickets that get worse.

It's a long way off, but three choices now keep it possible:
- A lab is plain data (network, goals, ticket, hints), so a chapter can be a list of labs.
- Goals are checked by the engine, so a lesson can check progress the same way a ticket does.
- The CLI is part of the engine, so a tutorial can see which command was typed and react.

## Where it's simpler than real gear, on purpose

- It copies behavior. It doesn't run Cisco IOS, and it only knows the commands we add.
- Time doesn't pass. Tables don't age out and there's no latency.
- No spanning tree yet, so a switching loop is a broadcast storm. The engine detects it and stops.
- A router drops the packet that triggers ARP, like Cisco gear, so the first ping or two can fail
  on a healthy network. Grading allows for this.
- No proxy ARP. Cisco routers have it on by default and it can hide a wrong mask, so the
  wrong-mask fault uses a mask that's too small, which breaks either way.
- Static routes need a next hop on a directly connected network.
- Config saves by itself. `write memory` is accepted but isn't needed.

## Known gaps

- In the terminal client, `?` needs Enter after it, and Ctrl+Z suspends the game on macOS and Linux
  instead of meaning `end`. The app does both properly.
- Playing the same lab in the app and the terminal at once isn't handled. The last change wins.
- An agent has to be connected again if the app is moved to another folder.
- On Windows, an update stops the server a connected agent is using. Restart the agent to get it back.
- Uninstalling leaves Packetfall in the settings of the agents it was connected to.
- There's one built-in network. Agents can design their own.
- Lab files hold the answer in plain text, so don't peek.

## Decisions for you

1. **Name.** Is Packetfall good? If so, I can rename the GitHub repo.
2. **License.** The repo is public but has no license, so people can read the code but not reuse it.
   Pick one if you want them to.
3. **Signing.** Without it, both Windows and macOS warn people on first open, and:
   - On macOS, players download each update by hand. Fixing that takes Apple's developer program, a yearly fee.
   - On Windows 11 PCs with Smart App Control on, Windows can block Packetfall completely. Fixing that takes
     a code signing certificate.
