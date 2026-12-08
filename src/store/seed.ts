import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { validateBucketName } from '../s3/names.js'
import type { KeyStore } from './keys.js'
import type { Storage } from './storage.js'

export type SeedFile = {
    keys?: Array<{
        accessKey: string
        secretKey: string
    }>
    buckets?: Array<{
        name: string
        public?: boolean
    }>
}

export class SeedError extends Error {}

const isRecord = (value: unknown): value is Record<string, unknown> => {
    return value !== null && typeof value === 'object' && ! Array.isArray(value)
}

export const parseSeed = (text: string, source: string): SeedFile => {
    const data: unknown = parse(text) ?? {}

    if (! isRecord(data)) {
        throw new SeedError(`${source}: expected a mapping with "keys" and "buckets"`)
    }

    const unknownKeys = Object.keys(data).filter((key) => key !== 'keys' && key !== 'buckets')

    if (unknownKeys.length > 0) {
        throw new SeedError(`${source}: unknown setting "${unknownKeys[0]}", expected "keys" and "buckets"`)
    }

    const keys = data.keys ?? []
    const buckets = data.buckets ?? []

    if (! Array.isArray(keys) || ! keys.every((key) => isRecord(key) && typeof key.accessKey === 'string'
        && typeof key.secretKey === 'string')) {
        throw new SeedError(`${source}: every item of "keys" needs "accessKey" and "secretKey"`)
    }

    if (! Array.isArray(buckets) || ! buckets.every((bucket) => isRecord(bucket) && typeof bucket.name === 'string'
        && (bucket.public === undefined || typeof bucket.public === 'boolean'))) {
        throw new SeedError(`${source}: every item of "buckets" needs a "name" and may have "public: true"`)
    }

    for (const bucket of buckets as Array<{
        name: string
    }>) {
        const problem = validateBucketName(bucket.name)

        if (problem !== null) {
            throw new SeedError(`${source}: bucket "${bucket.name}": ${problem}`)
        }
    }

    return {
        keys: keys as SeedFile['keys'],
        buckets: buckets as SeedFile['buckets'],
    }
}

export const applySeed = (storage: Storage, keyStore: KeyStore, seed: SeedFile): void => {
    for (const key of seed.keys ?? []) {
        keyStore.save(key.accessKey, key.secretKey, 'seed')
    }

    for (const bucket of seed.buckets ?? []) {
        storage.ensureBucket(bucket.name, bucket.public)
    }
}

export const loadSeedFile = (path: string): SeedFile => parseSeed(readFileSync(path, 'utf8'), path)
