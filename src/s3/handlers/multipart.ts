import { createHash } from 'node:crypto'
import { ConditionFailedError } from '../../store/storage.js'
import { readSmallBody } from '../body.js'
import { checksumHeader, isChecksumAlgorithm } from '../checksums.js'
import {
    header, isoDate, objectUrl, OWNER, payloadOf, requireBucket, sendEmpty, sendXml, type Context,
} from '../context.js'
import { errors } from '../errors.js'
import { parseXml, xmlList, xmlNode, xmlText } from '../xml.js'
import { attributesFrom, requireKey, storeStream, writeCondition } from './object.js'

const minPartSize = 5 * 1024 * 1024

const findUpload = (ctx: Context) => {
    const bucket = requireBucket(ctx)
    const key = requireKey(ctx)
    const uploadId = ctx.query.get('uploadId') ?? ''
    const upload = ctx.services.storage.getUpload(uploadId)

    if (upload === null || upload.bucket !== bucket.name || upload.key !== key) {
        throw errors.noSuchUpload(uploadId)
    }

    return upload
}

const normalizeEtag = (value: string) => `"${value.trim().replace(/^"|"$/g, '')}"`

export const createMultipartUpload = async (ctx: Context): Promise<void> => {
    ctx.operation = 'CreateMultipartUpload'
    const bucket = requireBucket(ctx)
    const key = requireKey(ctx)
    await readSmallBody(ctx.req, payloadOf(ctx), 0)
    const algorithmHeader = header(ctx, 'x-amz-checksum-algorithm')?.toLowerCase() ?? null
    const checksumAlgorithm = algorithmHeader !== null && isChecksumAlgorithm(algorithmHeader)
        ? algorithmHeader
        : null
    const upload = ctx.services.storage.createUpload({
        ...attributesFrom(ctx),
        bucket: bucket.name,
        key,
        checksumAlgorithm,
    })

    if (checksumAlgorithm !== null) {
        ctx.res.setHeader('x-amz-checksum-algorithm', checksumAlgorithm.toUpperCase())
    }

    ctx.details = {
        uploadId: upload.id,
    }
    sendXml(ctx, 200, 'InitiateMultipartUploadResult', {
        Bucket: bucket.name,
        Key: key,
        UploadId: upload.id,
    })
}

export const uploadPart = async (ctx: Context): Promise<void> => {
    ctx.operation = 'UploadPart'
    const upload = findUpload(ctx)
    const partText = ctx.query.get('partNumber') ?? ''
    const partNumber = Number(partText)

    if (! /^\d+$/.test(partText) || partNumber < 1 || partNumber > 10000) {
        throw errors.invalidArgument('Part number must be an integer between 1 and 10000, inclusive', 'partNumber',
            partText)
    }

    if (header(ctx, 'x-amz-copy-source') !== null) {
        ctx.operation = 'UploadPartCopy'
        throw errors.notImplemented('UploadPartCopy')
    }

    const { result, blob } = await storeStream(ctx)
    const etag = `"${result.md5.toString('hex')}"`
    const part = ctx.services.storage.savePart(upload.id, {
        partNumber,
        size: result.size,
        etag,
        checksumValue: result.checksum?.value ?? null,
        blob,
    })

    if (part === null) {
        throw errors.noSuchUpload(upload.id)
    }

    ctx.details = {
        uploadId: upload.id,
        partNumber,
        size: result.size,
    }
    ctx.res.setHeader('ETag', etag)

    if (result.checksum !== null) {
        ctx.res.setHeader(checksumHeader(result.checksum.algorithm), result.checksum.value)
    }

    sendEmpty(ctx, 200)
}

