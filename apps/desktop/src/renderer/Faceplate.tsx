import type { DeviceConfig } from '@packetfall/engine'

const WIDTH = 112
const HEIGHT = 44
const JACK = 7

/** The front of a device, with one jack for each port it really has. */
export function Faceplate({ device, cabled }: { device: DeviceConfig; cabled: string[] }) {
  return (
    <svg className="faceplate" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} width={WIDTH} height={HEIGHT} aria-hidden="true">
      {device.kind === 'host' ? <Machine server={/server|srv/i.test(`${device.label} ${device.id}`)} /> : <Rack device={device} cabled={cabled} />}
    </svg>
  )
}

function Rack({ device, cabled }: { device: DeviceConfig; cabled: string[] }) {
  const router = device.kind === 'router'
  const [top, height] = router ? [4, 36] : [11, 24]
  const shown = device.interfaces.slice(0, 20)
  const perRow = shown.length > 10 ? Math.ceil(shown.length / 2) : shown.length
  const rows = Math.ceil(shown.length / perRow)
  const step = JACK + 2.5
  const left = WIDTH - 10 - perRow * step
  const first = top + height - 5 - rows * step + 2.5
  return (
    <>
      <rect className="chassis" x={2} y={top} width={WIDTH - 4} height={height} rx={2.5} />
      {/* Rack screws, then air vents: a router gets a taller box and more of them. */}
      {[6, WIDTH - 6].map((x) => (
        <circle key={x} className="screw" cx={x} cy={top + 4.5} r={1.3} />
      ))}
      {Array.from({ length: router ? 5 : 3 }, (_, i) => (
        <line key={i} className="vent" x1={12} x2={router ? 40 : 30} y1={top + 9 + i * 4.6} y2={top + 9 + i * 4.6} />
      ))}
      {shown.map((iface, i) => (
        <rect
          key={iface.name}
          className={cabled.includes(iface.name) ? 'jack used' : 'jack'}
          x={left + (i % perRow) * step}
          y={first + Math.floor(i / perRow) * step}
          width={JACK}
          height={JACK}
          rx={1}
        />
      ))}
    </>
  )
}

function Machine({ server }: { server: boolean }) {
  if (!server) {
    return (
      <>
        <rect className="chassis" x={32} y={3} width={48} height={31} rx={2.5} />
        <rect className="glass" x={35.5} y={6.5} width={41} height={24} rx={1} />
        <path className="stand" d="M56 34v5M46 41h20" />
      </>
    )
  }
  return (
    <>
      <rect className="chassis" x={42} y={2} width={28} height={40} rx={2.5} />
      {[8, 14, 20].map((y) => (
        <rect key={y} className="glass" x={46} y={y - 1.5} width={20} height={3.5} rx={0.8} />
      ))}
      <circle className="jack used" cx={56} cy={34} r={2.4} />
    </>
  )
}
