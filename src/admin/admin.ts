import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import { createHash, timingSafeEqual } from 'node:crypto'
import { existsSync } from 'node:fs'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Credentials } from '../config.js'
import { validateBucketName, validateKey } from '../s3/names.js'
import { presignUrl } from '../s3/sigv4.js'
import type { Services } from '../services.js'
import { KeyError } from '../store/keys.js'
import type { LoggedRequest } from '../store/request-log.js'
import {
    BucketExistsError, BucketNotEmptyError, MissingBucketError, type Bucket, type StoredObject,
} from '../store/storage.js'
import { version } from '../version.js'

export type AdminOptions = {
    uiDir: string | null
    auth: Credentials | null
    publicUrl: string
    region: string
    domains: string[]
    maxObjectSize: number
}

type BucketParams = {
    Params: {
        bucket: string
    }
}

class AdminError extends Error {
    constructor(readonly status: number, message: string) {
        super(message)
    }
}

const publicPaths = new Set(['/api/health'])

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS'])

const hostWithoutDefaultPort = (host: string): string => host.toLowerCase().replace(/:(80|443)$/, '')

const firstHeader = (value: string | string[] | undefined): string | undefined => {
    return (Array.isArray(value) ? value[0] : value)?.split(',')[0].trim()
}

export const isCrossOriginWrite = (request: FastifyRequest): boolean => {
    if (safeMethods.has(request.method)) {
        return false
    }

    const site = request.headers['sec-fetch-site']

    if (site !== undefined && site !== 'same-origin' && site !== 'none') {
        return true
    }

    const origin = request.headers.origin

    if (origin === undefined) {
        return false
    }

    let originHost: string

    try {
        originHost = hostWithoutDefaultPort(new URL(origin).host)
    } catch {
        return true
    }

    return ! [request.headers.host, firstHeader(request.headers['x-forwarded-host'])]
        .filter((host): host is string => host !== undefined && host !== '')
        .some((host) => hostWithoutDefaultPort(host) === originHost)
}

const latin1ToUtf8 = (value: string): string => {
    const decoded = Buffer.from(value, 'latin1').toString('utf8')

    return decoded.includes('�') ? value : decoded
}

const withoutHeaders = (entry: LoggedRequest): Omit<LoggedRequest, 'requestHeaders' | 'responseHeaders'> => {
    const summary: Partial<LoggedRequest> = {
        ...entry,
    }
    delete summary.requestHeaders
    delete summary.responseHeaders

    return summary as Omit<LoggedRequest, 'requestHeaders' | 'responseHeaders'>
}

const encodeKey = (key: string) => key.split('/').map(encodeURIComponent).join('/')

