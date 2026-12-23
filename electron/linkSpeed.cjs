// The speed each USB device is really running at, as the operating system
// negotiated it with the device.
//
// node-usb does not expose it, so it is read from each system's own record:
//
//   macOS    ioreg, the IOKit registry's USB plane
//   Linux    /sys/bus/usb/devices
//   Windows  the hub driver, through the same IOCTLs Microsoft's USBView uses
//
// ⚠️ The rule everything here serves: a reading is only used when it is certain
// to belong to that device. A failed, partial, late or ambiguous reading means
// "no reading", and the caller keeps its estimate, labelled "up to".
//
// No Electron in this file, so scripts/link-speed.test.mjs can run all of it.

const { execFile } = require('node:child_process')
const fs = require('node:fs/promises')
const path = require('node:path')

// The speeds the USB specifications define. Anything else is not a reading we
// understand, and is treated as none.
const SPEED_NAMES = {
  1.5e6: 'Low Speed',
  12e6: 'Full Speed',
  480e6: 'High Speed',
  5e9: 'SuperSpeed',
  10e9: 'SuperSpeed+',
  20e9: 'SuperSpeed+'
}

function knownSpeed(bps) {
  return SPEED_NAMES[bps] ? bps : null
}

// The card's speed fields for a real reading.
function describeLink(link) {
  const rate = link.bps >= 1e9 ? `${link.bps / 1e9} Gbps` : `${link.bps / 1e6} Mbps`
  return {
    speedLabel: SPEED_NAMES[link.bps],
    speedRate: link.orMore ? `${rate} or more` : rate,
    speedEstimated: false
  }
}

// A reading is { links, unread }.
//   links   one per device: { bus?, address, ports?, idVendor, idProduct,
//           bcdUSB?, bps, orMore? }. bps is null when the system lists the
//           device but gives no speed we understand.
//   unread  port paths the system could not be asked about, so a device there
//           (or further down that path) may be missing from links.

// ---------------------------------------------------------------------------
// macOS
// ---------------------------------------------------------------------------

// kUSBDeviceSpeed* in IOKit/usb/USB.h, the "Device Speed" property. ⚠️ The
// registry also has "USBSpeed", which numbers them differently
// (kIOUSBHostConnectionSpeed*: full is 1, low is 2, high is 3): never mix them.
const MAC_DEVICE_SPEED = [1.5e6, 12e6, 480e6, 5e9, 10e9, 20e9]

// ioreg's property list. Only whole numbers matter here, so this reads the
// <dict>, <key> and <integer> tags and skips the rest. A device's own name
// cannot pass for a tag: text in the list is escaped.
function parseIoreg(xml) {
  const links = []
  const open = []
  let key = null
  for (const [, dict, end, name, integer] of xml.matchAll(
    /<(dict)>|<(\/dict)>|<key>([^<]*)<\/key>|<integer[^>]*>([^<]*)<\/integer>/g
  )) {
    if (dict) {
      open.push({})
      key = null
    } else if (end) {
      const link = macLink(open.pop() || {})
      if (link) links.push(link)
      key = null
    } else if (name !== undefined) {
      key = name
    } else if (key !== null && open.length) {
      open[open.length - 1][key] = Number(integer)
      key = null
    }
  }
  return { links, unread: [] }
}

function macLink(props) {
  const { locationID, idVendor, idProduct, bcdUSB } = props
  const address = props['USB Address']
  if ([locationID, idVendor, idProduct, address].some((n) => !Number.isInteger(n))) return null
  const linkSpeed = props.UsbLinkSpeed
  const byNumber = MAC_DEVICE_SPEED[props['Device Speed']]
  // Two records of one fact: the link speed in bits per second, and the older
  // numbered one. If both are there and disagree, neither is trusted.
  const agree = linkSpeed === undefined || byNumber === undefined || linkSpeed === byNumber
  return {
    // libusb takes both numbers from these same properties: the bus is the top
    // byte of locationID (process_new_device in its darwin_usb.c).
    bus: locationID >>> 24,
    address,
    idVendor,
    idProduct,
    bcdUSB,
    bps: agree ? knownSpeed(linkSpeed ?? byNumber) : null
  }
}

