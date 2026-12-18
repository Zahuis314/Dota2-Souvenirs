import type { RgbaPixels } from './screenshotGrid'

// Reads a file as a data URL. The server's CSP allows data: images but not blob: ones.
export function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(new Error('Could not read the screenshot.'))
    reader.readAsDataURL(file)
  })
}

// Decodes an image URL or data URL into RGBA pixels using an offscreen canvas.
export function loadImagePixels(src: string): Promise<RgbaPixels> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const context = canvas.getContext('2d')
      if (!context) {
        reject(new Error('Could not read the image.'))
        return
      }
      context.drawImage(image, 0, 0)
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
      resolve({ width: canvas.width, height: canvas.height, data })
    }
    image.onerror = () => reject(new Error('Could not load the image.'))
    image.src = src
  })
}
