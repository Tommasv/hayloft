import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import type { ObjectAttributes, StoredObject } from '../../store/storage.js'
import { ConditionFailedError } from '../../store/storage.js'
import { openBody, readSmallBody } from '../body.js'
import { checksumHeader } from '../checksums.js'
import {
    cannedAcl, header, isoDate, OWNER, payloadOf, requireBucket, sendEmpty, sendRawXml, sendXml, type Context,
} from '../context.js'
import { errors } from '../errors.js'
import { validateKey } from '../names.js'
import { parseXml, xmlList, xmlNode, xmlText } from '../xml.js'

const storedHeaders = ['cache-control', 'content-disposition', 'content-encoding', 'content-language', 'expires']

const responseOverrides: Record<string, string> = {
    'response-content-type': 'Content-Type',
    'response-content-language': 'Content-Language',
    'response-expires': 'Expires',
    'response-cache-control': 'Cache-Control',
    'response-content-disposition': 'Content-Disposition',
    'response-content-encoding': 'Content-Encoding',
}

const allUsers = 'http://acs.amazonaws.com/groups/global/AllUsers'

export const requireKey = (ctx: Context): string => {
    const key = ctx.key ?? ''
    const problem = validateKey(key)

    if (problem !== null) {
        throw problem.includes('longer') ? errors.keyTooLong() : errors.invalidArgument(problem)
    }

    return key
}

export const attributesFrom = (ctx: Context): ObjectAttributes => {
    const metadata: Record<string, string> = {}
    const headers: Record<string, string> = {}

    for (const [name, value] of Object.entries(ctx.req.headers)) {
        if (name.startsWith('x-amz-meta-') && value !== undefined) {
            metadata[name.slice('x-amz-meta-'.length)] = Array.isArray(value) ? value.join(',') : value
        }
    }

    for (const name of storedHeaders) {
        let value = header(ctx, name)

        if (name === 'content-encoding' && value !== null) {
            value = value.split(',').map((part) => part.trim()).filter((part) => part !== 'aws-chunked').join(', ')
        }

        if (value !== null && value !== '') {
            headers[name] = value
        }
    }

    return {
        contentType: header(ctx, 'content-type') ?? 'binary/octet-stream',
        metadata,
        headers,
        acl: cannedAcl(header(ctx, 'x-amz-acl')) ?? (grantsPublicRead(ctx) ? 'public-read' : 'private'),
        storageClass: header(ctx, 'x-amz-storage-class') ?? 'STANDARD',
    }
}

const grantsPublicRead = (ctx: Context): boolean => {
    const grant = header(ctx, 'x-amz-grant-read')

    return grant !== null && grant.includes(allUsers)
}

const quotedEtag = (md5: Buffer) => `"${md5.toString('hex')}"`

