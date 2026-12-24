import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { LabStore } from '@packetfall/store'
import { createServer } from './server.ts'

// Stdout carries MCP messages, so anything for people goes to stderr.
await createServer(new LabStore()).connect(new StdioServerTransport())
console.error('Packetfall MCP server is running.')