export const createAdminApp = (services: Services, options: AdminOptions) => {
    const app = Fastify({
        logger: false,
        bodyLimit: 1024 * 1024,
    })
    const { storage } = services

    const emitStorage = () => services.requestLog.events.emit('storage')

    const requireBucket = (name: string): Bucket => {
        const bucket = storage.getBucket(name)

        if (bucket === null) {
            throw new AdminError(404, `The bucket "${name}" does not exist.`)
        }

        return bucket
    }

    const requireObject = (bucket: string, key: string | undefined): StoredObject => {
        const object = key === undefined ? null : storage.getObject(requireBucket(bucket).name, key)

        if (object === null) {
            throw new AdminError(404, 'The object does not exist.')
        }

        return object
    }

    const firstKey = () => services.keys.list()[0] ?? null

    const urlsFor = (bucket: Bucket, object: StoredObject) => {
        const path = `${options.publicUrl}/${bucket.name}/${encodeKey(object.key)}`
        const endpoint = new URL(options.publicUrl)
        const virtualHost = options.domains.some((domain) => endpoint.hostname === domain)
            ? `${endpoint.protocol}//${bucket.name}.${endpoint.host}/${encodeKey(object.key)}`
            : null

        return {
            path,
            virtualHost,
            s3: `s3://${bucket.name}/${object.key}`,
            anonymous: bucket.public || object.acl === 'public-read',
        }
    }

    const describeObject = (bucket: Bucket, object: StoredObject) => ({
        bucket: object.bucket,
        key: object.key,
        size: object.size,
        etag: object.etag,
        contentType: object.contentType,
        lastModified: object.lastModified,
        metadata: Object.fromEntries(Object.entries(object.metadata).map(([name, value]) => [name,
            latin1ToUtf8(value)])),
        headers: object.headers,
        acl: object.acl,
        storageClass: object.storageClass,
        checksum: object.checksum,
        parts: object.partSizes?.length ?? null,
        urls: urlsFor(bucket, object),
    })

    const summarize = (object: StoredObject) => ({
        key: object.key,
        size: object.size,
        contentType: object.contentType,
        lastModified: object.lastModified,
        etag: object.etag,
        acl: object.acl,
    })

    app.setErrorHandler((error, _request, reply) => {
        if (error instanceof AdminError) {
            return reply.code(error.status).send({
                error: error.message,
            })
        }

        if (error instanceof KeyError) {
            return reply.code(422).send({
                error: error.message,
            })
        }

        if (error instanceof MissingBucketError) {
            return reply.code(404).send({
                error: `The bucket "${error.message}" does not exist.`,
            })
        }

        const status = (error as {
            statusCode?: number
        }).statusCode

        if (status !== undefined && status >= 400 && status < 500) {
            return reply.code(status).send({
                error: (error as Error).message,
            })
        }

        console.error(error)

        return reply.code(500).send({
            error: 'Internal error',
        })
    })

    app.addContentTypeParser('application/octet-stream', {
        bodyLimit: options.maxObjectSize,
    }, (_request, payload, done) => done(null, payload))

    if (options.auth !== null) {
        const expected = Buffer.from(`Basic ${Buffer.from(`${options.auth.user}:${options.auth.password}`)
            .toString('base64')}`)

        app.addHook('onRequest', async (request, reply) => {
            const given = Buffer.from(request.headers.authorization ?? '')
            const valid = given.length === expected.length && timingSafeEqual(given, expected)

            if (valid || publicPaths.has(request.url.split('?')[0])) {
                return
            }

            return reply.code(401)
                .header('WWW-Authenticate', 'Basic realm="Hayloft", charset="UTF-8"')
                .send({
                    error: 'Authentication required',
                })
        })
    }

    app.addHook('onRequest', async (request, reply) => {
        if (isCrossOriginWrite(request)) {
            return reply.code(403).send({
                error: 'Cross-origin requests to the console API are not allowed.',
            })
        }
    })

    app.get('/api/health', async () => ({
        status: 'ok',
    }))

    app.get('/api/info', async () => ({
        version,
        endpoint: options.publicUrl,
        region: options.region,
        domains: options.domains,
        maxObjectSize: options.maxObjectSize,
        keys: services.keys.list(),
        totals: storage.totals(),
    }))

    app.get('/api/buckets', async () => storage.listBucketsWithStats())

    app.post<{
        Body: {
            name?: string
            public?: boolean
        }
    }>('/api/buckets', async (request, reply) => {
        const name = String(request.body?.name ?? '').trim()
        const problem = validateBucketName(name)

        if (problem !== null) {
            throw new AdminError(422, `This name cannot be used: ${problem}.`)
        }

        try {
            storage.createBucket(name, request.body?.public === true)
        } catch (error) {
            if (error instanceof BucketExistsError) {
                throw new AdminError(409, `The bucket "${name}" already exists.`)
            }

            throw error
        }

        emitStorage()

        return reply.code(201).send(storage.getBucket(name))
    })

    app.patch<BucketParams & {
        Body: {
            public?: boolean
        }
    }>('/api/buckets/:bucket', async (request) => {
        const bucket = storage.setBucketPublic(requireBucket(request.params.bucket).name, request.body?.public === true)
        emitStorage()

        return bucket
    })

    app.delete<BucketParams>('/api/buckets/:bucket', async (request, reply) => {
        const bucket = requireBucket(request.params.bucket)

        try {
            storage.deleteBucket(bucket.name, true)
        } catch (error) {
            if (error instanceof BucketNotEmptyError) {
                throw new AdminError(409, 'The bucket is not empty.')
            }

            throw error
        }

        emitStorage()

        return reply.code(204).send()
    })

    app.post<BucketParams>('/api/buckets/:bucket/empty', async (request) => {
        const result = storage.emptyBucket(requireBucket(request.params.bucket).name)
        emitStorage()

        return result
    })

    app.get<BucketParams & {
        Querystring: {
            prefix?: string
            cursor?: string
            limit?: string
        }
    }>('/api/buckets/:bucket/objects', async (request) => {
        const bucket = requireBucket(request.params.bucket)
        const prefix = request.query.prefix ?? ''
        const result = storage.list(bucket.name, {
            prefix,
            delimiter: '/',
            startAfter: request.query.cursor ?? '',
            maxKeys: Math.max(1, Math.min(Number(request.query.limit ?? '500') || 500, 1000)),
        })

        return {
            bucket,
            prefix,
            folders: result.commonPrefixes,
            objects: result.objects.map(summarize),
            nextCursor: result.isTruncated ? result.lastItem : null,
        }
    })

    app.get<BucketParams & {
        Querystring: {
            q?: string
            prefix?: string
        }
    }>('/api/buckets/:bucket/search', async (request) => {
        const bucket = requireBucket(request.params.bucket)
        const term = (request.query.q ?? '').trim()
        const limit = 500
        const objects = term === '' ? [] : storage.search(bucket.name, request.query.prefix ?? '', term, limit + 1)

        return {
            objects: objects.slice(0, limit).map(summarize),
            truncated: objects.length > limit,
        }
    })

    app.get<BucketParams & {
        Querystring: {
            key?: string
        }
    }>('/api/buckets/:bucket/object', async (request) => {
        const bucket = requireBucket(request.params.bucket)
        const object = requireObject(bucket.name, request.query.key)

        return {
            ...describeObject(bucket, object),
            requests: services.requestLog.list({
                bucket: bucket.name,
                key: object.key,
                limit: 20,
            }).map(withoutHeaders),
        }
    })

    app.patch<BucketParams & {
        Querystring: {
            key?: string
        }
        Body: {
            acl?: string
        }
    }>('/api/buckets/:bucket/object', async (request) => {
        const object = requireObject(request.params.bucket, request.query.key)
        const acl = request.body?.acl === 'public-read' ? 'public-read' : 'private'
        storage.setObjectAcl(object.bucket, object.key, acl)
        emitStorage()

        return describeObject(requireBucket(object.bucket), requireObject(object.bucket, object.key))
    })

    app.get<BucketParams & {
        Querystring: {
            key?: string
            inline?: string
        }
    }>('/api/buckets/:bucket/download', async (request, reply) => {
        const object = requireObject(request.params.bucket, request.query.key)
        const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '')
        const fileName = object.key.split('/').pop() || 'download'
        let start = 0
        let end = object.size - 1

        if (range !== null && object.size > 0) {
            start = Math.min(Number(range[1]), object.size - 1)
            end = range[2] === '' ? object.size - 1 : Math.min(Number(range[2]), object.size - 1)
            reply.code(206).header('Content-Range', `bytes ${start}-${end}/${object.size}`)
        }

        reply
            .header('Content-Type', object.contentType)
            .header('Content-Length', object.size === 0 ? 0 : end - start + 1)
            .header('Accept-Ranges', 'bytes')
            .header('X-Content-Type-Options', 'nosniff')
            .header('Cache-Control', 'no-store')
            .header('Content-Disposition', `${request.query.inline === '1' ? 'inline' : 'attachment'}; `
                + `filename*=UTF-8''${encodeURIComponent(fileName)}`)

        if (object.contentType.split(';')[0].trim().toLowerCase() !== 'application/pdf') {
            reply.header('Content-Security-Policy', 'sandbox')
        }

        if (object.size === 0) {
            return reply.send('')
        }

        return reply.send(services.blobs.read(object.blob, {
            start,
            end,
        }))
    })

    app.put<BucketParams & {
        Querystring: {
            key?: string
        }
        Body: Readable
    }>('/api/buckets/:bucket/upload', async (request, reply) => {
        const bucket = requireBucket(request.params.bucket)
        const key = request.query.key ?? ''
        const problem = validateKey(key)

        if (problem !== null) {
            throw new AdminError(422, `This key cannot be used: ${problem}.`)
        }

        const contentType = String(request.headers['x-content-type'] ?? '') || 'application/octet-stream'
        const temp = services.blobs.createTemp()
        const md5 = createHash('md5')
        let size = 0

        request.body.on('data', (chunk: Buffer) => {
            md5.update(chunk)
            size += chunk.length
        })

        try {
            await pipeline(request.body, temp.stream)
        } catch (error) {
            await services.blobs.discardTemp(temp.path)
            throw error
        }

        const blob = await services.blobs.commit(temp.path)
        const object = storage.writeObject({
            bucket: bucket.name,
            key,
            size,
            etag: `"${md5.digest('hex')}"`,
            contentType,
            metadata: {},
            headers: {},
            acl: 'private',
            storageClass: 'STANDARD',
            checksum: null,
            blob,
        })
        emitStorage()

        return reply.code(201).send(summarize(object))
    })

    app.post<BucketParams & {
        Body: {
            prefix?: string
        }
    }>('/api/buckets/:bucket/folders', async (request, reply) => {
        const bucket = requireBucket(request.params.bucket)
        const prefix = String(request.body?.prefix ?? '').replace(/^\/+/, '')

        if (! prefix.endsWith('/') || validateKey(prefix) !== null || prefix.includes('//')) {
            throw new AdminError(422, 'A folder name cannot be empty or contain two slashes in a row.')
        }

        const temp = services.blobs.createTemp()
        await new Promise<void>((resolve, reject) => temp.stream.end(() => resolve()).once('error', reject))
        const blob = await services.blobs.commit(temp.path)
        storage.writeObject({
            bucket: bucket.name,
            key: prefix,
            size: 0,
            etag: '"d41d8cd98f00b204e9800998ecf8427e"',
            contentType: 'application/x-directory',
            metadata: {},
            headers: {},
            acl: 'private',
            storageClass: 'STANDARD',
            checksum: null,
            blob,
        })
        emitStorage()

        return reply.code(201).send({
            prefix,
        })
    })

    app.post<BucketParams & {
        Body: {
            keys?: string[]
            prefixes?: string[]
        }
    }>('/api/buckets/:bucket/delete', async (request) => {
        const bucket = requireBucket(request.params.bucket)
        let deleted = 0

        for (const key of request.body?.keys ?? []) {
            deleted += storage.deleteObject(bucket.name, String(key)) ? 1 : 0
        }

        for (const prefix of request.body?.prefixes ?? []) {
            if (typeof prefix === 'string' && prefix !== '') {
                deleted += storage.deletePrefix(bucket.name, prefix)
            }
        }

        emitStorage()

        return {
            deleted,
        }
    })

    app.post<{
        Body: {
            bucket?: string
            key?: string
            method?: string
            expiresIn?: number
        }
    }>('/api/presign', async (request) => {
        const object = requireObject(String(request.body?.bucket ?? ''), request.body?.key)
        const key = firstKey()
        const expiresIn = Math.round(Number(request.body?.expiresIn ?? 3600))

        if (key === null) {
            throw new AdminError(409, 'There is no access key to sign with.')
        }

        if (! Number.isFinite(expiresIn) || expiresIn < 1 || expiresIn > 604800) {
            throw new AdminError(422, 'The expiry must be between 1 second and 7 days.')
        }

        const method = request.body?.method === 'PUT' ? 'PUT' : 'GET'

        return {
            method,
            accessKey: key.accessKey,
            expiresIn,
            expiresAt: Date.now() + expiresIn * 1000,
            url: presignUrl({
                method,
                endpoint: options.publicUrl,
                path: `/${object.bucket}/${object.key}`,
                accessKey: key.accessKey,
                secret: key.secretKey,
                region: options.region,
                expiresIn,
            }),
        }
    })

    app.get('/api/keys', async () => services.keys.list())

    app.post<{
        Body: {
            accessKey?: string
            secretKey?: string
        }
    }>('/api/keys', async (request, reply) => {
        const accessKey = String(request.body?.accessKey ?? '').trim()
        const secretKey = String(request.body?.secretKey ?? '').trim()
        const key = accessKey === '' && secretKey === ''
            ? services.keys.generate()
            : services.keys.save(accessKey, secretKey, 'console')

        return reply.code(201).send(key)
    })

    app.delete<{
        Params: {
            accessKey: string
        }
    }>('/api/keys/:accessKey', async (request, reply) => {
        if (services.keys.count() <= 1) {
            throw new AdminError(409, 'The last access key cannot be removed.')
        }

        if (! services.keys.remove(request.params.accessKey)) {
            throw new AdminError(404, 'The access key does not exist.')
        }

        return reply.code(204).send()
    })

    app.get<{
        Querystring: {
            bucket?: string
            operation?: string
            method?: string
            status?: string
            key?: string
            before?: string
            limit?: string
        }
    }>('/api/requests', async (request) => {
        const optional = (value: string | undefined) => value === undefined || value === '' ? undefined : value
        const before = optional(request.query.before)
        const limit = optional(request.query.limit)

        return services.requestLog.list({
            bucket: optional(request.query.bucket),
            operation: optional(request.query.operation),
            method: optional(request.query.method),
            status: optional(request.query.status),
            key: optional(request.query.key),
            before: before === undefined ? undefined : Number(before),
            limit: limit === undefined ? undefined : Number(limit),
        })
    })

    app.get('/api/requests/operations', async () => services.requestLog.operations())

    app.get<{
        Params: {
            id: string
        }
    }>('/api/requests/:id', async (request) => {
        const entry = services.requestLog.get(Number(request.params.id))

        if (entry === null) {
            throw new AdminError(404, 'The request is no longer in the log.')
        }

        return entry
    })

    app.delete('/api/requests', async (_request, reply) => {
        services.requestLog.clear()

        return reply.code(204).send()
    })

    app.get('/api/events', (request, reply) => {
        reply.hijack()
        reply.raw.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
        })
        reply.raw.write(': connected\n\n')

        const onRequest = (entry: LoggedRequest) => {
            reply.raw.write(`event: request\ndata: ${JSON.stringify(withoutHeaders(entry))}\n\n`)
        }

        const onCleared = () => reply.raw.write('event: cleared\ndata: {}\n\n')
        const onStorage = () => reply.raw.write('event: storage\ndata: {}\n\n')
        const keepAlive = setInterval(() => reply.raw.write(': ping\n\n'), 15000)

        services.requestLog.events.on('request', onRequest)
        services.requestLog.events.on('cleared', onCleared)
        services.requestLog.events.on('storage', onStorage)
        request.raw.on('close', () => {
            clearInterval(keepAlive)
            services.requestLog.events.off('request', onRequest)
            services.requestLog.events.off('cleared', onCleared)
            services.requestLog.events.off('storage', onStorage)
        })
    })

    app.post('/api/reset', async () => {
        await services.reset()

        return {
            status: 'ok',
        }
    })

    if (options.uiDir !== null && existsSync(options.uiDir)) {
        app.register(fastifyStatic, {
            root: options.uiDir,
        })
        app.setNotFoundHandler((request, reply: FastifyReply) => {
            if (request.url.startsWith('/api/')) {
                return reply.code(404).send({
                    error: 'Not found',
                })
            }

            return reply.sendFile('index.html')
        })
    }

    return app
}
