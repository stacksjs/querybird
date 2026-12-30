/** The operating system's keychain. Passwords live here and nowhere else. */
export interface Secrets {
  get: (name: string) => Promise<string | null>
  set: (name: string, value: string) => Promise<void>
  delete: (name: string) => Promise<void>
}

const service = 'org.querybird.app'
const SECRET_CACHE_TTL_MS = 60_000

const secretCache = new Map<string, { value: string | null, expiresAt: number }>()
const inflightReads = new Map<string, Promise<string | null>>()

export const keychain: Secrets = {
  get(name) {
    const now = Date.now()
    const cached = secretCache.get(name)
    if (cached && cached.expiresAt > now)
      return Promise.resolve(cached.value)
    const pending = inflightReads.get(name)
    if (pending)
      return pending
    const read = Bun.secrets.get({ service, name }).then((value) => {
      secretCache.set(name, { value, expiresAt: Date.now() + SECRET_CACHE_TTL_MS })
      return value
    }).finally(() => {
      if (inflightReads.get(name) === read)
        inflightReads.delete(name)
    })
    inflightReads.set(name, read)
    return read
  },
  async set(name, value) {
    await Bun.secrets.set({ service, name, value })
    secretCache.set(name, { value, expiresAt: Date.now() + SECRET_CACHE_TTL_MS })
  },
  async delete(name) {
    await Bun.secrets.delete({ service, name })
    secretCache.set(name, { value: null, expiresAt: Date.now() + SECRET_CACHE_TTL_MS })
  },
}
