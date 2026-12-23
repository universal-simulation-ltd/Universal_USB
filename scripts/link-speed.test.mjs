// The real speed of each USB device: read from what each operating system
// answers, and matched to the right device (electron/linkSpeed.cjs).
//
// What must hold: a real speed is never shown for the wrong device, and
// anything doubtful gives no speed at all, so the card keeps its "up to".
//
// Run: npm run test:link-speed  (plain node:test, no dependencies). The
// Windows answers are bytes laid out as in Microsoft's usbioctl.h.
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const {
  describeLink,
  matchLinks,
  parseIoreg,
  parseWindowsHubs,
  readLinkSpeeds,
  readLinux,
  WINDOWS_SCRIPT,
} = require('../electron/linkSpeed.cjs')

const STICK = { idVendor: 0x0781, idProduct: 0x5581 }

/** A device as node-usb describes it. */
const device = (busNumber, deviceAddress, portNumbers, ids = STICK, bcdUSB = 0x0320) => ({
  busNumber,
  deviceAddress,
  portNumbers,
  deviceDescriptor: { ...ids, bcdUSB },
})

/** What each device's card would say, or null where it keeps its estimate. */
const rates = (devices, reading) => {
  const matched = matchLinks(devices, reading)
  return devices.map((d) => (matched.has(d) ? describeLink(matched.get(d)).speedRate : null))
}

// ── macOS ───────────────────────────────────────────────────────────────────

