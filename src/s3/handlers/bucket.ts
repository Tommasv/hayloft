import { BucketExistsError, BucketNotEmptyError, type StoredObject } from '../../store/storage.js'
import { readSmallBody } from '../body.js'
import {
    cannedAcl, header, isoDate, OWNER, payloadOf, requireBucket, requireBucketName, sendEmpty, sendRawXml, sendXml,
    type Context,
} from '../context.js'
import { errors, S3Error } from '../errors.js'
import { validateBucketName } from '../names.js'
import { uriEncode } from '../sigv4.js'
import { parseXml, xmlList, xmlNode, xmlText, type XmlNode } from '../xml.js'
import { aclXml, requestedAcl } from './object.js'

export const listBuckets = (ctx: Context): void => {
    ctx.operation = 'ListBuckets'
    const prefix = ctx.query.get('prefix') ?? ''
    const buckets = ctx.services.storage.listBuckets().filter((bucket) => bucket.name.startsWith(prefix))

    sendXml(ctx, 200, 'ListAllMyBucketsResult', {
        Owner: OWNER,
        Buckets: {
            Bucket: buckets.map((bucket) => ({
                Name: bucket.name,
                CreationDate: isoDate(bucket.createdAt),
                BucketRegion: ctx.options.region,
            })),
        },
        Prefix: ctx.query.has('prefix') ? prefix : undefined,
    })
}

export const createBucket = async (ctx: Context): Promise<void> => {
    ctx.operation = 'CreateBucket'
    const name = requireBucketName(ctx)
    const problem = validateBucketName(name)

    if (problem !== null) {
        throw errors.invalidBucketName(name)
    }

    await readSmallBody(ctx.req, payloadOf(ctx))

    try {
        ctx.services.storage.createBucket(name, cannedAcl(header(ctx, 'x-amz-acl')) === 'public-read')
    } catch (error) {
        if (error instanceof BucketExistsError) {
            throw errors.bucketAlreadyOwnedByYou(name)
        }

        throw error
    }

    ctx.services.requestLog.events.emit('storage')
    ctx.res.setHeader('Location', `/${name}`)
    sendEmpty(ctx, 200)
}

export const deleteBucket = (ctx: Context): void => {
    ctx.operation = 'DeleteBucket'
    const bucket = requireBucket(ctx)

    try {
        ctx.services.storage.deleteBucket(bucket.name)
    } catch (error) {
        if (error instanceof BucketNotEmptyError) {
            throw errors.bucketNotEmpty(bucket.name)
        }

        throw error
    }

    ctx.services.requestLog.events.emit('storage')
    sendEmpty(ctx, 204)
}

export const headBucket = (ctx: Context): void => {
    ctx.operation = 'HeadBucket'
    requireBucket(ctx)
    ctx.res.setHeader('x-amz-bucket-region', ctx.options.region)
    ctx.res.setHeader('x-amz-access-point-alias', 'false')
    sendEmpty(ctx, 200)
}

export const getBucketLocation = (ctx: Context): void => {
    ctx.operation = 'GetBucketLocation'
    requireBucket(ctx)
    const region = ctx.options.region === 'us-east-1' ? '' : ctx.options.region
    sendRawXml(ctx, 200, '<?xml version="1.0" encoding="UTF-8"?>\n'
        + `<LocationConstraint xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${region}</LocationConstraint>`)
}

export const getBucketVersioning = (ctx: Context): void => {
    ctx.operation = 'GetBucketVersioning'
    requireBucket(ctx)
    sendXml(ctx, 200, 'VersioningConfiguration', {})
}

export const getBucketAcl = (ctx: Context): void => {
    ctx.operation = 'GetBucketAcl'
    const bucket = requireBucket(ctx)
    sendRawXml(ctx, 200, aclXml(bucket.public))
}

export const putBucketAcl = async (ctx: Context): Promise<void> => {
    ctx.operation = 'PutBucketAcl'
    const bucket = requireBucket(ctx)
    const acl = await requestedAcl(ctx)
    ctx.services.storage.setBucketPublic(bucket.name, acl === 'public-read')
    ctx.services.requestLog.events.emit('storage')
    ctx.details = {
        public: acl === 'public-read',
    }
    sendEmpty(ctx, 200)
}

const missingConfiguration: Record<string, [string, string, string]> = {
    cors: ['GetBucketCors', 'NoSuchCORSConfiguration', 'The CORS configuration does not exist'],
    policy: ['GetBucketPolicy', 'NoSuchBucketPolicy', 'The bucket policy does not exist'],
    lifecycle: ['GetBucketLifecycleConfiguration', 'NoSuchLifecycleConfiguration',
        'The lifecycle configuration does not exist'],
    encryption: ['GetBucketEncryption', 'ServerSideEncryptionConfigurationNotFoundError',
        'The server side encryption configuration was not found'],
    tagging: ['GetBucketTagging', 'NoSuchTagSet', 'The TagSet does not exist'],
    website: ['GetBucketWebsite', 'NoSuchWebsiteConfiguration', 'The specified bucket does not have a website '
        + 'configuration'],
    'object-lock': ['GetObjectLockConfiguration', 'ObjectLockConfigurationNotFoundError',
        'Object Lock configuration does not exist for this bucket'],
    replication: ['GetBucketReplication', 'ReplicationConfigurationNotFoundError',
        'The replication configuration was not found'],
}

export const getMissingConfiguration = (ctx: Context, subresource: string): boolean => {
    const entry = missingConfiguration[subresource]

    if (entry === undefined) {
        return false
    }

    ctx.operation = entry[0]
    requireBucket(ctx)
    throw new S3Error(404, entry[1], entry[2])
}