export const completeMultipartUpload = async (ctx: Context): Promise<void> => {
    ctx.operation = 'CompleteMultipartUpload'
    const upload = findUpload(ctx)
    const root = xmlNode(parseXml(await readSmallBody(ctx.req, payloadOf(ctx))).CompleteMultipartUpload)
    const requested = xmlList(root?.Part).map((item) => {
        const node = xmlNode(item)

        return {
            partNumber: Number(xmlText(node?.PartNumber)),
            etag: xmlText(node?.ETag),
        }
    })

    if (requested.length === 0 || requested.some((part) => ! Number.isInteger(part.partNumber)
        || part.etag === undefined)) {
        throw errors.malformedXml()
    }

    for (let index = 1; index < requested.length; index++) {
        if (requested[index].partNumber <= requested[index - 1].partNumber) {
            throw errors.invalidPartOrder()
        }
    }

    const stored = new Map(ctx.services.storage.listParts(upload.id).map((part) => [part.partNumber, part]))
    const parts = requested.map((item) => {
        const part = stored.get(item.partNumber)

        if (part === undefined || part.etag !== normalizeEtag(item.etag as string)) {
            throw errors.invalidPart()
        }

        return part
    })

    if (parts.slice(0, -1).some((part) => part.size < minPartSize)) {
        throw errors.entityTooSmall()
    }

    const condition = writeCondition(ctx)
    const existing = ctx.services.storage.getObject(upload.bucket, upload.key)

    if (condition.ifNoneMatch !== null && existing !== null) {
        throw errors.preconditionFailed('If-None-Match')
    }

    const md5 = createHash('md5')

    for (const part of parts) {
        md5.update(Buffer.from(part.etag.replace(/"/g, ''), 'hex'))
    }

    const etag = `"${md5.digest('hex')}-${parts.length}"`
    const blob = await ctx.services.storage.concatenateParts(parts)
    const size = parts.reduce((sum, part) => sum + part.size, 0)

    try {
        ctx.services.storage.finishUpload(upload.id, {
            bucket: upload.bucket,
            key: upload.key,
            contentType: upload.contentType,
            metadata: upload.metadata,
            headers: upload.headers,
            acl: upload.acl,
            storageClass: upload.storageClass,
            size,
            etag,
            checksum: null,
            partSizes: parts.map((part) => part.size),
            blob,
        }, condition)
    } catch (error) {
        void ctx.services.blobs.remove(blob)

        if (error instanceof ConditionFailedError) {
            throw errors.preconditionFailed(error.message)
        }

        throw error
    }

    ctx.details = {
        uploadId: upload.id,
        parts: parts.length,
        size,
    }
    sendXml(ctx, 200, 'CompleteMultipartUploadResult', {
        Location: objectUrl(ctx, upload.bucket, upload.key),
        Bucket: upload.bucket,
        Key: upload.key,
        ETag: etag,
    })
}

export const abortMultipartUpload = (ctx: Context): void => {
    ctx.operation = 'AbortMultipartUpload'
    const upload = findUpload(ctx)
    ctx.services.storage.abortUpload(upload.id)
    sendEmpty(ctx, 204)
}

export const listParts = (ctx: Context): void => {
    ctx.operation = 'ListParts'
    const upload = findUpload(ctx)
    const marker = Number(ctx.query.get('part-number-marker') ?? '0') || 0
    const maxParts = Math.min(Number(ctx.query.get('max-parts') ?? '1000') || 1000, 1000)
    const all = ctx.services.storage.listParts(upload.id).filter((part) => part.partNumber > marker)
    const parts = all.slice(0, maxParts)

    sendXml(ctx, 200, 'ListPartsResult', {
        Bucket: upload.bucket,
        Key: upload.key,
        UploadId: upload.id,
        PartNumberMarker: marker,
        NextPartNumberMarker: parts.length === 0 ? undefined : parts[parts.length - 1].partNumber,
        MaxParts: maxParts,
        IsTruncated: all.length > parts.length,
        Part: parts.map((part) => ({
            PartNumber: part.partNumber,
            LastModified: isoDate(part.lastModified),
            ETag: part.etag,
            Size: part.size,
        })),
        Initiator: OWNER,
        Owner: OWNER,
        StorageClass: upload.storageClass,
    })
}

export const listMultipartUploads = (ctx: Context): void => {
    ctx.operation = 'ListMultipartUploads'
    const bucket = requireBucket(ctx)
    const prefix = ctx.query.get('prefix') ?? ''
    const maxUploads = Math.min(Number(ctx.query.get('max-uploads') ?? '1000') || 1000, 1000)
    const uploads = ctx.services.storage.listUploads(bucket.name, prefix, maxUploads + 1)

    sendXml(ctx, 200, 'ListMultipartUploadsResult', {
        Bucket: bucket.name,
        KeyMarker: '',
        UploadIdMarker: '',
        Prefix: prefix,
        MaxUploads: maxUploads,
        IsTruncated: uploads.length > maxUploads,
        Upload: uploads.slice(0, maxUploads).map((upload) => ({
            Key: upload.key,
            UploadId: upload.id,
            Initiator: OWNER,
            Owner: OWNER,
            StorageClass: upload.storageClass,
            Initiated: isoDate(upload.createdAt),
        })),
    })
}
