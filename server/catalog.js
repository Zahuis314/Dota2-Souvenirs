const MAX_ROWS = 10000

function parseCsv(source) {
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  let closedQuote = false

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]

    if (inQuotes) {
      if (character === '"') {
        if (source[index + 1] === '"') {
          field += '"'
          index += 1
        } else {
          inQuotes = false
          closedQuote = true
        }
      } else {
        field += character
      }
      continue
    }

    if (closedQuote && character !== ',' && character !== '\r' && character !== '\n') {
      throw new Error('Unexpected text after a quoted CSV field.')
    }
    if (character === '"' && field.length === 0) {
      inQuotes = true
    } else if (character === ',') {
      row.push(field)
      field = ''
      closedQuote = false
    } else if (character === '\n' || character === '\r') {
      row.push(field)
      if (row.some((cell) => cell.trim() !== '')) rows.push(row)
      row = []
      field = ''
      closedQuote = false
      if (character === '\r' && source[index + 1] === '\n') index += 1
    } else {
      field += character
    }
  }

  if (inQuotes) throw new Error('A quoted CSV field was not closed.')
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    if (row.some((cell) => cell.trim() !== '')) rows.push(row)
  }
  if (rows.length === 0) throw new Error('The CSV file is empty.')

  const headers = rows[0].map((header, index) =>
    (index === 0 ? header.replace(/^\uFEFF/, '') : header).trim().toLowerCase(),
  )
  if (!headers.includes('name')) throw new Error('The CSV file must include a name column.')
  if (new Set(headers).size !== headers.length) throw new Error('The CSV file contains duplicate column names.')

  return rows.slice(1).map((cells, index) => ({
    row: index + 2,
    value: Object.fromEntries(headers.map((header, column) => [header, cells[column] ?? ''])),
  }))
}

function slugFromName(name) {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

function readText(value, field, maxLength) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new Error(`${field} must be text.`)
  const text = value.trim()
  if (text.length > maxLength) throw new Error(`${field} must be ${maxLength} characters or fewer.`)
  return text
}

function readCompleted(value) {
  if (value === undefined || value === null || value === '') return false
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    if (/^(true|1|yes)$/i.test(value.trim())) return true
    if (/^(false|0|no)$/i.test(value.trim())) return false
  }
  throw new Error('completed must be true or false.')
}

function readStringArray(value, field, maxLength) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > maxLength) {
    throw new Error(`${field} must be an array of at most ${maxLength} text values.`)
  }
  return value.map((entry) => {
    const text = readText(entry, field, 200)
    if (!text) throw new Error(`${field} cannot contain empty values.`)
    return text
  })
}

function readOptionalInteger(value, field) {
  if (value === undefined || value === null || value === '') return null
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${field} must be a non-negative integer or null.`)
  }
  return value
}

function readOptionalNumber(value, field) {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`${field} must be a non-negative number or null.`)
  }
  return value
}

function normalizeRecord(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Each entry must be an object.')
  }
  const name = readText(value.name, 'name', 200)
  if (!name) throw new Error('name is required.')
  const id = readText(value.id, 'id', 120) || slugFromName(name)
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/.test(id)) {
    throw new Error('id must start with a letter or number and contain only letters, numbers, dots, underscores, or hyphens.')
  }
  const sourceData = {}
  for (const [field, maxLength] of [
    ['slug', 200],
    ['summary', 1000],
    ['poolType', 80],
    ['iconUrl', 2000],
    ['heroIconUrl', 2000],
  ]) {
    if (value[field] !== undefined && value[field] !== null) {
      sourceData[field] = readText(value[field], field, maxLength)
    }
  }
  for (const field of ['chapter', 'cooldown']) {
    if (value[field] !== undefined) {
      sourceData[field] = field === 'chapter'
        ? readOptionalInteger(value[field], field)
        : readOptionalNumber(value[field], field)
    }
  }
  for (const [field, maxLength] of [
    ['mainHeroes', 100],
    ['flexHeroes', 100],
    ['tags', 100],
    ['augmentIds', 500],
  ]) {
    if (value[field] !== undefined) sourceData[field] = readStringArray(value[field], field, maxLength)
  }
  if (value.onlyHero !== undefined && value.onlyHero !== null && value.onlyHero !== '') {
    sourceData.onlyHero = readText(value.onlyHero, 'onlyHero', 120)
  }

  return {
    id,
    name,
    category: readText(value.category ?? value.primaryCategory, 'category', 120),
    description: readText(value.description, 'description', 4000),
    completed: readCompleted(value.completed),
    sourceData,
  }
}

export function parseImport(source, format) {
  if (typeof source !== 'string' || source.length === 0) throw new Error('The import file is empty.')

  let records
  if (format === 'json') {
    let data
    try {
      data = JSON.parse(source)
    } catch {
      throw new Error('The JSON file could not be parsed.')
    }
    if (!Array.isArray(data)) throw new Error('The JSON file must contain an array of entries.')
    if (data.length > MAX_ROWS) throw new Error(`The file may contain at most ${MAX_ROWS} entries.`)
    records = data.map((value, index) => ({ row: index + 1, value }))
  } else if (format === 'csv') {
    records = parseCsv(source)
    if (records.length > MAX_ROWS) throw new Error(`The file may contain at most ${MAX_ROWS} entries.`)
  } else {
    throw new Error('Choose a JSON or CSV file.')
  }

  const items = []
  const errors = []
  const seenIds = new Set()
  for (const record of records) {
    try {
      const item = normalizeRecord(record.value)
      if (seenIds.has(item.id)) throw new Error(`Duplicate id "${item.id}" in this file.`)
      seenIds.add(item.id)
      items.push(item)
    } catch (error) {
      errors.push({
        row: record.row,
        message: error instanceof Error ? error.message : 'Invalid entry.',
      })
    }
  }
  return { items, errors }
}

function escapeCsv(value) {
  const text = String(value ?? '')
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function serializeCsv(items) {
  const columns = ['id', 'name', 'category', 'description', 'completed']
  return [
    columns.join(','),
    ...items.map((item) => columns.map((column) => escapeCsv(item[column])).join(',')),
  ].join('\r\n')
}
