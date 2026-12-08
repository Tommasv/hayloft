import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Services } from '../services.js'
import type { Acl } from '../store/storage.js'
import { errors } from './errors.js'
import type { Authentication, PayloadMode } from './sigv4.js'
import { renderXml, type XmlNode } from './xml.js'

export type S3Options = {
    region: string
    domains: string[]
    corsOrigins: string[]
    maxObjectSize: number
    publicUrl: string
}

export type Context = {
    req: IncomingMessage
    res: ServerResponse
    services: Services
    options: S3Options
    requestId: string
    method: string
    rawPath: string
    rawQuery: string
    query: Map<string, string>
    bucket: string | null
    key: string | null
    virtualHost: boolean
    auth: Authentication | null
    operation: string
    bytesIn: number
    bytesOut: number
    details: Record<string, unknown>
}

export const OWNER = {
    ID: '6861796c6f66742d6c6f63616c2d6f776e65722d30303030303030303030303030',
    DisplayName: 'hayloft',
}

export const header = (ctx: Context, name: string): string | null => {
    const value = ctx.req.headers[name]

    if (Array.isArray(value)) {
        return value.join(',')
    }

    return value === undefined || value === '' ? null : value
}

export const payloadOf = (ctx: Context): PayloadMode => ctx.auth?.payload ?? {
    type: 'unsigned',
}

export const sendXml = (ctx: Context, status: number, root: string, body: XmlNode): void => {
    sendRawXml(ctx, status, renderXml(root, body))
}

export const sendRawXml = (ctx: Context, status: number, xml: string): void => {
    const buffer = Buffer.from(xml)
    ctx.res.statusCode = status
    ctx.res.setHeader('Content-Type', 'application/xml')
    ctx.res.setHeader('Content-Length', buffer.length)
    ctx.bytesOut += buffer.length
    ctx.res.end(ctx.method === 'HEAD' ? undefined : buffer)
}

export const sendEmpty = (ctx: Context, status: number): void => {
    ctx.res.statusCode = status

    if (status !== 204 && status !== 304) {
        ctx.res.setHeader('Content-Length', 0)
    }

    ctx.res.end()
}

export const isoDate = (time: number): string => new Date(time).toISOString()

export const requireBucketName = (ctx: Context): string => {
    if (ctx.bucket === null) {
        throw errors.methodNotAllowed()
    }

    return ctx.bucket
}

export const requireBucket = (ctx: Context) => {
    const name = requireBucketName(ctx)
    const bucket = ctx.services.storage.getBucket(name)

    if (bucket === null) {
        throw errors.noSuchBucket(name)
    }

    return bucket
}

export const objectUrl = (ctx: Context, bucket: string, key: string): string => {
    return `${ctx.options.publicUrl}/${bucket}/${key.split('/').map(encodeURIComponent).join('/')}`
}

export const cannedAcl = (value: string | null): Acl | null => {
    if (value === null) {
        return null
    }

    if (value === 'public-read' || value === 'public-read-write') {
        return 'public-read'
    }

    if (['private', 'authenticated-read', 'aws-exec-read', 'bucket-owner-read', 'bucket-owner-full-control',
        'log-delivery-write'].includes(value)) {
        return 'private'
    }

    throw errors.invalidArgument('The canned ACL is not valid.', 'x-amz-acl', value)
}
