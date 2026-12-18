import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDatabase } from './sqlite-node.js'
import { loadDataDirectory } from './data-loader.js'

const ICON_BASE_URL = 'https://midway-of-madness-wiki.pages.dev/'
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const CONCURRENCY = 8

function readObject(value, filename) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${filename} must contain a JSON object.`)
  }
  return value
}

function validateAssetPath(relativePath, group, publicDirectory, baseUrl) {
  if (
    typeof relativePath !== 'string' ||
    relativePath.includes('\\') ||
    relativePath.startsWith('/') ||
    relativePath.split('/').some((segment) => !segment || segment === '.' || segment === '..')
  ) {
    throw new Error(`Invalid ${group} icon path in icon_manifest.json.`)
  }
  const segments = relativePath.split('/')
  if (segments[0] !== 'icons' || segments[1] !== group || !relativePath.toLowerCase().endsWith('.png')) {
    throw new Error(`Invalid ${group} icon path in icon_manifest.json: ${relativePath}`)
  }

  const destination = path.resolve(publicDirectory, ...segments)
  const localPath = path.relative(publicDirectory, destination)
  if (localPath === '..' || localPath.startsWith(`..${path.sep}`) || path.isAbsolute(localPath)) {
    throw new Error(`Icon path escapes the public directory: ${relativePath}`)
  }
  const url = new URL(relativePath, baseUrl)
  if (url.origin !== baseUrl.origin) {
    throw new Error(`Icon URL is outside the configured host: ${relativePath}`)
  }
  return { destination, url, publicUrl: `/${segments.join('/')}` }
}

async function downloadPng(url) {
  let lastError
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(20000) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      if (new URL(response.url).origin !== url.origin) {
        throw new Error('The icon request redirected outside the configured host.')
      }
      const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
      if (contentType !== 'image/png') {
        throw new Error(`Expected image/png, received ${contentType || 'no content type'}.`)
      }
      const image = Buffer.from(await response.arrayBuffer())
      if (image.length > MAX_IMAGE_BYTES) throw new Error('The image exceeds the 10 MB limit.')
      if (image.length < PNG_SIGNATURE.length || !image.subarray(0, 8).equals(PNG_SIGNATURE)) {
        throw new Error('The response is not a valid PNG image.')
      }
      return image
    } catch (error) {
      lastError = error
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)))
    }
  }
  throw new Error(`Could not download ${url.href}: ${lastError instanceof Error ? lastError.message : 'unknown error'}`)
}

async function writeFileAtomically(filename, contents) {
  const temporary = `${filename}.${process.pid}.tmp`
  try {
    await writeFile(temporary, contents)
    await rename(temporary, filename)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}

async function downloadAssets(jobs) {
  let next = 0
  const failures = []
  const workers = Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, async () => {
    while (next < jobs.length) {
      const job = jobs[next]
      next += 1
      try {
        const image = await downloadPng(job.url)
        await mkdir(path.dirname(job.destination), { recursive: true })
        await writeFileAtomically(job.destination, image)
      } catch (error) {
        failures.push(`${job.url.pathname}: ${error instanceof Error ? error.message : 'unknown error'}`)
      }
    }
  })
  await Promise.all(workers)
  if (failures.length > 0) {
    throw new Error(`Failed to download ${failures.length} icon(s): ${failures.slice(0, 10).join('; ')}`)
  }
}

async function writeJsonAtomically(filename, value) {
  await writeFileAtomically(filename, `${JSON.stringify(value, null, 4)}\n`)
}

export async function syncIconAssets(projectDirectory, baseUrlString = ICON_BASE_URL) {
  const baseUrl = new URL(baseUrlString)
  if (!['http:', 'https:'].includes(baseUrl.protocol) || baseUrl.search || baseUrl.hash) {
    throw new Error('The icon base URL must be an HTTP(S) URL without a query or fragment.')
  }
  if (!baseUrl.pathname.endsWith('/')) baseUrl.pathname += '/'

  const dataDirectory = path.join(projectDirectory, 'data', 'v2')
  const publicDirectory = path.join(projectDirectory, 'public')
  const manifestPath = path.join(dataDirectory, 'icon_manifest.json')
  const souvenirsPath = path.join(dataDirectory, 'souvenirs.json')
  const heroesPath = path.join(dataDirectory, 'heroes-detail.json')
  const manifest = readObject(JSON.parse(await readFile(manifestPath, 'utf8')), 'icon_manifest.json')
  const souvenirsData = readObject(JSON.parse(await readFile(souvenirsPath, 'utf8')), 'souvenirs.json')
  const heroesData = readObject(JSON.parse(await readFile(heroesPath, 'utf8')), 'heroes-detail.json')
  if (typeof manifest.heroes !== 'object' || manifest.heroes === null || Array.isArray(manifest.heroes)) {
    throw new Error('icon_manifest.json must contain a heroes mapping.')
  }
  if (typeof manifest.souvenirs !== 'object' || manifest.souvenirs === null || Array.isArray(manifest.souvenirs)) {
    throw new Error('icon_manifest.json must contain a souvenirs mapping.')
  }
  if (!Array.isArray(souvenirsData.items) || !Array.isArray(heroesData.heroes)) {
    throw new Error('The v2 souvenir and hero files must contain items and heroes arrays.')
  }

  const jobs = []
  const heroIconPaths = new Map()
  for (const [id, relativePath] of Object.entries(manifest.heroes)) {
    const asset = validateAssetPath(relativePath, 'heroes', publicDirectory, baseUrl)
    jobs.push(asset)
    const prefix = 'npc_dota_hero_'
    if (!id.startsWith(prefix)) throw new Error(`Invalid hero icon ID in manifest: ${id}`)
    heroIconPaths.set(id.slice(prefix.length), asset.publicUrl)
  }
  const souvenirIconPaths = new Map()
  for (const [id, relativePath] of Object.entries(manifest.souvenirs)) {
    const asset = validateAssetPath(relativePath, 'souvenirs', publicDirectory, baseUrl)
    jobs.push(asset)
    souvenirIconPaths.set(id, asset.publicUrl)
  }

  const localHeroUrlsBySourceUrl = new Map()
  const localHeroUrlsByFilename = new Map()
  for (const hero of heroesData.heroes) {
    const iconUrl = heroIconPaths.get(hero.id)
    if (!iconUrl) throw new Error(`No manifest hero icon found for "${hero.id}".`)
    if (typeof hero.iconUrl === 'string') localHeroUrlsBySourceUrl.set(hero.iconUrl, iconUrl)
    localHeroUrlsBySourceUrl.set(iconUrl, iconUrl)
    localHeroUrlsByFilename.set(`${hero.id}.png`.toLowerCase(), iconUrl)
    localHeroUrlsByFilename.set(`npc_dota_hero_${hero.id}.png`.toLowerCase(), iconUrl)
    hero.iconUrl = iconUrl
  }
  for (const item of souvenirsData.items) {
    const iconUrl = souvenirIconPaths.get(item.id)
    if (!iconUrl) throw new Error(`No manifest souvenir icon found for "${item.id}".`)
    item.iconUrl = iconUrl
    if (item.onlyHero) {
      const heroIconUrl = heroIconPaths.get(item.onlyHero)
      if (!heroIconUrl) throw new Error(`No manifest hero icon found for "${item.onlyHero}".`)
      item.heroIconUrl = heroIconUrl
    } else if (item.heroIconUrl) {
      const filename = path.posix.basename(new URL(item.heroIconUrl, baseUrl).pathname).toLowerCase()
      const heroIconUrl = localHeroUrlsBySourceUrl.get(item.heroIconUrl) ?? localHeroUrlsByFilename.get(filename)
      if (!heroIconUrl) throw new Error(`No manifest hero icon found for souvenir "${item.id}".`)
      item.heroIconUrl = heroIconUrl
    }
  }

  await downloadAssets(jobs)
  await writeJsonAtomically(souvenirsPath, souvenirsData)
  await writeJsonAtomically(heroesPath, heroesData)

  const dataRoot = path.join(projectDirectory, 'data')
  const database = createDatabase(process.env.APP_DATABASE_PATH || path.join(dataRoot, 'app.sqlite'))
  let imported
  try {
    imported = loadDataDirectory(dataDirectory, database)
  } finally {
    database.close()
  }
  return { downloaded: jobs.length, imported }
}

const currentFile = fileURLToPath(import.meta.url)
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  const projectDirectory = path.resolve(path.dirname(currentFile), '..')
  const result = await syncIconAssets(projectDirectory)
  console.log(
    `Downloaded ${result.downloaded} icons and updated ${result.imported.souvenirCount} souvenirs and ${result.imported.heroCount} heroes in SQLite.`,
  )
}