async function readMac() {
  // Only the USB devices (-r -c), not the registry's root, which also carries
  // details of who is logged in.
  return parseIoreg(
    await run('/usr/sbin/ioreg', ['-p', 'IOUSB', '-r', '-c', 'IOUSBHostDevice', '-l', '-w0', '-a'], 2000)
  )
}

// ---------------------------------------------------------------------------
// Linux
// ---------------------------------------------------------------------------

// libusb reads busnum and devnum from these same files, so bus and address are
// an exact match. `speed` is in megabits per second ("1.5", "480", "10000").
async function readLinux(root = '/sys/bus/usb/devices') {
  const links = []
  for (const entry of await fs.readdir(root)) {
    if (entry.includes(':')) continue // an interface, not a device
    const attr = async (name) => (await fs.readFile(path.join(root, entry, name), 'utf8')).trim()
    try {
      links.push({
        bus: Number(await attr('busnum')),
        address: Number(await attr('devnum')),
        idVendor: parseInt(await attr('idVendor'), 16),
        idProduct: parseInt(await attr('idProduct'), 16),
        bps: knownSpeed(Number(await attr('speed')) * 1e6)
      })
    } catch {
      // Unplugged while being read.
    }
  }
  return { links, unread: [] }
}

// ---------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------

// Walks every hub from the root hubs down and prints, for each port with a
// device, the two raw answers from the hub driver. They are decoded in
// parseWindowsHubs() below, where they can be tested on any system.
//
// It asks what libusb asks of the same hubs, opened the same way, so it needs
// no more rights than the app already uses. Nothing is written to a device.
//
//   0x220408  IOCTL_USB_GET_NODE_INFORMATION
//   0x220414  IOCTL_USB_GET_NODE_CONNECTION_NAME
//   0x220448  IOCTL_USB_GET_NODE_CONNECTION_INFORMATION_EX
//   0x22045C  IOCTL_USB_GET_NODE_CONNECTION_INFORMATION_EX_V2
// Structures (usbioctl.h, packed to 1 byte):
//   https://learn.microsoft.com/windows-hardware/drivers/ddi/usbioctl/
// The walk follows EnumerateHub in Microsoft's USBView sample:
//   https://github.com/microsoft/Windows-driver-samples/tree/main/usb/usbview
//
// ⚠️ C# 5, all that Windows PowerShell 5.1 compiles. ~ stands for a double
// quote and there are no single quotes, so nothing in it needs escaping on the
// way through Node, the command line and PowerShell.
const WINDOWS_HUB_READER = `
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

public static class UsbLinkReader {
  [DllImport(~cfgmgr32.dll~, CharSet = CharSet.Unicode)]
  static extern uint CM_Get_Device_Interface_List_SizeW(out uint length, ref Guid kind, string device, uint flags);
  [DllImport(~cfgmgr32.dll~, CharSet = CharSet.Unicode)]
  static extern uint CM_Get_Device_Interface_ListW(ref Guid kind, string device, [Out] char[] list, uint length, uint flags);
  [DllImport(~kernel32.dll~, CharSet = CharSet.Unicode, SetLastError = true)]
  static extern SafeFileHandle CreateFileW(string path, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);
  [DllImport(~kernel32.dll~, SetLastError = true)]
  static extern bool DeviceIoControl(SafeFileHandle device, uint code, [In] byte[] input, uint inputSize, [Out] byte[] output, uint outputSize, out uint returned, IntPtr overlapped);

  static readonly List<string> lines = new List<string>();

  static bool Ask(SafeFileHandle hub, uint code, byte[] data, uint atLeast) {
    uint returned;
    return DeviceIoControl(hub, code, data, (uint)data.Length, data, (uint)data.Length, out returned, IntPtr.Zero) && returned >= atLeast;
  }

  static byte[] ForPort(int size, int port) {
    byte[] data = new byte[size];
    BitConverter.GetBytes(port).CopyTo(data, 0);
    return data;
  }

  static string Hex(byte[] data, int size) {
    return BitConverter.ToString(data, 0, size).Replace(~-~, ~~);
  }

  static void Hub(string path, string ports, int depth) {
    using (SafeFileHandle hub = CreateFileW(path, 0x40000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero)) {
      byte[] node = new byte[76];
      if (hub.IsInvalid || !Ask(hub, 0x220408, node, 7)) {
        lines.Add(~unread ~ + (ports.Length == 0 ? ~-~ : ports));
        return;
      }
      for (int port = 1; port <= node[6]; port++) {
        string here = ports.Length == 0 ? port.ToString() : ports + ~.~ + port;
        byte[] info = ForPort(35 + 30 * 11, port);
        if (!Ask(hub, 0x220448, info, 35)) {
          lines.Add(~unread ~ + here);
          continue;
        }
        if (BitConverter.ToInt32(info, 31) == 0) continue;
        byte[] speed = ForPort(16, port);
        speed[4] = 16;
        speed[8] = 7;
        if (!Ask(hub, 0x22045C, speed, 16)) {
          lines.Add(~unread ~ + here);
          continue;
        }
        lines.Add(~port ~ + here + ~ ~ + Hex(info, 35) + ~ ~ + Hex(speed, 16));
        if (info[24] == 0) continue;
        byte[] name = ForPort(2048, port);
        string child = ~~;
        if (Ask(hub, 0x220414, name, 10)) {
          child = System.Text.Encoding.Unicode.GetString(name, 8, name.Length - 8);
          child = child.Substring(0, child.IndexOf((char)0));
        }
        if (child.Length == 0 || depth >= 7) lines.Add(~unread ~ + here);
        else Hub(~\\\\\\\\.\\\\~ + child, here, depth + 1);
      }
    }
  }

  public static string[] Read() {
    Guid hubs = new Guid(~f18a0e88-c30c-11d0-8815-00a0c906bed8~);
    uint length;
    if (CM_Get_Device_Interface_List_SizeW(out length, ref hubs, null, 0) != 0) throw new Exception(~hub list size~);
    char[] list = new char[length];
    if (CM_Get_Device_Interface_ListW(ref hubs, null, list, length, 0) != 0) throw new Exception(~hub list~);
    foreach (string path in new string(list).Split((char)0)) {
      if (path.ToUpperInvariant().Contains(~#ROOT_HUB~)) Hub(path, ~~, 1);
    }
    lines.Add(~end~);
    return lines.ToArray();
  }
}`