const encode = (ctx: Context, value: string): string => {
    return ctx.query.get('encoding-type') === 'url' ? uriEncode(value, false) : value
}

const contentsOf = (ctx: Context, objects: StoredObject[], withOwner: boolean): XmlNode[] => {
    return objects.map((object) => ({
        Key: encode(ctx, object.key),
        LastModified: isoDate(object.lastModified),
        ETag: object.etag,
        Size: object.size,
        Owner: withOwner ? OWNER : undefined,
        StorageClass: object.storageClass,
    }))
}

const maxKeysOf = (ctx: Context, name: string): number => {
    const value = ctx.query.get(name)

    if (value === undefined || value === '') {
        return 1000
    }

    if (! /^\d+$/.test(value)) {
        throw errors.invalidArgument('Provided max-keys not an integer or within integer range', name, value)
    }

    return Math.min(Number(value), 1000)
}

export const listObjects = (ctx: Context, version: 1 | 2): void => {
    ctx.operation = version === 2 ? 'ListObjectsV2' : 'ListObjects'
    const bucket = requireBucket(ctx)
    const prefix = ctx.query.get('prefix') ?? ''
    const delimiter = ctx.query.get('delimiter') ?? ''
    const maxKeys = maxKeysOf(ctx, 'max-keys')
    const encodingType = ctx.query.get('encoding-type')

    if (encodingType !== undefined && encodingType !== 'url') {
        throw errors.invalidArgument('Invalid Encoding Method specified in Request', 'encoding-type', encodingType)
    }

    let startAfter: string
    const continuationToken = ctx.query.get('continuation-token')

    if (version === 2 && continuationToken !== undefined) {
        const decoded = Buffer.from(continuationToken, 'base64url').toString('utf8')

        if (continuationToken === '' || ! decoded.startsWith('k:')) {
            throw errors.invalidArgument('The continuation token provided is incorrect', 'continuation-token',
                continuationToken)
        }

        startAfter = decoded.slice(2)
    } else if (version === 2) {
        startAfter = ctx.query.get('start-after') ?? ''
    } else {
        startAfter = ctx.query.get('marker') ?? ''
    }

    const result = ctx.services.storage.list(bucket.name, {
        prefix,
        delimiter,
        startAfter,
        maxKeys,
    })
    const commonPrefixes = result.commonPrefixes.map((value) => ({
        Prefix: encode(ctx, value),
    }))

    ctx.details = {
        prefix,
        delimiter,
        returned: result.objects.length + result.commonPrefixes.length,
        truncated: result.isTruncated,
    }

    if (version === 2) {
        sendXml(ctx, 200, 'ListBucketResult', {
            Name: bucket.name,
            Prefix: encode(ctx, prefix),
            Delimiter: delimiter === '' ? undefined : encode(ctx, delimiter),
            MaxKeys: maxKeys,
            KeyCount: result.objects.length + result.commonPrefixes.length,
            IsTruncated: result.isTruncated,
            EncodingType: encodingType,
            ContinuationToken: continuationToken,
            NextContinuationToken: result.isTruncated && result.lastItem !== null
                ? Buffer.from(`k:${result.lastItem}`).toString('base64url')
                : undefined,
            StartAfter: ctx.query.has('start-after') ? encode(ctx, ctx.query.get('start-after') as string) : undefined,
            Contents: contentsOf(ctx, result.objects, ctx.query.get('fetch-owner') === 'true'),
            CommonPrefixes: commonPrefixes,
        })

        return
    }

    sendXml(ctx, 200, 'ListBucketResult', {
        Name: bucket.name,
        Prefix: encode(ctx, prefix),
        Marker: encode(ctx, ctx.query.get('marker') ?? ''),
        NextMarker: result.isTruncated && delimiter !== '' && result.lastItem !== null
            ? encode(ctx, result.lastItem)
            : undefined,
        MaxKeys: maxKeys,
        Delimiter: delimiter === '' ? undefined : encode(ctx, delimiter),
        IsTruncated: result.isTruncated,
        EncodingType: encodingType,
        Contents: contentsOf(ctx, result.objects, true),
        CommonPrefixes: commonPrefixes,
    })
}

export const deleteObjects = async (ctx: Context): Promise<void> => {
    ctx.operation = 'DeleteObjects'
    const bucket = requireBucket(ctx)
    const root = xmlNode(parseXml(await readSmallBody(ctx.req, payloadOf(ctx))).Delete)

    if (root === undefined) {
        throw errors.malformedXml()
    }

    const quiet = xmlText(root.Quiet) === 'true'
    const keys = xmlList(root.Object).map((item) => xmlText(xmlNode(item)?.Key))

    if (keys.length === 0 || keys.length > 1000 || keys.some((key) => key === undefined)) {
        throw errors.malformedXml()
    }

    const deleted: XmlNode[] = []
    const failed: XmlNode[] = []

    for (const key of keys as string[]) {
        if (key === '' || Buffer.byteLength(key) > 1024) {
            failed.push({
                Key: key,
                Code: 'InvalidArgument',
                Message: 'Invalid key',
            })
            continue
        }

        ctx.services.storage.deleteObject(bucket.name, key)
        deleted.push({
            Key: key,
        })
    }

    ctx.details = {
        keys: keys.slice(0, 50),
        count: keys.length,
    }
    sendXml(ctx, 200, 'DeleteResult', {
        Deleted: quiet ? undefined : deleted,
        Error: failed,
    })
}
