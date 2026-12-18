import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzeScreenshot, assignCollectedSouvenirs, gridCellCenters } from '../src/screenshotGrid.ts'

const CELL_COUNT = 184
const ICON_SIZE = 128
const CELL_RADIUS = 22

function random(seed) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

// Random blocky icon with strongly saturated colours, so collected cells pass the colour test.
function syntheticIcon(seed) {
  const next = random(seed * 7919 + 1)
  const colors = Array.from({ length: 64 }, () => [next() * 255, next() * 255, next() * 255])
  const data = new Uint8ClampedArray(ICON_SIZE * ICON_SIZE * 4)
  for (let y = 0; y < ICON_SIZE; y++) {
    for (let x = 0; x < ICON_SIZE; x++) {
      const [r, g, b] = colors[(y >> 4) * 8 + (x >> 4)]
      const offset = (y * ICON_SIZE + x) * 4
      data.set([r, g, b, 255], offset)
    }
  }
  return { width: ICON_SIZE, height: ICON_SIZE, data }
}

// Draws a 916x1230 grid screenshot: icons in colour for the collected cells, grey for the rest.
function drawGrid(icons, order, collectedCount) {
  const width = 916
  const height = 1230
  const data = new Uint8ClampedArray(width * height * 4).fill(30)
  for (let i = 0; i < data.length; i += 4) data[i + 3] = 255
  gridCellCenters(width, height, CELL_COUNT).forEach((center, cell) => {
    const icon = icons[order[cell]]
    const colored = cell < collectedCount
    for (let py = Math.floor(center.y - CELL_RADIUS); py <= Math.ceil(center.y + CELL_RADIUS); py++) {
      for (let px = Math.floor(center.x - CELL_RADIUS); px <= Math.ceil(center.x + CELL_RADIUS); px++) {
        const rx = px + 0.5 - center.x
        const ry = py + 0.5 - center.y
        if (rx * rx + ry * ry > CELL_RADIUS * CELL_RADIUS) continue
        const ix = Math.min(ICON_SIZE - 1, Math.max(0, Math.floor(ICON_SIZE / 2 + (rx / CELL_RADIUS) * (ICON_SIZE / 2))))
        const iy = Math.min(ICON_SIZE - 1, Math.max(0, Math.floor(ICON_SIZE / 2 + (ry / CELL_RADIUS) * (ICON_SIZE / 2))))
        const source = (iy * ICON_SIZE + ix) * 4
        const target = (py * width + px) * 4
        if (colored) {
          data.set(icon.data.subarray(source, source + 3), target)
        } else {
          const gray = Math.round(0.299 * icon.data[source] + 0.587 * icon.data[source + 1] + 0.114 * icon.data[source + 2])
          data.set([gray, gray, gray], target)
        }
      }
    }
  })
  return { width, height, data }
}

test('assignCollectedSouvenirs recovers grouped order from exact scores', () => {
  const collectedIcons = [1, 4]
  const count = 6
  const order = [...collectedIcons, 0, 2, 3, 5]
  // scores[cell][icon]: one for the icon the cell shows in the grouped order, zero otherwise.
  const scores = Array.from({ length: count }, (_, cell) => (
    Array.from({ length: count }, (_, icon) => (order[cell] === icon ? 1 : 0))
  ))
  const flags = assignCollectedSouvenirs(scores, collectedIcons.length)
  assert.deepEqual(flags, [false, true, false, false, true, false])
})

test('assignCollectedSouvenirs rejects a collected count outside the grid', () => {
  assert.throws(() => assignCollectedSouvenirs([[0]], 2), /outside the grid/)
})

test('gridCellCenters lays out 12 columns on the reference pitch', () => {
  const centers = gridCellCenters(916, 1230, CELL_COUNT)
  assert.equal(centers.length, CELL_COUNT)
  assert.deepEqual(centers[0], { x: 50.5, y: 138.5 })
  assert.deepEqual(centers[12], { x: 50.5, y: 208.5 })
  assert.deepEqual(centers[CELL_COUNT - 1], { x: 50.5 + 3 * 70, y: 138.5 + 15 * 70 })
})

test('analyzeScreenshot finds the collected icons on a synthetic grid', () => {
  const icons = Array.from({ length: CELL_COUNT }, (_, id) => syntheticIcon(id))
  const next = random(12345)
  const collectedFlags = icons.map(() => next() < 0.5)
  // The screenshot shows collected icons first, each group in id order.
  const collectedIds = icons.map((_, id) => id).filter((id) => collectedFlags[id])
  const uncollectedIds = icons.map((_, id) => id).filter((id) => !collectedFlags[id])
  const order = [...collectedIds, ...uncollectedIds]
  const screenshot = drawGrid(icons, order, collectedIds.length)

  const result = analyzeScreenshot(screenshot, icons)

  assert.equal(result.collectedCount, collectedIds.length)
  assert.deepEqual(result.collected, collectedFlags)
})