const WINDOWS_SCRIPT = [
  "$ErrorActionPreference='Stop'",
  `$source = '${WINDOWS_HUB_READER}'.Replace('~', [string][char]34)`,
  'Add-Type -TypeDefinition $source',
  // Straight to stdout: PowerShell's own output may wrap a long line.
  '[Console]::Out.Write([string]::Join([string][char]10, [UsbLinkReader]::Read()))'
].join('\n')

// USB_DEVICE_SPEED (usbspec.h): UsbLowSpeed, UsbFullSpeed, UsbHighSpeed.
const WINDOWS_SPEED = [1.5e6, 12e6, 480e6]

function parseWindowsHubs(text) {
  const lines = text.split(/\r?\n/).filter(Boolean)
  // Cut short: a device could be missing without anything saying so.
  if (lines[lines.length - 1] !== 'end') return null
  const links = []
  const unread = []
  for (const line of lines.slice(0, -1)) {
    const [kind, portText, infoHex, speedHex] = line.split(' ')
    const ports = portText === '-' ? [] : portText.split('.').map(Number)
    const link = kind === 'port' ? windowsLink(ports, infoHex, speedHex) : null
    if (link) links.push(link)
    else unread.push(ports)
  }
  return { links, unread }
}

function windowsLink(ports, infoHex = '', speedHex = '') {
  // USB_NODE_CONNECTION_INFORMATION_EX: ConnectionIndex at 0, the 18-byte
  // device descriptor at 4, Speed at 23, DeviceAddress at 25,
  // ConnectionStatus at 31 (1 = DeviceConnected).
  const info = Buffer.from(infoHex, 'hex')
  // USB_NODE_CONNECTION_INFORMATION_EX_V2: ConnectionIndex at 0, Flags at 12.
  const speed = Buffer.from(speedHex, 'hex')
  const port = ports[ports.length - 1]
  if (info.length !== 35 || speed.length !== 16) return null
  if (info.readUInt32LE(0) !== port || speed.readUInt32LE(0) !== port) return null
  if (info[4] !== 18 || info[5] !== 1 || info.readUInt32LE(31) !== 1) return null

  // Speed stops at High Speed; the V2 flags say whether the link is faster.
  // Bits 0 and 2 are what it is OPERATING at. Bits 1 and 3 are only what the
  // device is capable of, which is not what this is for.
  const flags = speed.readUInt32LE(12)
  let bps = knownSpeed(WINDOWS_SPEED[info[23]])
  let orMore = false
  if (flags & 4) {
    bps = 10e9
    orMore = true // "SuperSpeedPlus or higher": these flags do not tell 10 from 20 Gbps
  } else if (flags & 1) {
    bps = 5e9
  }
  return {
    // No bus: libusb numbers Windows buses itself, in the order it finds them.
    ports,
    address: info.readUInt16LE(25),
    bcdUSB: info.readUInt16LE(6),
    idVendor: info.readUInt16LE(12),
    idProduct: info.readUInt16LE(14),
    bps,
    orMore
  }
}