export const etagList = (value: string): string[] => value.split(',').map((tag) => tag.trim().replace(/^W\//, ''))

const matchesEtag = (value: string, etag: string): boolean => {
    return etagList(value).some((tag) => tag === '*' || tag === etag || `"${tag}"` === etag)
}

const secondsOf = (time: number) => Math.floor(time / 1000) * 1000

export const writeCondition = (ctx: Context) => ({
    ifNoneMatch: header(ctx, 'if-none-match'),
    ifMatch: header(ctx, 'if-match'),
})

export const storeStream = async (ctx: Context) => {
    const body = openBody(ctx.req, payloadOf(ctx), {
        maxSize: ctx.options.maxObjectSize,
    })
    const temp = ctx.services.blobs.createTemp()

    try {
        await pipeline(body.stream, temp.stream)
        const result = body.result()
        ctx.bytesIn = result.size

        return {
            result,
            blob: await ctx.services.blobs.commit(temp.path),
        }
    } catch (error) {
        temp.stream.destroy()
        await ctx.services.blobs.discardTemp(temp.path)
        throw error
    }
}

const commitObject = (ctx: Context, run: () => StoredObject, blob: string): StoredObject => {
    try {
        return run()
    } catch (error) {
        void ctx.services.blobs.remove(blob)

        if (error instanceof ConditionFailedError) {
            throw errors.preconditionFailed(error.message)
        }

        throw error
    }
}

export const putObject = async (ctx: Context): Promise<void> => {
    ctx.operation = 'PutObject'
    const bucket = requireBucket(ctx)
    const key = requireKey(ctx)

    if (header(ctx, 'x-amz-copy-source') !== null) {
        await copyObject(ctx, bucket.name, key)

        return
    }

    const attributes = attributesFrom(ctx)
    const condition = writeCondition(ctx)
    const existing = ctx.services.storage.getObject(bucket.name, key)

    if (condition.ifNoneMatch !== null && existing !== null && matchesEtag(condition.ifNoneMatch, existing.etag)) {
        throw errors.preconditionFailed('If-None-Match')
    }

    const { result, blob } = await storeStream(ctx)
    const stored = commitObject(ctx, () => ctx.services.storage.writeObject({
        ...attributes,
        bucket: bucket.name,
        key,
        size: result.size,
        etag: quotedEtag(result.md5),
        checksum: result.checksum,
        blob,
    }, condition), blob)

    ctx.details = {
        contentType: stored.contentType,
        size: stored.size,
        etag: stored.etag,
        acl: stored.acl,
    }
    ctx.res.setHeader('ETag', stored.etag)

    if (stored.checksum !== null) {
        ctx.res.setHeader(checksumHeader(stored.checksum.algorithm), stored.checksum.value)
    }

    sendEmpty(ctx, 200)
}

const parseCopySource = (value: string): {
    bucket: string
    key: string
} => {
    let source = value.split('?')[0]

    try {
        source = decodeURIComponent(source)
    } catch {
        throw errors.invalidArgument('Copy Source must mention the source bucket and key: sourcebucket/sourcekey',
            'x-amz-copy-source', value)
    }

    source = source.replace(/^\//, '')
    const separator = source.indexOf('/')

    if (separator < 1 || separator === source.length - 1) {
        throw errors.invalidArgument('Copy Source must mention the source bucket and key: sourcebucket/sourcekey',
            'x-amz-copy-source', value)
    }

    return {
        bucket: source.slice(0, separator),
        key: source.slice(separator + 1),
    }
}

const checkCopyConditions = (ctx: Context, source: StoredObject) => {
    const ifMatch = header(ctx, 'x-amz-copy-source-if-match')
    const ifNoneMatch = header(ctx, 'x-amz-copy-source-if-none-match')
    const ifModifiedSince = header(ctx, 'x-amz-copy-source-if-modified-since')
    const ifUnmodifiedSince = header(ctx, 'x-amz-copy-source-if-unmodified-since')

    if (ifMatch !== null && ! matchesEtag(ifMatch, source.etag)) {
        throw errors.preconditionFailed('x-amz-copy-source-If-Match')
    }

    if (ifNoneMatch !== null && matchesEtag(ifNoneMatch, source.etag)) {
        throw errors.preconditionFailed('x-amz-copy-source-If-None-Match')
    }

    if (ifUnmodifiedSince !== null && ifMatch === null
        && secondsOf(source.lastModified) > Date.parse(ifUnmodifiedSince)) {
        throw errors.preconditionFailed('x-amz-copy-source-If-Unmodified-Since')
    }

    if (ifModifiedSince !== null && ifNoneMatch === null
        && secondsOf(source.lastModified) <= Date.parse(ifModifiedSince)) {
        throw errors.preconditionFailed('x-amz-copy-source-If-Modified-Since')
    }
}

const copyObject = async (ctx: Context, bucket: string, key: string): Promise<void> => {
    ctx.operation = 'CopyObject'

    const sourceRef = parseCopySource(header(ctx, 'x-amz-copy-source') as string)

    if (ctx.services.storage.getBucket(sourceRef.bucket) === null) {
        throw errors.noSuchBucket(sourceRef.bucket)
    }

    const source = ctx.services.storage.getObject(sourceRef.bucket, sourceRef.key)

    if (source === null) {
        throw errors.noSuchKey(sourceRef.key)
    }

    checkCopyConditions(ctx, source)
    await readSmallBody(ctx.req, payloadOf(ctx), 0)

    const replace = header(ctx, 'x-amz-metadata-directive') === 'REPLACE'
    const sameObject = sourceRef.bucket === bucket && sourceRef.key === key
    const storageClass = header(ctx, 'x-amz-storage-class')

    if (sameObject && ! replace && (storageClass === null || storageClass === source.storageClass)) {
        throw errors.invalidRequest('This copy request is illegal because it is trying to copy an object to itself '
            + 'without changing the object\'s metadata, storage class, website redirect location or encryption '
            + 'attributes.')
    }

    const requested = attributesFrom(ctx)
    const attributes: ObjectAttributes = replace
        ? requested
        : {
            contentType: source.contentType,
            metadata: source.metadata,
            headers: source.headers,
            acl: requested.acl,
            storageClass: storageClass ?? source.storageClass,
        }
    const blob = await ctx.services.blobs.copy(source.blob)
    const stored = commitObject(ctx, () => ctx.services.storage.writeObject({
        ...attributes,
        bucket,
        key,
        size: source.size,
        etag: source.etag,
        checksum: source.checksum,
        partSizes: source.partSizes,
        blob,
    }, writeCondition(ctx)), blob)

    ctx.details = {
        source: `${sourceRef.bucket}/${sourceRef.key}`,
        size: stored.size,
        metadataDirective: replace ? 'REPLACE' : 'COPY',
    }
    sendXml(ctx, 200, 'CopyObjectResult', {
        LastModified: isoDate(stored.lastModified),
        ETag: stored.etag,
    })
}

const parseRange = (value: string, size: number): {
    start: number
    end: number
} | null => {
    const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim())

    if (match === null || (match[1] === '' && match[2] === '')) {
        return null
    }

    if (match[1] === '') {
        const suffix = Number(match[2])

        if (suffix === 0) {
            throw errors.invalidRange(size)
        }

        return {
            start: Math.max(0, size - suffix),
            end: size - 1,
        }
    }

    const start = Number(match[1])
    const end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1)

    if (start >= size || (match[2] !== '' && Number(match[2]) < start)) {
        throw errors.invalidRange(size)
    }

    return {
        start,
        end,
    }
}

const partRange = (ctx: Context, object: StoredObject, partNumber: number) => {
    const sizes = object.partSizes ?? [object.size]

    if (partNumber > sizes.length) {
        throw errors.invalidArgument('Part number must be an integer between 1 and 10000, inclusive', 'partNumber',
            String(partNumber))
    }

    const start = sizes.slice(0, partNumber - 1).reduce((sum, size) => sum + size, 0)
    ctx.res.setHeader('x-amz-mp-parts-count', sizes.length)

    return {
        start,
        end: start + sizes[partNumber - 1] - 1,
    }
}

const checkReadConditions = (ctx: Context, object: StoredObject): number | null => {
    const ifMatch = header(ctx, 'if-match')
    const ifNoneMatch = header(ctx, 'if-none-match')
    const ifModifiedSince = header(ctx, 'if-modified-since')
    const ifUnmodifiedSince = header(ctx, 'if-unmodified-since')
    const modified = secondsOf(object.lastModified)

    if (ifMatch !== null && ! matchesEtag(ifMatch, object.etag)) {
        throw errors.preconditionFailed('If-Match')
    }

    if (ifMatch === null && ifUnmodifiedSince !== null && modified > Date.parse(ifUnmodifiedSince)) {
        throw errors.preconditionFailed('If-Unmodified-Since')
    }

    if (ifNoneMatch !== null && matchesEtag(ifNoneMatch, object.etag)) {
        return 304
    }

    if (ifNoneMatch === null && ifModifiedSince !== null && modified <= Date.parse(ifModifiedSince)) {
        return 304
    }

    return null
}

export const setObjectHeaders = (ctx: Context, object: StoredObject, partial: boolean) => {
    const res = ctx.res
    res.setHeader('Content-Type', object.contentType)
    res.setHeader('ETag', object.etag)
    res.setHeader('Last-Modified', new Date(object.lastModified).toUTCString())
    res.setHeader('Accept-Ranges', 'bytes')

    for (const [name, value] of Object.entries(object.headers)) {
        res.setHeader(name, value)
    }

    for (const [name, value] of Object.entries(object.metadata)) {
        res.setHeader(`x-amz-meta-${name}`, value)
    }

    if (object.storageClass !== 'STANDARD') {
        res.setHeader('x-amz-storage-class', object.storageClass)
    }

    if (object.partSizes !== null && ctx.query.get('partNumber') === undefined) {
        res.setHeader('x-amz-mp-parts-count', object.partSizes.length)
    }

    if (object.checksum !== null && ! partial && header(ctx, 'x-amz-checksum-mode')?.toUpperCase() === 'ENABLED'
        && object.partSizes === null) {
        res.setHeader(checksumHeader(object.checksum.algorithm), object.checksum.value)
        res.setHeader('x-amz-checksum-type', 'FULL_OBJECT')
    }

    for (const [param, name] of Object.entries(responseOverrides)) {
        const value = ctx.query.get(param)

        if (value !== undefined) {
            res.setHeader(name, value)
        }
    }
}

export const findReadableObject = (ctx: Context): StoredObject => {
    const bucket = requireBucket(ctx)
    const key = requireKey(ctx)
    const object = ctx.services.storage.getObject(bucket.name, key)

    if (object === null) {
        throw errors.noSuchKey(key)
    }

    return object
}

export const getObject = async (ctx: Context, object: StoredObject): Promise<void> => {
    ctx.operation = ctx.method === 'HEAD' ? 'HeadObject' : 'GetObject'

    const partNumberText = ctx.query.get('partNumber')
    const rangeHeader = header(ctx, 'range')
    const notModified = checkReadConditions(ctx, object)

    if (notModified !== null) {
        ctx.res.setHeader('ETag', object.etag)
        ctx.res.setHeader('Last-Modified', new Date(object.lastModified).toUTCString())
        sendEmpty(ctx, notModified)

        return
    }

    let range: {
        start: number
        end: number
    } | null = null

    if (partNumberText !== undefined) {
        const partNumber = Number(partNumberText)

        if (! Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
            throw errors.invalidArgument('Part number must be an integer between 1 and 10000, inclusive',
                'partNumber', partNumberText)
        }

        range = partRange(ctx, object, partNumber)
    } else if (rangeHeader !== null && object.size > 0) {
        range = parseRange(rangeHeader, object.size)
    } else if (rangeHeader !== null && /^bytes=\d+-/.test(rangeHeader.trim())) {
        throw errors.invalidRange(0)
    }

    setObjectHeaders(ctx, object, range !== null)

    const length = range === null ? object.size : range.end - range.start + 1
    ctx.res.setHeader('Content-Length', length)

    if (range !== null) {
        ctx.res.statusCode = 206
        ctx.res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${object.size}`)
    } else {
        ctx.res.statusCode = 200
    }

    ctx.details = {
        size: object.size,
        contentType: object.contentType,
        range: range === null ? null : `${range.start}-${range.end}`,
    }

    if (ctx.method === 'HEAD' || length === 0) {
        ctx.res.end()

        return
    }

    const counter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
            ctx.bytesOut += chunk.length
            callback(null, chunk)
        },
    })

    await pipeline(ctx.services.blobs.read(object.blob, range ?? undefined), counter, ctx.res)
}

export const deleteObject = (ctx: Context): void => {
    ctx.operation = 'DeleteObject'
    const bucket = requireBucket(ctx)
    const key = requireKey(ctx)
    const ifMatch = header(ctx, 'if-match')

    if (ifMatch !== null) {
        const current = ctx.services.storage.getObject(bucket.name, key)

        if (current === null) {
            throw errors.noSuchKey(key)
        }

        if (! matchesEtag(ifMatch, current.etag)) {
            throw errors.preconditionFailed('If-Match')
        }
    }

    ctx.details = {
        existed: ctx.services.storage.deleteObject(bucket.name, key),
    }
    sendEmpty(ctx, 204)
}

export const aclXml = (isPublic: boolean): string => {
    const grant = (grantee: string, permission: string) => '<Grant><Grantee '
        + 'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" '
        + `${grantee}</Grantee><Permission>${permission}</Permission></Grant>`
    const owner = `<ID>${OWNER.ID}</ID><DisplayName>${OWNER.DisplayName}</DisplayName>`
    const grants = [grant(`xsi:type="CanonicalUser">${owner}`, 'FULL_CONTROL')]

    if (isPublic) {
        grants.push(grant(`xsi:type="Group"><URI>${allUsers}</URI>`, 'READ'))
    }

    return '<?xml version="1.0" encoding="UTF-8"?>\n'
        + '<AccessControlPolicy xmlns="http://s3.amazonaws.com/doc/2006-03-01/">'
        + `<Owner>${owner}</Owner><AccessControlList>${grants.join('')}</AccessControlList></AccessControlPolicy>`
}

export const requestedAcl = async (ctx: Context): Promise<'private' | 'public-read'> => {
    const canned = cannedAcl(header(ctx, 'x-amz-acl'))

    if (canned !== null) {
        await readSmallBody(ctx.req, payloadOf(ctx), 0)

        return canned
    }

    if (header(ctx, 'x-amz-grant-read') !== null) {
        await readSmallBody(ctx.req, payloadOf(ctx), 0)

        return grantsPublicRead(ctx) ? 'public-read' : 'private'
    }

    const policy = xmlNode(parseXml(await readSmallBody(ctx.req, payloadOf(ctx))).AccessControlPolicy)
    const grants = xmlList(xmlNode(policy?.AccessControlList)?.Grant)

    return grants.some((grant) => {
        const node = xmlNode(grant)

        return xmlText(xmlNode(node?.Grantee)?.URI) === allUsers && xmlText(node?.Permission) === 'READ'
    }) ? 'public-read' : 'private'
}

export const getObjectAcl = (ctx: Context): void => {
    ctx.operation = 'GetObjectAcl'
    const object = findReadableObject(ctx)
    sendRawXml(ctx, 200, aclXml(object.acl === 'public-read'))
}

export const putObjectAcl = async (ctx: Context): Promise<void> => {
    ctx.operation = 'PutObjectAcl'
    const object = findReadableObject(ctx)
    const acl = await requestedAcl(ctx)
    ctx.services.storage.setObjectAcl(object.bucket, object.key, acl)
    ctx.details = {
        acl,
    }
    sendEmpty(ctx, 200)
}

export const getObjectTagging = (ctx: Context): void => {
    ctx.operation = 'GetObjectTagging'
    findReadableObject(ctx)
    sendXml(ctx, 200, 'Tagging', {
        TagSet: null,
    })
}
