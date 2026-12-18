// A small Express-style router for the browser. It supports only what
// server/api-routes.js uses: get/post/put/delete, :param segments, JSON and
// text body parsers, and attachment/json/send/type responses.

export type GuestRequest = {
  method: string
  path: string
  params: Record<string, string>
  query: Record<string, string>
  headers: Headers
  rawBody: string
  body: unknown
  db?: unknown
}

export class GuestResponse {
  statusCode = 200
  headers = new Headers()
  body: string | null = null
  sent = false

  status(code: number) {
    this.statusCode = code
    return this
  }

  type(value: string) {
    this.headers.set('Content-Type', value.includes('/') ? value : `${value}; charset=utf-8`)
    return this
  }

  attachment(filename: string) {
    this.headers.set('Content-Disposition', `attachment; filename="${filename.replaceAll('"', '')}"`)
    return this
  }

  json(value: unknown): GuestResponse {
    if (!this.headers.has('Content-Type')) this.type('application/json; charset=utf-8')
    return this.send(JSON.stringify(value))
  }

  send(value: unknown): GuestResponse {
    if (typeof value !== 'string') return this.json(value)
    if (!this.headers.has('Content-Type')) this.type('text/plain; charset=utf-8')
    this.body = value
    this.sent = true
    return this
  }

  toResponse() {
    return new Response(this.body, { status: this.statusCode, headers: this.headers })
  }
}

export type Next = () => void
export type Handler = (request: GuestRequest, response: GuestResponse, next: Next) => void

export class HttpError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

type Route = { method: string; pattern: RegExp; names: string[]; handlers: Handler[] }

function compile(path: string) {
  const names: string[] = []
  const source = path
    .split('/')
    .map((segment) => {
      if (!segment.startsWith(':')) return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      names.push(segment.slice(1))
      return '([^/]+)'
    })
    .join('/')
  return { names, pattern: new RegExp(`^${source}$`) }
}

export function createRouter() {
  const routes: Route[] = []

  function add(method: string) {
    return (path: string, ...handlers: Handler[]) => {
      const { names, pattern } = compile(path)
      routes.push({ method, names, pattern, handlers })
    }
  }

  async function handle(method: string, url: URL, init: { headers: Headers; body?: string }, db?: unknown): Promise<Response> {
    const request: GuestRequest = {
      method,
      path: url.pathname,
      params: {},
      query: Object.fromEntries(url.searchParams),
      headers: init.headers,
      rawBody: init.body ?? '',
      body: undefined,
      db,
    }
    const response = new GuestResponse()

    const route = routes.find((candidate) => candidate.method === method && candidate.pattern.test(url.pathname))
    if (!route) {
      return response.status(404).json({ error: 'API route not found.' }).toResponse()
    }

    const match = route.pattern.exec(url.pathname)
    route.names.forEach((name, index) => {
      request.params[name] = decodeURIComponent(match?.[index + 1] ?? '')
    })

    const run = (index: number): void => {
      const handler = route.handlers[index]
      if (!handler) return
      handler(request, response, () => run(index + 1))
    }

    try {
      run(0)
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500
      const message = error instanceof HttpError ? error.message : 'The request could not be completed.'
      response.status(status).json({ error: message })
    }
    if (!response.sent) {
      response.status(500).json({ error: 'The request could not be completed.' })
    }
    return response.toResponse()
  }

  return {
    get: add('GET'),
    post: add('POST'),
    put: add('PUT'),
    delete: add('DELETE'),
    handle,
  }
}

const sizeUnits: Record<string, number> = { b: 1, kb: 1024, mb: 1024 * 1024 }

function parseLimit(limit: string) {
  const match = /^(\d+)(b|kb|mb)?$/i.exec(limit)
  if (!match) throw new Error(`Unsupported body limit: ${limit}`)
  return Number(match[1]) * sizeUnits[(match[2] ?? 'b').toLowerCase()]
}

function bodyParser(limit: string, parse: (rawBody: string, request: GuestRequest) => unknown, accepts: (request: GuestRequest) => boolean): Handler {
  const maxBytes = parseLimit(limit)
  return (request, _response, next) => {
    if (new TextEncoder().encode(request.rawBody).length > maxBytes) {
      throw new HttpError(413, 'The request body is too large.')
    }
    if (accepts(request)) {
      try {
        request.body = parse(request.rawBody, request)
      } catch {
        throw new HttpError(400, 'The request body is not valid JSON.')
      }
    }
    next()
  }
}

export const guestBody = {
  json: (limit: string) => bodyParser(
    limit,
    (rawBody) => (rawBody.trim() === '' ? undefined : JSON.parse(rawBody)),
    (request) => (request.headers.get('Content-Type') ?? '').includes('application/json'),
  ),
  text: (limit: string) => bodyParser(
    limit,
    (rawBody) => rawBody,
    () => true,
  ),
}
