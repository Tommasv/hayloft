#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { loadConfig } from '../config.js'
import { validateBucketName } from '../s3/names.js'
import { createServices } from '../services.js'
import { BucketExistsError, MissingBucketError } from '../store/storage.js'

const usage = `Usage: hayloft <command> [options]

Buckets
  bucket:list
  bucket:create <name> [--public]
  bucket:public <name> [--off]     make a bucket readable without a key, or private again
  bucket:empty <name>              delete every object and unfinished upload in the bucket
  bucket:delete <name>             delete the bucket with everything in it

Access keys
  key:list
  key:create [<access key> <secret key>]   random keys when none are given
  key:delete <access key>

Other
  requests [--limit 20]            the newest requests to the S3 API
  requests:clear
  reset                            delete everything, then apply the seed file again
`

const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
        public: {
            type: 'boolean',
        },
        off: {
            type: 'boolean',
        },
        limit: {
            type: 'string',
        },
        help: {
            type: 'boolean',
            short: 'h',
        },
    },
})

const [command, ...args] = positionals

const fail = (message: string): never => {
    console.error(message)
    process.exit(1)
}

const formatSize = (bytes: number): string => {
    const units = ['B', 'KB', 'MB', 'GB', 'TB']
    let value = bytes
    let unit = 0

    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024
        unit++
    }

    return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`
}

if (command === undefined || values.help === true || command === 'help') {
    console.log(usage)
    process.exit(command === undefined && values.help !== true ? 1 : 0)
}

const config = loadConfig()
const services = createServices(config)
const { storage, keys } = services

const argument = (index: number, name: string): string => args[index] ?? fail(`Missing ${name}.\n\n${usage}`)

try {
    switch (command) {
        case 'bucket:list':
            for (const bucket of storage.listBucketsWithStats()) {
                console.log(`${bucket.name}\t${bucket.objects} objects\t${formatSize(bucket.size)}`
                    + `${bucket.public ? '\tpublic' : ''}`)
            }

            break
        case 'bucket:create': {
            const name = argument(0, 'bucket name')
            const problem = validateBucketName(name)

            if (problem !== null) {
                fail(`The name "${name}" cannot be used: ${problem}.`)
            }

            storage.createBucket(name, values.public === true)
            console.log(`Created ${name}${values.public === true ? ' (public)' : ''}.`)
            break
        }

        case 'bucket:public': {
            const bucket = storage.setBucketPublic(argument(0, 'bucket name'), values.off !== true)
            console.log(`${bucket.name} is ${bucket.public ? 'public' : 'private'}.`)
            break
        }

        case 'bucket:empty': {
            const result = storage.emptyBucket(argument(0, 'bucket name'))
            console.log(`Deleted ${result.objects} objects and ${result.uploads} unfinished uploads.`)
            break
        }

        case 'bucket:delete':
            storage.deleteBucket(argument(0, 'bucket name'), true)
            console.log('Deleted.')
            break
        case 'key:list':
            for (const key of keys.list()) {
                console.log(`${key.accessKey}\t${key.secretKey}\t${key.source}`)
            }

            break
        case 'key:create': {
            const key = args.length === 0
                ? keys.generate()
                : keys.save(argument(0, 'access key'), argument(1, 'secret key'), 'console')
            console.log(`Access key  ${key.accessKey}\nSecret key  ${key.secretKey}`)
            break
        }

        case 'key:delete':
            if (keys.count() <= 1) {
                fail('The last access key cannot be removed.')
            }

            if (! keys.remove(argument(0, 'access key'))) {
                fail('The access key does not exist.')
            }

            console.log('Deleted.')
            break
        case 'requests':
            for (const entry of services.requestLog.list({
                limit: Number(values.limit ?? '20') || 20,
            }).reverse()) {
                console.log([new Date(entry.time).toISOString(), entry.status, entry.operation,
                    `${entry.bucket ?? ''}${entry.key === null ? '' : `/${entry.key}`}`,
                    entry.errorCode ?? ''].join('\t'))
            }

            break
        case 'requests:clear':
            console.log(`Deleted ${services.requestLog.clear()} requests.`)
            break
        case 'reset':
            await services.reset()
            console.log('Deleted everything and applied the seed file again.')
            break
        default:
            fail(`Unknown command "${command}".\n\n${usage}`)
    }
} catch (error) {
    if (error instanceof MissingBucketError) {
        fail(`The bucket "${error.message}" does not exist.`)
    }

    if (error instanceof BucketExistsError) {
        fail(`The bucket "${error.message}" already exists.`)
    }

    throw error
} finally {
    services.close()
}
