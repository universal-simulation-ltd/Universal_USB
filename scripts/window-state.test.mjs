// The window reopens where it was, but never off every screen.
//
// Run: node --test scripts/window-state.test.mjs

import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const { usableBounds, readState, writeState } = createRequire(import.meta.url)('../electron/windowState.cjs')
const screens = [{ workArea: { x: 0, y: 25, width: 1440, height: 875 } }]

test('keeps bounds that are on a screen, drops those that are not', () => {
  const here = { x: 100, y: 100, width: 900, height: 700 }
  assert.deepEqual(usableBounds(here, screens), here)
  assert.equal(usableBounds({ ...here, x: 3000 }, screens), null)
  assert.equal(usableBounds({ ...here, y: -600 }, screens), null)
  assert.equal(usableBounds({ ...here, width: 10 }, screens), null)
  assert.equal(usableBounds({ x: 'a' }, screens), null)
  assert.equal(usableBounds(null, screens), null)
})

test('reads back what it wrote, and nothing from a missing file', () => {
  const file = join(tmpdir(), `usb-window-${process.pid}.json`)
  writeState(file, { x: 1, y: 2, width: 700, height: 500, maximized: true })
  assert.equal(readState(file).maximized, true)
  assert.equal(readState(`${file}.none`), null)
})
