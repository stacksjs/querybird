import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { schemaModels } from '../../config/schema'

const root = resolve(import.meta.dir, '../..')
const modelsIn = (folder: string): string[] =>
  readdirSync(join(root, 'app/Models', folder)).filter(file => file.endsWith('.ts')).map(file => file.slice(0, -3)).sort()
const tablesIn = (folder: string): string[] => {
  const directory = join(root, folder)
  return readdirSync(directory).filter(file => file.endsWith('.sql'))
    .flatMap(file => [...readFileSync(join(directory, file), 'utf8').matchAll(/CREATE TABLE IF NOT EXISTS "(\w+)"/g)].map(match => match[1]!))
    .sort()
}

describe('the app and the site keep separate databases', () => {
  test('every model belongs to exactly one of them', () => {
    expect(schemaModels.desktop.toSorted()).toEqual(modelsIn('Desktop'))
    expect(schemaModels.site.toSorted()).toEqual(modelsIn('Site'))
    expect(schemaModels.desktop.filter(name => schemaModels.site.includes(name))).toEqual([])
  })

  test('no table of the site is in the app\'s migrations', () => {
    const desktop = tablesIn('database/desktop')
    expect(desktop).toEqual(['assistant_messages', 'assistant_threads', 'catalog_snapshots', 'change_operations', 'change_sets', 'connection_groups', 'connections', 'mcp_tokens', 'query_folders', 'query_runs', 'saved_queries', 'ssh_profiles', 'stacks_projects', 'table_views', 'transfers', 'workspace_tabs', 'workspaces'])
    expect(tablesIn('database/migrations').filter(table => desktop.includes(table))).toEqual([])
    expect(existsSync(join(root, 'database/desktop/schema/sqlite-schema.sql'))).toBe(false)
  })
})
