import type { StartEngine } from './engines/pool'
import type { EngineReply } from './engines/protocol'
import { spawnAgentProcess } from '@stacksjs/desktop-build/agent-process'
import { EnginePool } from './engines/pool'
import { keychain } from './secrets'
import { SshTunnelManager } from './ssh'
import { TinkerPool } from './stacks/tinker'

const startEngine: StartEngine = (onReply, onExit) => {
  const child = spawnAgentProcess('engine', { ipc: message => onReply(message as EngineReply), onExit })
  // Killed outright: a process busy inside SQLite never gets to a polite request.
  return { send: message => child.send(message), kill: () => child.kill('SIGKILL') }
}

/** What the running app shares: open databases, keychain, SSH tunnels, and tinker sessions. */
export const runtime = {
  pool: new EnginePool(startEngine),
  secrets: keychain,
  ssh: new SshTunnelManager(),
  tinker: new TinkerPool(),
}
