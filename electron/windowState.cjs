// The window reopens where it was left: its size and place are kept in the
// app's own data folder, on this computer.
const fs = require('node:fs')

const MIN = { width: 640, height: 480 }

// The saved bounds, if enough of the window (and its title bar) would still be
// on one of today's screens; else null, and the window opens as it first did.
function usableBounds(saved, displays) {
  if (!saved || ![saved.x, saved.y, saved.width, saved.height].every(Number.isFinite)) return null
  if (saved.width < MIN.width || saved.height < MIN.height) return null
  const visible = displays.some(({ workArea: a }) => {
    const across = Math.min(saved.x + saved.width, a.x + a.width) - Math.max(saved.x, a.x)
    return across >= 100 && saved.y >= a.y - 8 && saved.y <= a.y + a.height - 40
  })
  return visible ? { x: saved.x, y: saved.y, width: saved.width, height: saved.height } : null
}

function readState(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function writeState(file, state) {
  try {
    fs.writeFileSync(file, JSON.stringify(state))
  } catch {
    // Not remembering the window is no reason to stop.
  }
}

module.exports = { usableBounds, readState, writeState }
