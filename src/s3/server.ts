import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Services } from '../services.js'
import type { AuthKind } from '../store/request-log.js'
import { header, sendEmpty, type Context, type S3Options } from './context.js'
import { errors, S3Error } from './errors.js'
import {
    createBucket, deleteBucket, deleteObjects, getBucketAcl, getBucketLocation, getBucketVersioning,
    getMissingConfiguration, headBucket, listBuckets, listObjects, putBucketAcl,
} from './handlers/bucket.js'
import {
    abortMultipartUpload, completeMultipartUpload, createMultipartUpload, listMultipartUploads, listParts, uploadPart,
} from './handlers/multipart.js'
import {
    deleteObject, findReadableObject, getObject, getObjectAcl, getObjectTagging, putObject, putObjectAcl,
} from './handlers/object.js'
import { authenticate, parseQuery } from './sigv4.js'
import { renderErrorXml } from './xml.js'

const maskedHeaders = new Set(['x-amz-security-token', 'cookie'])

const safeDecode = (value: string): string => {
    try {
        return decodeURIComponent(value)
    } catch {
        throw errors.invalidRequest('The request path is not valid URL encoding.')
    }
}

const locate = (req: IncomingMessage, rawPath: string, domains: string[]) => {
    const host = (req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '')

    for (const domain of domains) {
        if (host.endsWith(`.${domain}`)) {
            const bucket = host.slice(0, -(domain.length + 1))
            const key = rawPath.length > 1 ? safeDecode(rawPath.slice(1)) : null

            return {
                bucket,
                key,
                virtualHost: true,
            }
        }
    }

    const trimmed = rawPath.replace(/^\//, '')

    if (trimmed === '') {
        return {
            bucket: null,
            key: null,
            virtualHost: false,
        }
    }

    const separator = trimmed.indexOf('/')

    if (separator === -1) {
        return {
            bucket: safeDecode(trimmed),
            key: null,
            virtualHost: false,
        }
    }

    const key = trimmed.slice(separator + 1)

    return {
        bucket: safeDecode(trimmed.slice(0, separator)),
        key: key === '' ? null : safeDecode(key),
        virtualHost: false,
    }
}

const maskAuthorization = (value: string): string => value.replace(/Signature=[0-9a-fA-F]+/, 'Signature=…')

const loggedHeaders = (headers: Record<string, unknown>): Record<string, string> => {
    const result: Record<string, string> = {}

    for (const [name, value] of Object.entries(headers)) {
        if (value === undefined) {
            continue
        }

        const text = Array.isArray(value) ? value.join(', ') : String(value)

        if (name === 'authorization') {
            result[name] = maskAuthorization(text)
        } else {
            result[name] = maskedHeaders.has(name) ? '…' : text
        }
    }

    return result
}

const corsOriginFor = (origin: string | undefined, allowed: string[]): string | null => {
    if (origin === undefined) {
        return null
    }

    if (allowed.includes('*')) {
        return origin
    }

    return allowed.includes(origin) ? origin : null
}

const exposedHeaders = ['ETag', 'Content-Length', 'Content-Range', 'Content-Type', 'Last-Modified', 'Accept-Ranges',
    'x-amz-request-id', 'x-amz-id-2', 'x-amz-version-id', 'x-amz-checksum-crc32', 'x-amz-checksum-crc32c',
    'x-amz-checksum-crc64nvme', 'x-amz-checksum-sha1', 'x-amz-checksum-sha256', 'x-amz-mp-parts-count',
    'x-amz-meta-*', 'x-amz-delete-marker', 'x-amz-server-side-encryption']

const allowAnonymous = (ctx: Context): boolean => {
    if ((ctx.method !== 'GET' && ctx.method !== 'HEAD') || ctx.bucket === null || ctx.key === null
        || ctx.query.size > 0 && [...ctx.query.keys()].some((name) => ! name.startsWith('response-')
            && name !== 'partNumber')) {
        return false
    }

    const bucket = ctx.services.storage.getBucket(ctx.bucket)

    if (bucket === null) {
        return false
    }

    if (bucket.public) {
        return true
    }

    return ctx.services.storage.getObject(ctx.bucket, ctx.key)?.acl === 'public-read'
}

const route = async (ctx: Context): Promise<void> => {
    const { method, query } = ctx
    const has = (name: string) => query.has(name)

    if (ctx.bucket === null) {
        if (method === 'GET') {
            listBuckets(ctx)

            return
        }

        throw errors.methodNotAllowed()
    }

    if (ctx.key === null) {
        if (has('acl')) {
            if (method === 'GET') {
                getBucketAcl(ctx)

                return
            }

            if (method === 'PUT') {
                await putBucketAcl(ctx)

                return
            }
        }

        if (method === 'GET' && has('location')) {
            getBucketLocation(ctx)

            return
        }

        if (method === 'GET' && has('versioning')) {
            getBucketVersioning(ctx)

            return
        }

        if (method === 'GET' && has('uploads')) {
            listMultipartUploads(ctx)

            return
        }

        if (method === 'POST' && has('delete')) {
            await deleteObjects(ctx)

            return
        }

        const subresource = [...query.keys()].find((name) => ['cors', 'policy', 'lifecycle', 'encryption', 'tagging',
            'website', 'object-lock', 'replication', 'notification', 'logging', 'accelerate', 'requestPayment',
            'ownershipControls', 'publicAccessBlock', 'policyStatus', 'analytics', 'metrics', 'inventory',
            'intelligent-tiering', 'versions'].includes(name))

        if (subresource !== undefined) {
            if (method === 'GET' && getMissingConfiguration(ctx, subresource)) {
                return
            }

            ctx.operation = `${method} ?${subresource}`
            throw errors.notImplemented(`The bucket subresource "${subresource}"`)
        }

        switch (method) {
            case 'GET':
                listObjects(ctx, query.get('list-type') === '2' ? 2 : 1)

                return
            case 'HEAD':
                headBucket(ctx)

                return
            case 'PUT':
                await createBucket(ctx)

                return
            case 'DELETE':
                deleteBucket(ctx)

                return
        }

        throw errors.methodNotAllowed()
    }

    if (has('acl')) {
        if (method === 'GET') {
            getObjectAcl(ctx)

            return
        }

        if (method === 'PUT') {
            await putObjectAcl(ctx)

            return
        }
    }

    if (has('tagging')) {
        if (method === 'GET') {
            getObjectTagging(ctx)

            return
        }

        ctx.operation = `${method === 'PUT' ? 'Put' : 'Delete'}ObjectTagging`
        throw errors.notImplemented('Object tagging')
    }

    if (has('uploads') && method === 'POST') {
        await createMultipartUpload(ctx)

        return
    }

    if (has('uploadId')) {
        switch (method) {
            case 'PUT':
                await uploadPart(ctx)

                return
            case 'POST':
                await completeMultipartUpload(ctx)

                return
            case 'DELETE':
                abortMultipartUpload(ctx)

                return
            case 'GET':
                listParts(ctx)

                return
        }
    }

    const unsupported = [...query.keys()].find((name) => ['retention', 'legal-hold', 'torrent', 'restore', 'select',
        'attributes', 'versionId'].includes(name))

    if (unsupported !== undefined) {
        ctx.operation = `${method} ?${unsupported}`
        throw errors.notImplemented(`The object subresource "${unsupported}"`)
    }

    switch (method) {
        case 'GET':
        case 'HEAD':
            await getObject(ctx, findReadableObject(ctx))

            return
        case 'PUT':
            await putObject(ctx)

            return
        case 'DELETE':
            deleteObject(ctx)

            return
        case 'POST':
            ctx.operation = 'PostObject'
            throw errors.notImplemented('Browser-based uploads with POST policies')
    }

    throw errors.methodNotAllowed()
}

const guessOperation = (ctx: Context): string => {
    if (ctx.bucket === null) {
        return 'ListBuckets'
    }

    const objectOps: Record<string, string> = {
        GET: 'GetObject',
        HEAD: 'HeadObject',
        PUT: 'PutObject',
        DELETE: 'DeleteObject',
        POST: 'PostObject',
    }
    const bucketOps: Record<string, string> = {
        GET: ctx.query.get('list-type') === '2' ? 'ListObjectsV2' : 'ListObjects',
        HEAD: 'HeadBucket',
        PUT: 'CreateBucket',
        DELETE: 'DeleteBucket',
        POST: ctx.query.has('delete') ? 'DeleteObjects' : 'PostBucket',
    }

    if (ctx.query.has('uploadId')) {
        return ctx.method === 'PUT' ? 'UploadPart' : ctx.method === 'POST' ? 'CompleteMultipartUpload'
            : ctx.method === 'DELETE' ? 'AbortMultipartUpload' : 'ListParts'
    }

    if (ctx.query.has('uploads') && ctx.method === 'POST') {
        return 'CreateMultipartUpload'
    }

    return (ctx.key === null ? bucketOps : objectOps)[ctx.method] ?? ctx.method
}

const sendError = (ctx: Context, error: S3Error): void => {
    const { res, req } = ctx

    if (res.headersSent) {
        res.destroy()

        return
    }

    for (const name of res.getHeaderNames()) {
        if (! ['x-amz-request-id', 'x-amz-id-2', 'server', 'access-control-allow-origin',
            'access-control-expose-headers', 'vary'].includes(name)) {
            res.removeHeader(name)
        }
    }

    const resource = ctx.rawPath
    const body = Buffer.from(renderErrorXml({
        Code: error.code,
        Message: error.message,
        ...error.extra,
        Resource: resource,
        RequestId: ctx.requestId,
    }))

    if (! req.complete) {
        const length = Number(req.headers['content-length'] ?? 'NaN')

        if (Number.isFinite(length) && length <= 16 * 1024 * 1024) {
            req.resume()
        } else {
            res.setHeader('Connection', 'close')
            res.once('finish', () => req.socket.destroySoon())
        }
    }

    res.statusCode = error.status

    if (ctx.method === 'HEAD') {
        res.end()

        return
    }

    res.setHeader('Content-Type', 'application/xml')
    res.setHeader('Content-Length', body.length)
    ctx.bytesOut += body.length
    res.end(body)
}

export const createS3Handler = (services: Services, options: S3Options) => {
    return (req: IncomingMessage, res: ServerResponse): void => {
        const started = performance.now()
        const time = Date.now()
        const url = req.url ?? '/'
        const queryStart = url.indexOf('?')
        const rawPath = queryStart === -1 ? url : url.slice(0, queryStart)
        const rawQuery = queryStart === -1 ? '' : url.slice(queryStart + 1)
        const requestId = randomBytes(8).toString('hex').toUpperCase()
        const query = new Map<string, string>()

        for (const [name, value] of parseQuery(rawQuery)) {
            if (! query.has(name)) {
                query.set(name, value)
            }
        }

        const ctx: Context = {
            req,
            res,
            services,
            options,
            requestId,
            method: (req.method ?? 'GET').toUpperCase(),
            rawPath,
            rawQuery,
            query,
            bucket: null,
            key: null,
            virtualHost: false,
            auth: null,
            operation: '',
            bytesIn: 0,
            bytesOut: 0,
            details: {},
        }
        let authKind: AuthKind = 'anonymous'
        let failure: S3Error | null = null

        res.setHeader('x-amz-request-id', requestId)
        res.setHeader('x-amz-id-2', randomBytes(24).toString('base64'))
        res.setHeader('Server', 'Hayloft')

        const corsOrigin = corsOriginFor(req.headers.origin, options.corsOrigins)

        if (corsOrigin !== null) {
            res.setHeader('Access-Control-Allow-Origin', corsOrigin)
            res.setHeader('Access-Control-Expose-Headers', exposedHeaders.join(', '))
            res.setHeader('Vary', 'Origin')
        }

        res.once('close', () => {
            if (! services.sqlite.open) {
                return
            }

            const masked = rawQuery === ''
                ? ''
                : `?${rawQuery.replace(/X-Amz-Signature=[0-9a-fA-F]+/, 'X-Amz-Signature=…')}`

            services.requestLog.record({
                time,
                method: ctx.method,
                operation: ctx.operation === '' ? guessOperation(ctx) : ctx.operation,
                bucket: ctx.bucket,
                key: ctx.key,
                url: `${rawPath}${masked}`,
                status: res.writableFinished ? res.statusCode : failure?.status ?? 499,
                errorCode: failure?.code ?? (res.writableFinished ? null : 'ClientClosedRequest'),
                errorMessage: failure?.message ?? null,
                bytesIn: ctx.bytesIn,
                bytesOut: ctx.bytesOut,
                durationMs: Math.round(performance.now() - started),
                accessKey: ctx.auth?.accessKey ?? null,
                auth: authKind,
                remoteAddress: req.socket.remoteAddress ?? null,
                userAgent: req.headers['user-agent'] ?? null,
                requestHeaders: loggedHeaders(req.headers),
                responseHeaders: loggedHeaders(res.getHeaders()),
                details: Object.keys(ctx.details).length === 0 ? null : ctx.details,
            })
        })

        const run = async () => {
            try {
                Object.assign(ctx, locate(req, rawPath, options.domains))

                if (ctx.method === 'OPTIONS') {
                    ctx.operation = 'CorsPreflight'

                    if (corsOrigin === null) {
                        throw errors.accessDenied('CORSResponse: This CORS request is not allowed.')
                    }

                    res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, POST, DELETE, HEAD')
                    res.setHeader('Access-Control-Allow-Headers', header(ctx, 'access-control-request-headers') ?? '*')
                    res.setHeader('Access-Control-Max-Age', '3600')
                    sendEmpty(ctx, 200)

                    return
                }

                try {
                    ctx.auth = authenticate({
                        method: ctx.method,
                        rawPath,
                        rawQuery,
                        headers: req.headers,
                        rawHeaders: req.rawHeaders,
                    }, (accessKey) => services.keys.secretFor(accessKey))
                } catch (error) {
                    authKind = 'invalid'
                    throw error
                }

                if (ctx.auth === null) {
                    if (! allowAnonymous(ctx)) {
                        ctx.operation = guessOperation(ctx)
                        throw errors.accessDenied()
                    }
                } else {
                    authKind = ctx.auth.presigned ? 'presigned' : 'signed'
                }

                await route(ctx)
            } catch (error) {
                if (error instanceof S3Error) {
                    failure = error

                    if (error.code === 'SignatureDoesNotMatch' && error.extra.CanonicalRequest !== undefined) {
                        ctx.details = {
                            canonicalRequest: error.extra.CanonicalRequest,
                        }
                    }

                    sendError(ctx, error)

                    return
                }

                const code = (error as NodeJS.ErrnoException).code

                if (code === 'ERR_STREAM_PREMATURE_CLOSE' || code === 'ECONNRESET') {
                    res.destroy()

                    return
                }

                console.error(error)
                failure = errors.internal()
                sendError(ctx, failure)
            }
        }

        void run()
    }
}
