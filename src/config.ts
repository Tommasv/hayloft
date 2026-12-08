import { existsSync } from 'node:fs'

export type Credentials = {
    user: string
    password: string
}

export type Config = {
    dataDir: string
    databasePath: string
    seedFile: string | null
    hostname: string
    s3Port: number
    consolePort: number
    publicUrl: string
    region: string
    domains: string[]
    corsOrigins: string[]
    maxObjectSize: number
    envKey: {
        accessKey: string
        secretKey: string
    } | null
    consoleAuth: Credentials | null
}

type Env = Record<string, string | undefined>

const stringFromEnv = (env: Env, name: string, fallback: string): string => {
    const value = env[name]

    return value === undefined || value === '' ? fallback : value
}

const integerFromEnv = (env: Env, name: string, fallback: number, min: number, max: number): number => {
    const value = env[name]

    if (value === undefined || value === '') {
        return fallback
    }

    const parsed = Number(value)

    if (! /^\d+$/.test(value) || ! Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
        throw new Error(`${name} must be a whole number from ${min} to ${max}, got "${value}"`)
    }

    return parsed
}

const portFromEnv = (env: Env, name: string, fallback: number): number => integerFromEnv(env, name, fallback, 1, 65535)

const listFromEnv = (env: Env, name: string, fallback: string[]): string[] => {
    const value = env[name]

    if (value === undefined || value.trim() === '') {
        return fallback
    }

    return value.split(',').map((item) => item.trim()).filter((item) => item !== '')
}

export const parseCredentials = (value: string | undefined, name: string): Credentials | null => {
    if (value === undefined || value === '') {
        return null
    }

    const separator = value.indexOf(':')

    if (separator < 1 || separator === value.length - 1) {
        throw new Error(`${name} must look like user:password`)
    }

    return {
        user: value.slice(0, separator),
        password: value.slice(separator + 1),
    }
}

const envKeyFrom = (env: Env): Config['envKey'] => {
    const accessKey = env.HAYLOFT_ACCESS_KEY || env.MINIO_ROOT_USER || env.MINIO_ACCESS_KEY || ''
    const secretKey = env.HAYLOFT_SECRET_KEY || env.MINIO_ROOT_PASSWORD || env.MINIO_SECRET_KEY || ''

    if (accessKey === '' && secretKey === '') {
        return null
    }

    if (accessKey === '' || secretKey === '') {
        throw new Error('Set both HAYLOFT_ACCESS_KEY and HAYLOFT_SECRET_KEY, or neither')
    }

    return {
        accessKey,
        secretKey,
    }
}

export const loadConfig = (env: Env = process.env): Config => {
    const dataDir = stringFromEnv(env, 'HAYLOFT_DATA_DIR', './data')
    const seedFile = stringFromEnv(env, 'HAYLOFT_SEED_FILE', './seed.yaml')
    const s3Port = portFromEnv(env, 'HAYLOFT_S3_PORT', 9000)
    const consolePort = portFromEnv(env, 'HAYLOFT_CONSOLE_PORT', 9001)
    const publishedS3Port = portFromEnv(env, 'HAYLOFT_PUBLISHED_S3_PORT', s3Port)
    const publicUrl = stringFromEnv(env, 'HAYLOFT_PUBLIC_URL', `http://localhost:${publishedS3Port}`)
        .replace(/\/+$/, '')

    if (s3Port === consolePort) {
        throw new Error('HAYLOFT_S3_PORT and HAYLOFT_CONSOLE_PORT must differ')
    }

    try {
        new URL(publicUrl)
    } catch {
        throw new Error(`HAYLOFT_PUBLIC_URL must be an absolute URL, got "${publicUrl}"`)
    }

    return {
        dataDir,
        databasePath: stringFromEnv(env, 'HAYLOFT_DATABASE', `${dataDir}/hayloft.sqlite`),
        seedFile: existsSync(seedFile) ? seedFile : null,
        hostname: stringFromEnv(env, 'HAYLOFT_LISTEN_HOST', '127.0.0.1'),
        s3Port,
        consolePort,
        publicUrl,
        region: stringFromEnv(env, 'HAYLOFT_REGION', 'us-east-1'),
        domains: listFromEnv(env, 'HAYLOFT_DOMAINS', ['localhost']).map((domain) => domain.toLowerCase()),
        corsOrigins: listFromEnv(env, 'HAYLOFT_CORS_ORIGINS', ['*']),
        maxObjectSize: integerFromEnv(env, 'HAYLOFT_MAX_OBJECT_SIZE', 5 * 1024 ** 3, 1, Number.MAX_SAFE_INTEGER),
        envKey: envKeyFrom(env),
        consoleAuth: parseCredentials(env.HAYLOFT_CONSOLE_AUTH, 'HAYLOFT_CONSOLE_AUTH'),
    }
}
