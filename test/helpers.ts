import { S3Client } from '@aws-sdk/client-s3'
import { mkdtempSync, rmSync } from 'node:fs'
import { Agent } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHayloft, type Hayloft } from '../src/app.js'
import { applySeed } from '../src/store/seed.js'

export const credentials = {
    accessKeyId: 'test-access',
    secretAccessKey: 'test-secret-key',
}

export type TestHayloft = {
    hayloft: Hayloft
    endpoint: string
    port: number
    client(options?: {
        virtualHost?: boolean
        secret?: string
        accessKey?: string
        region?: string
    }): S3Client
    close(): Promise<void>
}

export const startHayloft = async (): Promise<TestHayloft> => {
    const dataDir = mkdtempSync(join(tmpdir(), 'hayloft-test-'))
    const hayloft = createHayloft({
        dataDir,
        databasePath: join(dataDir, 'hayloft.sqlite'),
        seedFile: null,
        envKey: null,
        region: 'us-east-1',
        domains: ['localhost'],
        corsOrigins: ['*'],
        maxObjectSize: 64 * 1024 * 1024,
        publicUrl: 'http://localhost:9000',
        consoleAuth: null,
        uiDir: null,
    })
    applySeed(hayloft.services.storage, hayloft.services.keys, {
        keys: [
            {
                accessKey: credentials.accessKeyId,
                secretKey: credentials.secretAccessKey,
            },
        ],
    })
    await new Promise<void>((resolve) => hayloft.s3.listen(0, '127.0.0.1', resolve))
    const port = (hayloft.s3.address() as AddressInfo).port
    await hayloft.admin.ready()

    const endpoint = `http://localhost:${port}`
    const agent = new Agent({
        keepAlive: true,
        lookup: (_hostname, options, callback) => {
            if ((options as {
                all?: boolean
            }).all === true) {
                (callback as unknown as (error: null, addresses: Array<{
                    address: string
                    family: number
                }>) => void)(null, [{
                    address: '127.0.0.1',
                    family: 4,
                }])

                return
            }

            callback(null, '127.0.0.1', 4)
        },
    })
    const clients: S3Client[] = []

    return {
        hayloft,
        endpoint,
        port,
        client(options = {}) {
            const client = new S3Client({
                endpoint,
                region: options.region ?? 'us-east-1',
                forcePathStyle: options.virtualHost !== true,
                credentials: {
                    accessKeyId: options.accessKey ?? credentials.accessKeyId,
                    secretAccessKey: options.secret ?? credentials.secretAccessKey,
                },
                requestHandler: {
                    httpAgent: agent,
                },
            })
            clients.push(client)

            return client
        },
        async close() {
            for (const client of clients) {
                client.destroy()
            }

            agent.destroy()
            hayloft.s3.closeAllConnections()
            await new Promise((resolve) => hayloft.s3.close(resolve))
            await hayloft.admin.close()
            hayloft.services.close()
            rmSync(dataDir, {
                recursive: true,
                force: true,
            })
        },
    }
}
