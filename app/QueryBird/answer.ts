import { response } from '@stacksjs/router'
import { detailOf, EngineFailure } from './engines/errors'

/** A database's complaint is an answer with its message and position, not a broken app. */
export async function answer(work: () => unknown, status: 200 | 201 = 200): Promise<Response> {
  try {
    return response.json(await work() ?? {}, status)
  }
  catch (error) {
    if (error instanceof EngineFailure)
      return response.json({ error: detailOf(error) }, error.detail.code === 'NOT_FOUND' ? 404 : 422)
    throw error
  }
}

const STREAM_ENCODER = new TextEncoder()

/** Sends lines of JSON as they come. If the window stops listening, `stop` is called. */
export function stream(work: (send: (line: object) => void) => Promise<unknown>, stop: () => void): Response {
  let open = true
  return new Response(new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (line: object): void => {
        if (open)
          controller.enqueue(STREAM_ENCODER.encode(`${JSON.stringify(line)}\n`))
      }
      try {
        await work(send)
      }
      catch (error) {
        send({ t: 'error', ...detailOf(error), ms: 0 })
        send({ t: 'end', transaction: false })
      }
      if (open)
        controller.close()
      open = false
    },
    cancel() {
      open = false
      stop()
    },
  }), { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' } })
}
