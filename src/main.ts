import { once } from 'node:events'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHayloft, hayloftOptionsFrom } from './app.js'
import { loadConfig } from './config.js'
import { version } from './version.js'

const config = loadConfig()
const uiDir = resolve(dirname(fileURLToPath(import.meta.url)), '../ui')
const hayloft = createHayloft(hayloftOptionsFrom(config, uiDir))

await hayloft.services.blobs.clearTemp()
hayloft.s3.listen(config.s3Port, config.hostname)
await once(hayloft.s3, 'listening')
await hayloft.admin.listen({
    port: config.consolePort,
    host: config.hostname,
})

const displayHost = config.hostname === '0.0.0.0' || config.hostname === '127.0.0.1' ? 'localhost' : config.hostname
const keys = hayloft.services.keys.list()
const buckets = hayloft.services.storage.listBuckets()

console.log([
    `Hayloft ${version} is running.`,
    `  S3 API        ${config.publicUrl} (listening on ${config.hostname}:${config.s3Port})`,
    `  Console       http://${displayHost}:${config.consolePort}`,
    `  Region        ${config.region}`,
    `  Access keys   ${keys.map((key) => `${key.accessKey} (${key.source})`).join(', ')}`,
    `  Buckets       ${buckets.map((bucket) => bucket.name + (bucket.public ? ' (public)' : '')).join(', ')
        || '(none)'}`,
    `  Console login ${config.consoleAuth === null ? 'none, set HAYLOFT_CONSOLE_AUTH on a shared server' : 'required'}`,
].join('\n'))

const shutdown = async () => {
    await Promise.all([
        hayloft.admin.close(),
        new Promise((done) => {
            hayloft.s3.close(done)
            hayloft.s3.closeIdleConnections()
        }),
    ])
    hayloft.services.close()
    process.exit(0)
}

process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
