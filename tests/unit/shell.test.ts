import { describe, expect, test } from 'bun:test'
import { shellCommands } from '../../resources/functions/commands'
import { shellStore } from '../../resources/stores/shell'

describe('commands', () => {
  const commands = shellCommands(() => {})

  test('no two commands share an id or a key', () => {
    const ids = commands.map(command => command.id)
    const keys = commands.map(command => command.shortcut).filter(Boolean)
    expect(new Set(ids).size).toBe(ids.length)
    expect(new Set(keys).size).toBe(keys.length)
  })

  test('nothing takes Cmd+R, which would reload the page and lose open tabs', () => {
    expect(commands.some(command => command.shortcut === 'cmd+r')).toBe(false)
  })
})

describe('tabs', () => {
  test('a single click reuses the preview tab and a double click keeps it', () => {
    const before = shellStore.tabs().length
    shellStore.open('users', 'table')
    shellStore.open('products', 'table')
    expect(shellStore.tabs()).toHaveLength(before + 1)
    shellStore.open('products', 'table', true)
    shellStore.open('customers', 'table')
    expect(shellStore.tabs()).toHaveLength(before + 2)
  })

  test('Close Tab closes the tab in front, then the window once none are left', () => {
    let closed = 0
    const close = shellCommands(() => closed++).find(command => command.id === 'tab.close')!
    for (let tabs = shellStore.tabs().length; tabs > 0; tabs--)
      close.run()
    expect(shellStore.tabs()).toHaveLength(0)
    expect(closed).toBe(0)
    close.run()
    expect(closed).toBe(1)
  })
})
