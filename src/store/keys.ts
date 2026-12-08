import { randomBytes } from 'node:crypto'
import type { Sqlite } from './database.js'

export type KeySource = 'seed' | 'env' | 'console' | 'default'

export type AccessKey = {
    accessKey: string
    secretKey: string
    source: KeySource
    createdAt: number
}

export class KeyError extends Error {}

const accessKeyPattern = /^[A-Za-z0-9._-]{3,128}$/

export const createKeyStore = (sqlite: Sqlite, clock: () => number = Date.now) => {
    const lookup = sqlite.prepare<[string], {
        secret_key: string
    }>('SELECT secret_key FROM access_keys WHERE access_key = ?')

    return {
        secretFor(accessKey: string): string | null {
            return lookup.get(accessKey)?.secret_key ?? null
        },

        list(): AccessKey[] {
            return sqlite.prepare<[], {
                access_key: string
                secret_key: string
                source: string
                created_at: number
            }>('SELECT * FROM access_keys ORDER BY created_at, access_key').all().map((row) => ({
                accessKey: row.access_key,
                secretKey: row.secret_key,
                source: row.source as KeySource,
                createdAt: row.created_at,
            }))
        },

        save(accessKey: string, secretKey: string, source: KeySource): AccessKey {
            if (! accessKeyPattern.test(accessKey)) {
                throw new KeyError('An access key has 3 to 128 letters, digits, dots, dashes or underscores.')
            }

            if (secretKey.length < 8 || secretKey.length > 128) {
                throw new KeyError('A secret key has 8 to 128 characters.')
            }

            sqlite.prepare(`
                INSERT INTO access_keys (access_key, secret_key, source, created_at) VALUES (?, ?, ?, ?)
                ON CONFLICT (access_key) DO UPDATE SET secret_key = excluded.secret_key, source = excluded.source
            `).run(accessKey, secretKey, source, clock())

            return this.list().find((key) => key.accessKey === accessKey) as AccessKey
        },

        generate(): AccessKey {
            const accessKey = `HL${randomBytes(9).toString('hex').toUpperCase()}`
            const secretKey = randomBytes(30).toString('base64url')

            return this.save(accessKey, secretKey, 'console')
        },

        remove(accessKey: string): boolean {
            return sqlite.prepare('DELETE FROM access_keys WHERE access_key = ?').run(accessKey).changes > 0
        },

        count(): number {
            return (sqlite.prepare('SELECT count(*) AS count FROM access_keys').get() as {
                count: number
            }).count
        },
    }
}

export type KeyStore = ReturnType<typeof createKeyStore>
