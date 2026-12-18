// Reads the in-game souvenir grid from a screenshot. The game shows collected souvenirs in full colour
// first (in id order), followed by uncollected ones in grey (also in id order). Each cell's icon is matched
// against the catalog icons; a monotone assignment keeps the collected and uncollected groups in id order.

export type RgbaPixels = {
  width: number
  height: number
  data: Uint8ClampedArray
}

// Reference layout measured on a 916x1230 screenshot of the souvenir grid.
const REFERENCE_WIDTH = 916
const REFERENCE_HEIGHT = 1230
const GRID_COLUMNS = 12
const GRID_FIRST_CENTER = { x: 50.5, y: 138.5 }
const GRID_PITCH = 70
const CELL_RADIUS = 22
const COLLECTED_SATURATION = 10
const SIGNATURE_SIZE = 32
// Icon disc radius as a fraction of the icon width; the game draws icons slightly smaller than their cell.
const ICON_RADIUS_FRACTIONS = [0.5, 0.4375, 0.375]

export type GridCell = { x: number; y: number }

export function gridCellCenters(width: number, height: number, count: number): GridCell[] {
  const scaleX = width / REFERENCE_WIDTH
  const scaleY = height / REFERENCE_HEIGHT
  return Array.from({ length: count }, (_, index) => {
    const column = index % GRID_COLUMNS
    const row = Math.floor(index / GRID_COLUMNS)
    return {
      x: (GRID_FIRST_CENTER.x + column * GRID_PITCH) * scaleX,
      y: (GRID_FIRST_CENTER.y + row * GRID_PITCH) * scaleY,
    }
  })
}

function gridScale(pixels: RgbaPixels) {
  return (pixels.width / REFERENCE_WIDTH + pixels.height / REFERENCE_HEIGHT) / 2
}

// Mean channel spread inside the cell disc. Coloured (collected) icons are saturated; grey ones are not.
export function cellSaturation(pixels: RgbaPixels, center: GridCell, radius: number): number {
  let total = 0
  let count = 0
  const forEachDiscPixel = (cx: number, cy: number, r: number, visit: (index: number) => void) => {
    const minX = Math.max(0, Math.floor(cx - r))
    const maxX = Math.min(pixels.width - 1, Math.ceil(cx + r))
    const minY = Math.max(0, Math.floor(cy - r))
    const maxY = Math.min(pixels.height - 1, Math.ceil(cy + r))
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const dx = x + 0.5 - cx
        const dy = y + 0.5 - cy
        if (dx * dx + dy * dy <= r * r) visit((y * pixels.width + x) * 4)
      }
    }
  }
  forEachDiscPixel(center.x, center.y, radius, (offset) => {
    const { data } = pixels
    const max = Math.max(data[offset], data[offset + 1], data[offset + 2])
    const min = Math.min(data[offset], data[offset + 1], data[offset + 2])
    total += max - min
    count++
  })
  return count === 0 ? 0 : total / count
}

function toGray(pixels: RgbaPixels): Float32Array {
  const gray = new Float32Array(pixels.width * pixels.height)
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    const { data } = pixels
    gray[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]
  }
  return gray
}

// Samples a grayscale disc on a fixed grid and returns the zero-mean, unit-norm values inside the disc.
// Two discs sampled this way share the same mask, so their dot product is a normalised correlation.
function discVector(gray: Float32Array, width: number, height: number, cx: number, cy: number, radius: number): Float32Array {
  const values: number[] = []
  for (let row = 0; row < SIGNATURE_SIZE; row++) {
    for (let col = 0; col < SIGNATURE_SIZE; col++) {
      const u = -1 + ((col + 0.5) * 2) / SIGNATURE_SIZE
      const v = -1 + ((row + 0.5) * 2) / SIGNATURE_SIZE
      if (u * u + v * v > 1) continue
      const x = Math.floor(cx + u * radius)
      const y = Math.floor(cy + v * radius)
      values.push(x >= 0 && y >= 0 && x < width && y < height ? gray[y * width + x] : 0)
    }
  }
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  let norm = 0
  for (let i = 0; i < values.length; i++) {
    values[i] -= mean
    norm += values[i] * values[i]
  }
  norm = Math.sqrt(norm)
  return Float32Array.from(values, (value) => (norm === 0 ? 0 : value / norm))
}