async function readWindows() {
  return parseWindowsHubs(
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_SCRIPT], 15000)
  )
}

// ---------------------------------------------------------------------------

function run(command, args, timeout) {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { timeout, windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
      (err, stdout) => (err ? reject(err) : resolve(stdout))
    )
  })
}

// What the system says right now, or null. Never rejects.
async function readLinkSpeeds(platform = process.platform) {
  try {
    if (platform === 'darwin') return await readMac()
    if (platform === 'linux') return await readLinux()
    if (platform === 'win32') return await readWindows()
  } catch (err) {
    console.error('Could not read link speeds:', err && err.code ? err.code : 'failed')
  }
  return null
}

function fits(device, link) {
  const d = device.deviceDescriptor
  return (
    device.deviceAddress === link.address &&
    d.idVendor === link.idVendor &&
    d.idProduct === link.idProduct &&
    (link.bus === undefined || device.busNumber === link.bus) &&
    (link.ports === undefined || (device.portNumbers || []).join('.') === link.ports.join('.')) &&
    (link.bcdUSB === undefined || d.bcdUSB === link.bcdUSB)
  )
}

// Windows only: the one link of a model this computer has one of.
//
// ⚠️ libusb keeps a device's first address, port and descriptor for as long as
// anything still holds that device, so one that dropped off and came back (put
// back in the same port, or through another cable) can be listed as it was
// before, and fits() finds nothing. With one of that model in each list, and
// every port read, there is nothing else the link could belong to.
function onlyOne(device, devices, reading) {
  const same = (a, b) => a.idVendor === b.idVendor && a.idProduct === b.idProduct
  const links = reading.links.filter((link) => same(link, device.deviceDescriptor))
  if (links.length !== 1 || links[0].ports === undefined || reading.unread.length) return null
  return devices.filter((other) => same(other.deviceDescriptor, links[0])).length === 1 ? links[0] : null
}

// node-usb devices -> their links, for the devices that are certain.
//
// macOS and Linux give the bus, so at most one link fits. Windows does not: the
// same model on the same port number of two controllers fits both links. Then a
// speed is only given if it is true whichever is which, and only if there is a
// link for each such device and no unreadable port where another could be.
function matchLinks(devices, reading) {
  const matched = new Map()
  if (!reading) return matched
  for (const device of devices) {
    const only = onlyOne(device, devices, reading)
    if (only) {
      if (only.bps) matched.set(device, only)
      continue
    }
    const links = reading.links.filter((link) => fits(device, link))
    if (!links.length || !links[0].bps) continue
    if (links.some((l) => l.bps !== links[0].bps || l.orMore !== links[0].orMore)) continue
    if (devices.filter((other) => fits(other, links[0])).length > links.length) continue
    const ports = device.portNumbers || []
    if (reading.unread.some((path) => path.every((port, i) => port === ports[i]))) continue
    matched.set(device, links[0])
  }
  return matched
}

module.exports = {
  describeLink,
  matchLinks,
  parseIoreg,
  parseWindowsHubs,
  readLinkSpeeds,
  readLinux,
  WINDOWS_SCRIPT
}
