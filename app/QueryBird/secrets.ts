/** The operating system's keychain. Passwords live here and nowhere else. */
export interface Secrets {
  get: (name: string) => Promise<string | null>
  set: (name: string, value: string) => Promise<void>
  delete: (name: string) => Promise<void>
}

const service = 'org.querybird.app'

export const keychain: Secrets = {
  get: name => Bun.secrets.get({ service, name }),
  set: (name, value) => Bun.secrets.set({ service, name, value }),
  delete: async (name) => { await Bun.secrets.delete({ service, name }) },
}
