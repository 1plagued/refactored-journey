import type { NetworkSpec } from './model.ts'

const M24 = '255.255.255.0'
const M30 = '255.255.255.252'

const pc = (id: string, label: string, ip: string, gateway: string) => ({
  id,
  kind: 'host' as const,
  label,
  gateway,
  interfaces: [{ name: 'FastEthernet0', ip, mask: M24 }],
})

const OFFICE_VLANS = [
  { id: 10, name: 'ACCOUNTING' },
  { id: 20, name: 'SALES' },
]

const cable = (a: string, aIface: string, b: string, bIface: string) => ({
  a: { device: a, iface: aIface },
  b: { device: b, iface: bIface },
})

/** Two departments across two switches, and a server room behind a second router. */
const branchOffice: NetworkSpec = {
  devices: [
    pc('ACCT-PC1', 'Accounting PC', '192.168.10.11', '192.168.10.1'),
    pc('ACCT-PC2', 'Accounting PC', '192.168.10.12', '192.168.10.1'),
    pc('SALES-PC1', 'Sales PC', '192.168.20.11', '192.168.20.1'),
    pc('SALES-PC2', 'Sales PC', '192.168.20.12', '192.168.20.1'),
    pc('PRINT-SRV', 'Print server', '192.168.50.10', '192.168.50.1'),
    pc('FILE-SRV', 'File server', '192.168.50.20', '192.168.50.1'),
    {
      id: 'SW1',
      kind: 'switch',
      label: 'Office switch, first floor',
      vlans: OFFICE_VLANS,
      interfaces: [
        { name: 'Fa0/1', accessVlan: 10, description: 'ACCT-PC1' },
        { name: 'Fa0/2', accessVlan: 20, description: 'SALES-PC1' },
        { name: 'Gi0/1', accessVlan: 10, description: 'R1 accounting' },
        { name: 'Gi0/2', accessVlan: 20, description: 'R1 sales' },
        { name: 'Gi0/3', mode: 'trunk', allowedVlans: [10, 20], description: 'Trunk to SW2' },
      ],
    },
    {
      id: 'SW2',
      kind: 'switch',
      label: 'Office switch, second floor',
      vlans: OFFICE_VLANS,
      interfaces: [
        { name: 'Fa0/1', accessVlan: 10, description: 'ACCT-PC2' },
        { name: 'Fa0/2', accessVlan: 20, description: 'SALES-PC2' },
        { name: 'Gi0/3', mode: 'trunk', allowedVlans: [10, 20], description: 'Trunk to SW1' },
      ],
    },
    {
      id: 'SW3',
      kind: 'switch',
      label: 'Server room switch',
      interfaces: [
        { name: 'Fa0/1', description: 'PRINT-SRV' },
        { name: 'Fa0/2', description: 'FILE-SRV' },
        { name: 'Gi0/1', description: 'R2' },
      ],
    },
    {
      id: 'R1',
      kind: 'router',
      label: 'Office router',
      interfaces: [
        { name: 'Gi0/0', ip: '192.168.10.1', mask: M24, description: 'Accounting' },
        { name: 'Gi0/1', ip: '192.168.20.1', mask: M24, description: 'Sales' },
        { name: 'Gi0/2', ip: '10.0.0.1', mask: M30, description: 'Link to R2' },
      ],
      routes: [{ network: '192.168.50.0', mask: M24, nextHop: '10.0.0.2' }],
    },
    {
      id: 'R2',
      kind: 'router',
      label: 'Server room router',
      interfaces: [
        { name: 'Gi0/0', ip: '10.0.0.2', mask: M30, description: 'Link to R1' },
        { name: 'Gi0/1', ip: '192.168.50.1', mask: M24, description: 'Servers' },
      ],
      routes: [
        { network: '192.168.10.0', mask: M24, nextHop: '10.0.0.1' },
        { network: '192.168.20.0', mask: M24, nextHop: '10.0.0.1' },
      ],
    },
  ],
  links: [
    cable('ACCT-PC1', 'Fa0', 'SW1', 'Fa0/1'),
    cable('SALES-PC1', 'Fa0', 'SW1', 'Fa0/2'),
    cable('ACCT-PC2', 'Fa0', 'SW2', 'Fa0/1'),
    cable('SALES-PC2', 'Fa0', 'SW2', 'Fa0/2'),
    cable('SW1', 'Gi0/3', 'SW2', 'Gi0/3'),
    cable('SW1', 'Gi0/1', 'R1', 'Gi0/0'),
    cable('SW1', 'Gi0/2', 'R1', 'Gi0/1'),
    cable('R1', 'Gi0/2', 'R2', 'Gi0/0'),
    cable('R2', 'Gi0/1', 'SW3', 'Gi0/1'),
    cable('PRINT-SRV', 'Fa0', 'SW3', 'Fa0/1'),
    cable('FILE-SRV', 'Fa0', 'SW3', 'Fa0/2'),
  ],
}

export const TEMPLATES: Record<string, { summary: string; spec: NetworkSpec }> = {
  'branch-office': {
    summary: 'Accounting and Sales VLANs across two switches, with a server room behind a second router.',
    spec: branchOffice,
  },
}
