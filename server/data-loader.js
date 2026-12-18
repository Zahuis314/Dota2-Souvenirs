import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadCatalogRecords, readV2Sources } from './catalog-loader.js'
import { createDatabase } from './sqlite-node.js'

function readJsonFile(dataDirectory, filename) {
  try {
    return JSON.parse(readFileSync(path.join(dataDirectory, filename), 'utf8'))
  } catch (error) {
    throw new Error(`Could not parse ${filename}: ${error instanceof Error ? error.message : 'invalid JSON'}`)
  }
}

export function loadDataDirectory(dataDirectory, database) {
  if (!existsSync(dataDirectory)) throw new Error(`Data directory does not exist: ${dataDirectory}`)
  const v2Filenames = ['souvenirs.json', 'heroes-detail.json']
  const hasV2Data = v2Filenames.some((filename) => existsSync(path.join(dataDirectory, filename)))

  if (hasV2Data) {
    for (const filename of v2Filenames) {
      if (!existsSync(path.join(dataDirectory, filename))) {
        throw new Error(`The v2 data directory is missing ${filename}.`)
      }
    }
    const sources = readV2Sources(
      readJsonFile(dataDirectory, 'souvenirs.json'),
      readJsonFile(dataDirectory, 'heroes-detail.json'),
    )
    return loadCatalogRecords({ ...sources, fileCount: v2Filenames.length }, database)
  }

  const files = readdirSync(dataDirectory)
    .filter((name) => /^p\d+\.json$/i.test(name))
    .sort((left, right) => Number(left.match(/\d+/)[0]) - Number(right.match(/\d+/)[0]))
  if (files.length === 0) throw new Error(`No p<number>.json data files found in ${dataDirectory}`)

  const rawItems = []
  const rawHeroes = []
  for (const filename of files) {
    const data = readJsonFile(dataDirectory, filename)
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      throw new Error(`${filename} must contain a JSON object.`)
    }
    if (!Array.isArray(data.items)) throw new Error(`${filename} must contain an items array.`)
    rawItems.push(...data.items)
    if (data.heroes !== undefined) {
      if (!Array.isArray(data.heroes)) throw new Error(`${filename} heroes must be an array.`)
      rawHeroes.push(...data.heroes)
    }
  }
  return loadCatalogRecords({ rawItems, rawHeroes, rawHeroDetails: null, fileCount: files.length }, database)
}

const currentFile = fileURLToPath(import.meta.url)
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  const projectDirectory = path.resolve(path.dirname(currentFile), '..')
  const dataRoot = path.join(projectDirectory, 'data')
  const dataDirectory = path.join(dataRoot, 'v2')
  const databasePath = process.env.APP_DATABASE_PATH || path.join(dataRoot, 'app.sqlite')
  const database = createDatabase(databasePath)
  try {
    const result = loadDataDirectory(dataDirectory, database)
    console.log(
      `Loaded ${result.souvenirCount} souvenirs (${result.souvenirs.created} added, ${result.souvenirs.updated} updated) and ${result.heroCount} heroes (${result.heroes.created} added, ${result.heroes.updated} updated) from ${result.files} files.`,
    )
  } finally {
    database.close()
  }
}
