import { Action } from '@stacksjs/actions'
import { response } from '@stacksjs/router'
import EngineRequest from '../../Models/Site/EngineRequest'

export default new Action({
  name: 'Submit engine request',
  description: 'Records a visitor request for a future database engine, deduplicated per email and engine.',
  method: 'POST',

  handle(request) {
    const engine = String(request.get('engine') ?? '').trim().toLowerCase().slice(0, 64)
    const email = String(request.get('email') ?? '').trim().toLowerCase().slice(0, 255)
    const note = String(request.get('note') ?? '').trim().slice(0, 1000) || null

    if (!engine || engine.length < 2)
      return response.json({ error: 'Name the database engine you would like QueryBird to support.' }, 422)

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      return response.json({ error: 'Enter a valid email address so we can notify you.' }, 422)

    const existing = EngineRequest.where('email', email).where('engine', engine).first()
    if (existing) {
      if (note)
        EngineRequest.where('id', existing.id).update({ note } as never)
      const json = existing.toJSON()
      return response.json({ request: note ? { ...json, note } : json, duplicate: true })
    }

    const created = EngineRequest.create({ engine, email, note } as never)
    return response.json({ request: created.toJSON(), duplicate: false }, 201)
  },
})
