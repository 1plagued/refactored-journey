/** IPv4 helpers. Addresses are dotted strings in config and unsigned 32-bit numbers in math. */

export function parseIp(text: string): number | undefined {
  const parts = text.split('.')
  if (parts.length !== 4) return undefined
  let value = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return undefined
    const octet = Number(part)
    if (octet > 255) return undefined
    value = value * 256 + octet
  }
  return value
}

export function formatIp(value: number): string {
  return [24, 16, 8, 0].map((shift) => (value >>> shift) & 255).join('.')
}

/** Prefix length of a mask, or undefined if the ones are not contiguous. */
export function prefixLength(mask: string): number | undefined {
  const value = parseIp(mask)
  if (value === undefined) return undefined
  const inverted = ~value >>> 0
  // A valid mask inverted is 2^n - 1, so adding one leaves a single bit.
  if ((inverted & (inverted + 1)) >>> 0 !== 0) return undefined
  return 32 - Math.log2(inverted + 1)
}

export function maskFromPrefix(length: number): string {
  return formatIp(length === 0 ? 0 : (0xffffffff << (32 - length)) >>> 0)
}

const must = (text: string): number => {
  const value = parseIp(text)
  if (value === undefined) throw new Error(`Not an IPv4 address: ${text}`)
  return value
}

export function networkOf(ip: string, mask: string): string {
  return formatIp((must(ip) & must(mask)) >>> 0)
}

export function broadcastOf(ip: string, mask: string): string {
  return formatIp((must(ip) | ~must(mask)) >>> 0)
}

export function inSubnet(ip: string, network: string, mask: string): boolean {
  return networkOf(ip, mask) === networkOf(network, mask)
}

/** True for an address a host can use: not the network or broadcast address, not multicast. */
export function isHostAddress(ip: string, mask: string): boolean {
  const value = parseIp(ip)
  const length = prefixLength(mask)
  if (value === undefined || length === undefined || length === 0) return false
  const first = value >>> 24
  if (first === 0 || first === 127 || first >= 224) return false
  if (length >= 31) return true
  return ip !== networkOf(ip, mask) && ip !== broadcastOf(ip, mask)
}