function dot(a: Float32Array, b: Float32Array): number {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i]
  return sum
}

// Chooses which icons (given in id order) are collected. Cells 0..collectedCount-1 are the collected group
// in reading order and must map, in order, to the collected icons; the rest map in order to the uncollected
// icons. scores[cell][icon] is the match score. Returns one flag per icon, in the same order.
export function assignCollectedSouvenirs(scores: number[][], collectedCount: number): boolean[] {
  const total = scores.length
  if (collectedCount < 0 || collectedCount > total) throw new Error('Collected count is outside the grid.')
  const cellFor = (icon: number, collectedSoFar: number, collected: boolean) => (
    collected ? collectedSoFar : collectedCount + (icon - collectedSoFar)
  )
  // best[icon + 1][a]: best total for the first `icon+1` icons, with `a` collected cells already used.
  const best = Array.from({ length: total + 1 }, () => new Float64Array(collectedCount + 1).fill(-Infinity))
  const choice = Array.from({ length: total + 1 }, () => new Uint8Array(collectedCount + 1))
  best[0][0] = 0
  for (let icon = 0; icon < total; icon++) {
    for (let a = 0; a <= Math.min(icon, collectedCount); a++) {
      const current = best[icon][a]
      if (current === -Infinity) continue
      const uncollectedUsed = icon - a
      if (a < collectedCount) {
        const next = current + scores[cellFor(icon, a, true)][icon]
        if (next > best[icon + 1][a + 1]) {
          best[icon + 1][a + 1] = next
          choice[icon + 1][a + 1] = 1
        }
      }
      if (uncollectedUsed < total - collectedCount) {
        const next = current + scores[cellFor(icon, a, false)][icon]
        if (next > best[icon + 1][a]) {
          best[icon + 1][a] = next
          choice[icon + 1][a] = 0
        }
      }
    }
  }
  if (best[total][collectedCount] === -Infinity) throw new Error('Could not assign the grid to the catalog.')
  const flags = new Array<boolean>(total).fill(false)
  let a = collectedCount
  for (let icon = total; icon > 0; icon--) {
    const wasCollected = choice[icon][a] === 1
    flags[icon - 1] = wasCollected
    if (wasCollected) a--
  }
  return flags
}

export type ScreenshotAnalysis = {
  collected: boolean[]
  collectedCount: number
}

// Reads a grid screenshot. `icons` must be the catalog icons sorted by souvenir id, one per grid cell.
export function analyzeScreenshot(screenshot: RgbaPixels, icons: RgbaPixels[]): ScreenshotAnalysis {
  const centers = gridCellCenters(screenshot.width, screenshot.height, icons.length)
  const radius = CELL_RADIUS * gridScale(screenshot)
  const screenshotGray = toGray(screenshot)
  const collectedCount = centers.filter((center) => (
    cellSaturation(screenshot, center, radius) >= COLLECTED_SATURATION
  )).length

  const cellVectors = centers.map((center) => discVector(
    screenshotGray,
    screenshot.width,
    screenshot.height,
    center.x,
    center.y,
    radius,
  ))
  const iconVectors = icons.map((icon) => {
    const gray = toGray(icon)
    return ICON_RADIUS_FRACTIONS.map((fraction) => discVector(
      gray,
      icon.width,
      icon.height,
      icon.width / 2,
      icon.height / 2,
      icon.width * fraction,
    ))
  })
  // scores[cell][icon] is the best correlation over the icon scales.
  const scores = cellVectors.map((cell) => iconVectors.map((variants) => (
    Math.max(...variants.map((variant) => dot(cell, variant)))
  )))

  return {
    collected: assignCollectedSouvenirs(scores, collectedCount),
    collectedCount,
  }
}
