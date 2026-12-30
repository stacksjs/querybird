import { useRefreshDatabase } from '@stacksjs/testing/database'
import { describe, expect, test } from 'bun:test'
import EngineRequestAction from '../../app/Actions/Site/EngineRequestAction'
import PlansAction from '../../app/Actions/Site/PlansAction'
import EngineRequest from '../../app/Models/Site/EngineRequest'

useRefreshDatabase({ auth: false })

function mockRequest(fields: Record<string, unknown>) {
  return {
    get(key: string) {
      return fields[key]
    },
  } as never
}

describe('Site public API actions', () => {
  test('PlansAction returns public plans in integer minor units (cents)', async () => {
    const res = await PlansAction.handle(mockRequest({}))
    expect(res.status).toBe(200)
    const body = await res.json() as { plans: Array<{ id: string, priceCents: number }> }
    expect(body.plans.map(p => p.id)).toEqual(['free', 'standard', 'lifetime'])
    for (const plan of body.plans) {
      expect(Number.isInteger(plan.priceCents)).toBe(true)
    }
    expect(body.plans.find(p => p.id === 'standard')?.priceCents).toBe(3900)
    expect(body.plans.find(p => p.id === 'lifetime')?.priceCents).toBe(14900)
  })

  test('EngineRequestAction rejects short engine names and invalid emails with 422', async () => {
    const badEngine = await EngineRequestAction.handle(mockRequest({ engine: 'a', email: 'dev@example.com' }))
    expect(badEngine.status).toBe(422)

    const badEmail = await EngineRequestAction.handle(mockRequest({ engine: 'clickhouse', email: 'not-an-email' }))
    expect(badEmail.status).toBe(422)
  })

  test('EngineRequestAction creates and deduplicates requests per email and engine', async () => {
    const first = await EngineRequestAction.handle(mockRequest({
      engine: '  ClickHouse  ',
      email: '  Dev@Example.COM ',
      note: 'Analytics cluster',
    }))
    expect(first.status).toBe(201)
    const firstBody = await first.json() as { request: { id: number, engine: string, email: string, note: string | null }, duplicate: boolean }
    expect(firstBody.duplicate).toBe(false)
    expect(firstBody.request.engine).toBe('clickhouse')
    expect(firstBody.request.email).toBe('dev@example.com')
    expect(firstBody.request.note).toBe('Analytics cluster')

    const second = await EngineRequestAction.handle(mockRequest({
      engine: 'clickhouse',
      email: 'dev@example.com',
      note: 'Updated note for ClickHouse',
    }))
    expect(second.status).toBe(200)
    const secondBody = await second.json() as { request: { id: number, note: string | null }, duplicate: boolean }
    expect(secondBody.duplicate).toBe(true)
    expect(secondBody.request.id).toBe(firstBody.request.id)
    expect(secondBody.request.note).toBe('Updated note for ClickHouse')

    const rows = EngineRequest.where('email', 'dev@example.com').where('engine', 'clickhouse').get()
    expect(rows.length).toBe(1)
  })
})
