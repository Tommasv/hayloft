import { createServer, type Server } from 'node:http'
import { createAdminApp } from './admin/admin.js'
import type { Config } from './config.js'
import { createS3Handler } from './s3/server.js'
import { createServices } from './services.js'

export type HayloftOptions = Pick<Config, 'dataDir' | 'databasePath' | 'seedFile' | 'envKey' | 'region' | 'domains'
    | 'corsOrigins' | 'maxObjectSize' | 'publicUrl' | 'consoleAuth'> & {
        uiDir: string | null
    }

export const createHayloft = (options: HayloftOptions) => {
    const services = createServices(options)
    services.seed()

    const s3Handler = createS3Handler(services, {
        region: options.region,
        domains: options.domains,
        corsOrigins: options.corsOrigins,
        maxObjectSize: options.maxObjectSize,
        publicUrl: options.publicUrl,
    })
    const s3: Server = createServer({
        requestTimeout: 0,
        keepAliveTimeout: 65000,
    }, s3Handler)

    return {
        services,
        s3,
        s3Handler,
        admin: createAdminApp(services, {
            uiDir: options.uiDir,
            auth: options.consoleAuth,
            publicUrl: options.publicUrl,
            region: options.region,
            domains: options.domains,
            maxObjectSize: options.maxObjectSize,
        }),
    }
}

export type Hayloft = ReturnType<typeof createHayloft>

export const hayloftOptionsFrom = (config: Config, uiDir: string | null): HayloftOptions => ({
    dataDir: config.dataDir,
    databasePath: config.databasePath,
    seedFile: config.seedFile,
    envKey: config.envKey,
    region: config.region,
    domains: config.domains,
    corsOrigins: config.corsOrigins,
    maxObjectSize: config.maxObjectSize,
    publicUrl: config.publicUrl,
    consoleAuth: config.consoleAuth,
    uiDir,
})
