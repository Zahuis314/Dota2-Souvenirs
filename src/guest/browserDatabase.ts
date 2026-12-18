import type { Database as SqlJsDatabase, SqlJsStatic } from 'sql.js'

// better-sqlite3-compatible wrapper over sql.js, so server/db.js and
// server/features.js run unchanged in the browser for guest sessions.

type Row = Record<string, unknown>
type RunResult = { changes: number; lastInsertRowid: number }
type Mode = 'run' | 'get' | 'all'

const namedParameter = /[@:$][A-Za-z_][A-Za-z0-9_]*/g

function bindValue(value: unknown): unknown {
  if (value === undefined || value === null) return null
  if (typeof value === 'boolean') return value ? 1 : 0
  return value
}

function bindingsFor(sql: string, args: unknown[]): unknown {
  if (args.length === 0) return undefined
  const [first] = args
  const isNamed = args.length === 1
    && typeof first === 'object'
    && first !== null
    && !Array.isArray(first)
    && !(first instanceof Uint8Array)
  if (!isNamed) return args.flat().map(bindValue)

  const values = first as Record<string, unknown>
  const named: Record<string, unknown> = {}
  for (const match of sql.matchAll(namedParameter)) {
    const key = match[0].slice(1)
    if (key in values) named[match[0]] = bindValue(values[key])
  }
  return named
}

export type BrowserDatabase = ReturnType<typeof createBrowserDatabase>

export function createBrowserDatabase(SQL: SqlJsStatic, bytes?: Uint8Array) {
  const raw: SqlJsDatabase = bytes ? new SQL.Database(bytes) : new SQL.Database()
  let transactionDepth = 0
  let savepointCounter = 0

  function lastInsertRowid() {
    const result = raw.exec('SELECT last_insert_rowid() AS id')
    return Number(result[0]?.values[0]?.[0] ?? 0)
  }

  // Statements are prepared per call and freed right away. export() invalidates
  // open statements, so keeping a cache would require extra bookkeeping.
  function execute(sql: string, args: unknown[], mode: Mode): Row | Row[] | undefined | RunResult {
    const statement = raw.prepare(sql)
    try {
      const bindings = bindingsFor(sql, args)
      if (bindings !== undefined) statement.bind(bindings as never)
      if (mode === 'run') {
        while (statement.step()) {
          // Drain the statement so every write is applied.
        }
        return { changes: raw.getRowsModified(), lastInsertRowid: lastInsertRowid() }
      }
      if (mode === 'get') return statement.step() ? statement.getAsObject() as Row : undefined
      const rows: Row[] = []
      while (statement.step()) rows.push(statement.getAsObject() as Row)
      return rows
    } finally {
      statement.free()
    }
  }

  function prepare(sql: string) {
    return {
      run: (...args: unknown[]) => execute(sql, args, 'run') as RunResult,
      get: (...args: unknown[]) => execute(sql, args, 'get') as Row | undefined,
      all: (...args: unknown[]) => execute(sql, args, 'all') as Row[],
    }
  }

  function transaction<A extends unknown[], R>(fn: (...args: A) => R) {
    return (...args: A): R => {
      const savepoint = `sp_${++savepointCounter}`
      const outermost = transactionDepth === 0
      raw.exec(outermost ? 'BEGIN' : `SAVEPOINT ${savepoint}`)
      transactionDepth += 1
      try {
        const result = fn(...args)
        transactionDepth -= 1
        raw.exec(outermost ? 'COMMIT' : `RELEASE ${savepoint}`)
        return result
      } catch (error) {
        transactionDepth -= 1
        raw.exec(outermost ? 'ROLLBACK' : `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`)
        throw error
      }
    }
  }

  return {
    exec(sql: string) {
      raw.exec(sql)
      return this
    },
    pragma(source: string) {
      return execute(`PRAGMA ${source}`, [], 'all') as Row[]
    },
    prepare,
    transaction,
    close() {
      raw.close()
    },
    // sql.js export() frees open statements and resets foreign_keys, so restore it here.
    export(): Uint8Array {
      const bytes = raw.export()
      raw.exec('PRAGMA foreign_keys = ON')
      return bytes
    },
  }
}
