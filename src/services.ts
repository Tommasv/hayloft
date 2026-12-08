import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Config } from './config.js'
import { createBlobStore } from './store/blobs.js'
import { openDatabase } from './store/database.js'
import { createKeyStore } from './store/keys.js'
import { createRequestLog } from './store/request-log.js'
import { applySeed, loadSeedFile } from './store/seed.js'
import { createStorage } from './store/storage.js'

export const DEFAULT_ACCESS_KEY = 'hayloft'

export const DEFAULT_SECRET_KEY = 'hayloft-secret'

export type ServicesOptions = Pick<Config, 'dataDir' | 'databasePath' | 'seedFile' | 'envKey'>

export const createServices = (options: ServicesOptions) => {
    const sqlite = openDatabase(options.databasePath)
    const blobs = createBlobStore(options.dataDir)
    const storage = createStorage(sqlite, blobs)
    const keys = createKeyStore(sqlite)
    const requestLog = createRequestLog(sqlite)

    const services = {
        options,
        sqlite,
        blobs,
        storage,
        keys,
        requestLog,

        seed(): void {
            if (options.seedFile !== null) {
                applySeed(storage, keys, loadSeedFile(options.seedFile))
            }

            if (options.envKey !== null) {
                keys.save(options.envKey.accessKey, options.envKey.secretKey, 'env')
            }

            if (keys.count() === 0) {
                keys.save(DEFAULT_ACCESS_KEY, DEFAULT_SECRET_KEY, 'default')
            }
        },

        async reset(): Promise<void> {
            sqlite.transaction(() => {
                for (const table of ['parts', 'uploads', 'objects', 'buckets', 'access_keys', 'requests']) {
                    sqlite.prepare(`DELETE FROM ${table}`).run()
                }
            })()
            await rm(join(options.dataDir, 'objects'), {
                recursive: true,
                force: true,
            })
            await blobs.clearTemp()
            createBlobStore(options.dataDir)
            sqlite.exec('VACUUM')
            services.seed()
            requestLog.events.emit('cleared')
            requestLog.events.emit('storage')
        },

        close(): void {
            sqlite.close()
        },
    }

    return services
}

export type Services = ReturnType<typeof createServices>