const macDevice = (props, { name = 'Stick', children = '' } = {}) => `<dict>
  <key>USB Product Name</key><string>${name}</string>
  <key>UsbDeviceSignature</key><data>gQeBVQ==</data>
  ${Object.entries({ idVendor: 0x0781, idProduct: 0x5581, bcdUSB: 0x0320, ...props })
    .map(([key, n]) => `<key>${key}</key>\n<integer>${n}</integer>`)
    .join('\n')}
  <key>kUSBWaking</key><false/>
  ${children && `<key>IORegistryEntryChildren</key><array>${children}</array>`}
</dict>`
const ioreg = (...devices) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<array>${devices.join('')}</array></plist>`

test('macOS: every speed, from the link speed in bits per second', () => {
  const speeds = [1.5e6, 12e6, 480e6, 5e9, 10e9, 20e9]
  const { links } = parseIoreg(
    ioreg(
      ...speeds.map((bps, i) =>
        macDevice({ locationID: 0x01100000, 'USB Address': i + 1, UsbLinkSpeed: bps, 'Device Speed': i })
      )
    )
  )
  assert.deepEqual(
    links.map((l) => describeLink(l)).map((s) => `${s.speedLabel} ${s.speedRate} ${s.speedEstimated}`),
    [
      'Low Speed 1.5 Mbps false',
      'Full Speed 12 Mbps false',
      'High Speed 480 Mbps false',
      'SuperSpeed 5 Gbps false',
      'SuperSpeed+ 10 Gbps false',
      'SuperSpeed+ 20 Gbps false',
    ]
  )
})

test('macOS: two identical devices are told apart by bus and address, also behind a hub', () => {
  const hub = macDevice(
    { idVendor: 0x05e3, idProduct: 0x0610, locationID: 0x01200000, 'USB Address': 1, UsbLinkSpeed: 480e6 },
    { children: macDevice({ locationID: 0x01230000, 'USB Address': 2, UsbLinkSpeed: 480e6 }) }
  )
  const reading = parseIoreg(ioreg(hub, macDevice({ locationID: 0x02100000, 'USB Address': 2, UsbLinkSpeed: 5e9 })))
  assert.deepEqual(rates([device(2, 2, [1]), device(1, 2, [2, 3])], reading), ['5 Gbps', '480 Mbps'])
  assert.deepEqual(rates([device(3, 2, [1])], reading), [null], 'a bus nobody reported')
})

test('macOS: a bus above 127 is not read as a negative number', () => {
  const reading = parseIoreg(ioreg(macDevice({ locationID: 0x80100000 | 0, 'USB Address': 1, UsbLinkSpeed: 5e9 })))
  assert.deepEqual(rates([device(0x80, 1, [1])], reading), ['5 Gbps'])
})

test('macOS: an older system with only the numbered speed still gives a reading', () => {
  const reading = parseIoreg(ioreg(macDevice({ locationID: 0x01100000, 'USB Address': 1, 'Device Speed': 0 })))
  assert.deepEqual(rates([device(1, 1, [1])], reading), ['1.5 Mbps'])
})

test('macOS: no speed, an unknown one, or two that disagree give no reading', () => {
  for (const props of [{}, { UsbLinkSpeed: 7e9 }, { UsbLinkSpeed: 0 }, { UsbLinkSpeed: 5e9, 'Device Speed': 2 }]) {
    const reading = parseIoreg(ioreg(macDevice({ locationID: 0x01100000, 'USB Address': 1, ...props })))
    assert.deepEqual(rates([device(1, 1, [1])], reading), [null], JSON.stringify(props))
  }
})

test('macOS: a device cannot name itself into another speed', () => {
  const name = '&lt;/string&gt;&lt;key&gt;UsbLinkSpeed&lt;/key&gt;&lt;integer&gt;20000000000&lt;/integer&gt;'
  const reading = parseIoreg(ioreg(macDevice({ locationID: 0x01100000, 'USB Address': 1, UsbLinkSpeed: 12e6 }, { name })))
  assert.deepEqual(rates([device(1, 1, [1])], reading), ['12 Mbps'])
})

// ── Linux ───────────────────────────────────────────────────────────────────

test('Linux: sysfs, with interfaces skipped and a vanished device left out', async () => {
  const root = await mkdtemp(join(tmpdir(), 'usb-sysfs-'))
  try {
    const add = async (name, files) => {
      await mkdir(join(root, name))
      for (const [file, text] of Object.entries(files)) await writeFile(join(root, name, file), `${text}\n`)
    }
    const stick = { idVendor: '0781', idProduct: '5581' }
    await add('usb2', { busnum: 2, devnum: 1, idVendor: '1d6b', idProduct: '0003', speed: 10000 })
    await add('2-1', { busnum: 2, devnum: 5, ...stick, speed: 5000 })
    await add('1-3.2', { busnum: 1, devnum: 5, ...stick, speed: 480 })
    await add('1-4', { busnum: 1, devnum: 6, ...stick, speed: 1.5 })
    await add('1-5', { busnum: 1, devnum: 7, ...stick, speed: 'unknown' })
    await add('1-6', { busnum: 1 })
    // Windows allows no colon in a file name, so there the interface is left out.
    if (process.platform !== 'win32') await add('1-3.2:1.0', { bInterfaceClass: '08' })
    const reading = await readLinux(root)
    assert.equal(reading.links.length, 5)
    assert.deepEqual(
      rates([device(1, 5, [3, 2]), device(2, 5, [1]), device(1, 6, [4]), device(1, 7, [5]), device(1, 8, [6])], reading),
      ['480 Mbps', '5 Gbps', '1.5 Mbps', null, null]
    )
  } finally {
    await rm(root, { recursive: true })
  }
})

// ── Windows ─────────────────────────────────────────────────────────────────

// Flags of USB_NODE_CONNECTION_INFORMATION_EX_V2.
const AT_SUPER = 1
const CAN_SUPER = 2
const AT_SUPER_PLUS = 4
const CAN_SUPER_PLUS = 8

/** One line of the hub reader, for a device on `ports`. */
function port(ports, address, { speed = 2, flags = 0, ids = STICK, bcdUSB = 0x0320, status = 1 } = {}) {
  const index = Number(ports.split('.').pop())
  const info = Buffer.alloc(35)
  info.writeUInt32LE(index, 0)
  info.set([18, 1], 4)
  info.writeUInt16LE(bcdUSB, 6)
  info.writeUInt16LE(ids.idVendor, 12)
  info.writeUInt16LE(ids.idProduct, 14)
  info[22] = 1
  info[23] = speed
  info.writeUInt16LE(address, 25)
  info.writeUInt32LE(status, 31)
  const v2 = Buffer.alloc(16)
  v2.writeUInt32LE(index, 0)
  v2.writeUInt32LE(16, 4)
  v2.writeUInt32LE(3, 8)
  v2.writeUInt32LE(flags, 12)
  return `port ${ports} ${info.toString('hex').toUpperCase()} ${v2.toString('hex').toUpperCase()}`
}
const hubs = (...lines) => parseWindowsHubs([...lines, 'end', ''].join('\r\n'))

test('Windows: the raw bytes of one port, decoded', () => {
  // Port 14: a USB 3.2 stick (0781:5581), address 5, High Speed in the old
  // field, and "operating at SuperSpeed" in the V2 flags.
  const reading = hubs(
    'port 14 ' +
      '0E000000120120030000000981078155000101020301' +
      '01020005000100000001000000 ' +
      '0E000000100000000300000003000000'
  )
  assert.deepEqual(reading, {
    links: [
      { ports: [14], address: 5, bcdUSB: 0x0320, idVendor: 0x0781, idProduct: 0x5581, bps: 5e9, orMore: false },
    ],
    unread: [],
  })
})

test('Windows: what the link runs at, not what the device could do', () => {
  const cases = [
    [{ speed: 0 }, '1.5 Mbps'],
    [{ speed: 1 }, '12 Mbps'],
    [{ speed: 2 }, '480 Mbps'],
    [{ flags: CAN_SUPER }, '480 Mbps'],
    [{ flags: CAN_SUPER | CAN_SUPER_PLUS }, '480 Mbps'],
    [{ flags: AT_SUPER | CAN_SUPER }, '5 Gbps'],
    [{ flags: AT_SUPER | CAN_SUPER | CAN_SUPER_PLUS }, '5 Gbps'],
    [{ flags: AT_SUPER | CAN_SUPER | AT_SUPER_PLUS | CAN_SUPER_PLUS }, '10 Gbps or more'],
    [{ speed: 9 }, null],
    [{ status: 2 }, null],
  ]
  for (const [answer, expected] of cases) {
    assert.deepEqual(rates([device(1, 5, [14])], hubs(port('14', 5, answer))), [expected], JSON.stringify(answer))
  }
})

test('Windows: identical devices are told apart by port path and address', () => {
  const reading = hubs(port('3', 2, { ids: { idVendor: 0x05e3, idProduct: 0x0610 } }), port('3.1', 7), port('3.2', 8, { flags: AT_SUPER }))
  assert.deepEqual(rates([device(1, 8, [3, 2]), device(1, 7, [3, 1])], reading), ['5 Gbps', '480 Mbps'])
  assert.deepEqual(rates([device(1, 7, [3, 2])], reading), [null], 'that port, but not that connection')
})

// libusb goes on listing a device as it was before it dropped off.
test('Windows: a device that came back is still known, when it is the only one of its model', () => {
  const listed = device(1, 26, [2])
  assert.deepEqual(rates([listed], hubs(port('2', 27, { flags: AT_SUPER }))), ['5 Gbps'], 'a new address')
  assert.deepEqual(rates([listed], hubs(port('14', 27, { bcdUSB: 0x0210 }))), ['480 Mbps'], 'through a USB 2 cable')
  assert.deepEqual(rates([listed], hubs(port('2', 27, { speed: 9 }))), [null], 'no speed we understand')
  assert.deepEqual(rates([listed], hubs()), [null], 'gone')
  assert.deepEqual(rates([listed], hubs(port('2', 27), 'unread 5')), [null], 'another could be on the unread port')
  assert.deepEqual(rates([listed], hubs(port('2', 27), port('4', 9))), [null], 'two connected, one listed')
  assert.deepEqual(rates([listed, device(1, 9, [4])], hubs(port('2', 27))), [null, null], 'two listed, one connected')
})

test('Windows: the same device on the same port of two controllers', () => {
  const twins = [device(1, 1, [1]), device(2, 1, [1])]
  const fast = port('1', 1, { flags: AT_SUPER })
  assert.deepEqual(rates(twins, hubs(fast, fast)), ['5 Gbps', '5 Gbps'], 'true whichever is which')
  assert.deepEqual(rates(twins, hubs(fast, port('1', 1))), [null, null], 'one of each, no telling which')
  assert.deepEqual(rates(twins, hubs(fast, port('1', 1, { speed: 9 }))), [null, null])
  assert.deepEqual(rates(twins, hubs(fast)), [null, null], 'one speed cannot be both')
})

test('Windows: a hub that would not answer leaves what could be behind it in doubt', () => {
  assert.deepEqual(rates([device(1, 1, [1])], hubs(port('1', 1), 'unread -')), [null], 'a root hub')
  assert.deepEqual(rates([device(1, 7, [3, 1])], hubs(port('3.1', 7), 'unread 3')), [null])
  assert.deepEqual(rates([device(1, 7, [3, 1])], hubs(port('3.1', 7), 'unread 3.2')), ['480 Mbps'], 'another port')
})

test('Windows: output cut short is no reading', () => {
  assert.equal(parseWindowsHubs(''), null)
  assert.equal(parseWindowsHubs(port('1', 1)), null)
})

// A double quote would have to survive Node, the Windows command line and
// PowerShell; the source marks them with ~ so that none has to.
test('Windows: the script needs no escaping and fits on a command line', () => {
  assert.ok(!WINDOWS_SCRIPT.includes('"'))
  assert.equal(WINDOWS_SCRIPT.split("'").length % 2, 1)
  assert.ok(WINDOWS_SCRIPT.length < 30000)
})

// ── Any system ──────────────────────────────────────────────────────────────

test('no reading leaves every card its estimate', async () => {
  assert.equal(await readLinkSpeeds('plan9'), null)
  assert.deepEqual(rates([device(1, 1, [1])], null), [null])
})
