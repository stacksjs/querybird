import type { EngineError, RunEvent } from '../../app/QueryBird/engines/types'

const BASE = '/api/desktop'
const statusListeners = new Set<(offline: boolean) => void>()
const proRequiredListeners = new Set<(message: string) => void>()
let lastOffline = false

function reportAgentOffline(offline: boolean): void {
  if (offline === lastOffline)
    return
  lastOffline = offline
  for (const listener of statusListeners)
    listener(offline)
}

/** Subscribes to local agent connectivity changes so the window can show a recovery banner. */
export function onAgentStatus(listener: (offline: boolean) => void): () => void {
  statusListeners.add(listener)
  return () => statusListeners.delete(listener)
}

/** Subscribes to Pro license gate responses so the shell can open the License settings pane cleanly. */
export function onProRequired(listener: (message: string) => void): () => void {
  proRequiredListeners.add(listener)
  return () => proRequiredListeners.delete(listener)
}

/** A request the agent turned down, with what the database said where it was the one to object. */
export class AgentError extends Error {
  constructor(message: string, readonly detail: Partial<EngineError> = {}, readonly status = 0) {
    super(message)
    this.name = 'AgentError'
  }
}

export type StreamLine = RunEvent
| { t: 'ask', writes: { sql: string, everyRow: boolean }[] }
| { t: 'refused', reason: string }

function token(): string {
  if (typeof document === 'undefined')
    return ''
  return decodeURIComponent(/(?:^|;\s*)X-CSRF-Token=([^;]+)/.exec(document.cookie)?.[1] ?? '')
}

async function ask(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  const send = (): Promise<Response> => fetch(BASE + path, {
    method,
    signal,
    headers: { 'accept': 'application/json', 'content-type': 'application/json', 'x-csrf-token': token() },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  let response: Response
  try {
    response = await send()
    reportAgentOffline(false)
    // The token goes stale when the agent has been away. Any read brings a new one.
    if (method !== 'GET' && (response.status === 403 || response.status === 419)) {
      await fetch(`${BASE}/connections`)
      response = await send()
    }
  }
  catch (error) {
    if (signal?.aborted)
      throw error
    reportAgentOffline(true)
    throw new AgentError('QueryBird lost touch with its own engine. Quit the app and open it again. Your tabs are kept.', { code: 'AGENT_GONE' })
  }
  if (response.ok)
    return response
  const answer = await response.json().catch(() => ({})) as { error?: Partial<EngineError> | string, message?: string, errors?: Record<string, { message: string }[] | string[]> }
  const detail = typeof answer.error === 'object' ? answer.error : {}
  // A model's rule says which field it is about.
  const rule = Object.values(answer.errors ?? {}).flat()[0]
  const message = detail.message ?? (typeof rule === 'string' ? rule : rule?.message) ?? answer.message ?? (typeof answer.error === 'string' ? answer.error : 'Something went wrong.')
  if (detail.code === 'PRO_REQUIRED') {
    for (const listener of proRequiredListeners)
      listener(message)
  }
  throw new AgentError(message, detail, response.status)
}

const json = async <T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> => await (await ask(method, path, body, signal)).json() as T

/** The only way the page talks to the agent. */
export const agent = {
  get: <T>(path: string, signal?: AbortSignal): Promise<T> => json<T>('GET', path, undefined, signal),
  post: <T>(path: string, body: unknown = {}, signal?: AbortSignal): Promise<T> => json<T>('POST', path, body, signal),
  put: <T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> => json<T>('PUT', path, body, signal),
  patch: <T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> => json<T>('PATCH', path, body, signal),
  delete: <T>(path: string, signal?: AbortSignal): Promise<T> => json<T>('DELETE', path, undefined, signal),

  /** Runs something whose answer arrives in lines. Aborting the signal stops it in the database too. */
  async stream(path: string, body: unknown, onLine: (line: StreamLine) => void, signal?: AbortSignal): Promise<void> {
    const response = await ask('POST', path, body, signal)
    const reader = response.body!.pipeThrough(new TextDecoderStream() as unknown as TransformStream<Uint8Array, string>).getReader()
    let rest = ''
    while (true) {
      const { value, done } = await reader.read()
      if (done)
        break
      const lines = (rest + value).split('\n')
      rest = lines.pop()!
      for (const line of lines) {
        if (line)
          onLine(JSON.parse(line) as StreamLine)
      }
    }
    if (rest.trim())
      onLine(JSON.parse(rest) as StreamLine)
  },
}

export type Agent = typeof agent
