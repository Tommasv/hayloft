import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import { errors } from './errors.js'

export const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

const maxSkewMs = 15 * 60 * 1000
const maxPresignSeconds = 7 * 24 * 60 * 60

export type SignedRequest = {
    method: string
    rawPath: string
    rawQuery: string
    headers: IncomingHttpHeaders
    rawHeaders: string[]
}

export type SigningScope = {
    accessKey: string
    date: string
    region: string
    service: string
}

export type PayloadMode =
    | {
        type: 'unsigned'
    }
    | {
        type: 'sha256'
        hash: string
    }
    | {
        type: 'streaming-signed'
        trailer: boolean
        seedSignature: string
        signingKey: Buffer
        amzDate: string
        scope: string
    }
    | {
        type: 'streaming-unsigned'
    }

export type Authentication = {
    accessKey: string
    presigned: boolean
    payload: PayloadMode
}

export type SecretLookup = (accessKey: string) => string | null

export const sha256Hex = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex')

const hmac = (key: Buffer | string, data: string): Buffer => createHmac('sha256', key).update(data).digest()

export const signingKeyFor = (secret: string, scope: Omit<SigningScope, 'accessKey'>): Buffer => {
    const dateKey = hmac(`AWS4${secret}`, scope.date)
    const regionKey = hmac(dateKey, scope.region)
    const serviceKey = hmac(regionKey, scope.service)

    return hmac(serviceKey, 'aws4_request')
}

export const uriEncode = (value: string, encodeSlash = true): string => {
    const encoded = encodeURIComponent(value).replace(/[!'()*]/g, (char) => {
        return `%${char.charCodeAt(0).toString(16).toUpperCase()}`
    })

    return encodeSlash ? encoded : encoded.replace(/%2F/g, '/')
}

const safeDecode = (value: string): string => {
    try {
        return decodeURIComponent(value)
    } catch {
        return value
    }
}

export const parseQuery = (rawQuery: string): Array<[string, string]> => {
    return rawQuery.split('&').filter((part) => part !== '').map((part) => {
        const separator = part.indexOf('=')

        return separator === -1
            ? [safeDecode(part), '']
            : [safeDecode(part.slice(0, separator)), safeDecode(part.slice(separator + 1))]
    })
}

const canonicalQuery = (rawQuery: string, exclude: string | null): string => {
    return parseQuery(rawQuery)
        .filter(([name]) => name !== exclude)
        .map(([name, value]) => [uriEncode(name), uriEncode(value)])
        .sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)
        .map(([name, value]) => `${name}=${value}`)
        .join('&')
}

const canonicalUris = (rawPath: string): string[] => {
    const normalized = rawPath.split('/').map((segment) => uriEncode(safeDecode(segment))).join('/')

    return normalized === rawPath ? [rawPath] : [normalized, rawPath]
}

const headerValues = (request: SignedRequest, name: string): string | null => {
    const values: string[] = []

    for (let index = 0; index < request.rawHeaders.length; index += 2) {
        if (request.rawHeaders[index].toLowerCase() === name) {
            values.push(request.rawHeaders[index + 1].trim().replace(/\s+/g, ' '))
        }
    }

    return values.length === 0 ? null : values.join(',')
}

const canonicalHeaders = (request: SignedRequest, signedHeaders: string[]): string => {
    return signedHeaders.map((name) => `${name}:${headerValues(request, name) ?? ''}\n`).join('')
}

const parseAmzDate = (value: string): number | null => {
    const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(value)

    if (match === null) {
        return null
    }

    return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]),
        Number(match[6]))
}

const parseScope = (credential: string, malformed: (message: string) => Error): SigningScope => {
    const parts = credential.split('/')

    if (parts.length !== 5 || parts[4] !== 'aws4_request') {
        throw malformed(`The credential '${credential}' is not well-formed; expecting `
            + '"<YOUR-AKID>/YYYYMMDD/REGION/SERVICE/aws4_request".')
    }

    if (parts[3] !== 's3') {
        throw malformed(`The credential uses the service '${parts[3]}'; expecting 's3'.`)
    }

    return {
        accessKey: parts[0],
        date: parts[1],
        region: parts[2],
        service: parts[3],
    }
}

const signaturesEqual = (expected: string, given: string): boolean => {
    const a = Buffer.from(expected)
    const b = Buffer.from(given)

    return a.length === b.length && timingSafeEqual(a, b)
}

const verify = (
    request: SignedRequest,
    options: {
        scope: SigningScope
        secret: string
        amzDate: string
        signedHeaders: string[]
        signature: string
        payloadHash: string
        excludeQuery: string | null
    },
): Buffer => {
    const scopeString = `${options.scope.date}/${options.scope.region}/${options.scope.service}/aws4_request`
    const signingKey = signingKeyFor(options.secret, options.scope)
    const query = canonicalQuery(request.rawQuery, options.excludeQuery)
    const headers = canonicalHeaders(request, options.signedHeaders)
    let lastCanonical = ''

    for (const uri of canonicalUris(request.rawPath)) {
        const canonical = [request.method, uri, query, headers, options.signedHeaders.join(';'), options.payloadHash]
            .join('\n')
        const stringToSign = ['AWS4-HMAC-SHA256', options.amzDate, scopeString, sha256Hex(canonical)].join('\n')
        const signature = hmac(signingKey, stringToSign).toString('hex')

        if (signaturesEqual(signature, options.signature.toLowerCase())) {
            return signingKey
        }

        lastCanonical = canonical
    }

    throw errors.signatureDoesNotMatch({
        AWSAccessKeyId: options.scope.accessKey,
        CanonicalRequest: lastCanonical,
    })
}

const payloadModeFor = (
    payloadHash: string,
    context: {
        signature: string
        signingKey: Buffer
        amzDate: string
        scope: SigningScope
    },
): PayloadMode => {
    const scope = `${context.scope.date}/${context.scope.region}/${context.scope.service}/aws4_request`

    switch (payloadHash) {
        case 'UNSIGNED-PAYLOAD':
            return {
                type: 'unsigned',
            }
        case 'STREAMING-UNSIGNED-PAYLOAD-TRAILER':
            return {
                type: 'streaming-unsigned',
            }
        case 'STREAMING-AWS4-HMAC-SHA256-PAYLOAD':
        case 'STREAMING-AWS4-HMAC-SHA256-PAYLOAD-TRAILER':
            return {
                type: 'streaming-signed',
                trailer: payloadHash.endsWith('TRAILER'),
                seedSignature: context.signature.toLowerCase(),
                signingKey: context.signingKey,
                amzDate: context.amzDate,
                scope,
            }
    }

    if (! /^[0-9a-f]{64}$/i.test(payloadHash)) {
        throw errors.invalidArgument('x-amz-content-sha256 must be UNSIGNED-PAYLOAD, a streaming payload or a '
            + 'SHA-256 hex digest', 'x-amz-content-sha256', payloadHash)
    }

    return {
        type: 'sha256',
        hash: payloadHash.toLowerCase(),
    }
}

const checkTime = (requestTime: number, now: number) => {
    if (Math.abs(now - requestTime) > maxSkewMs) {
        throw errors.requestTimeTooSkewed()
    }
}

const authenticateHeader = (
    request: SignedRequest,
    authorization: string,
    lookup: SecretLookup,
    now: number,
): Authentication => {
    if (! authorization.startsWith('AWS4-HMAC-SHA256 ')) {
        if (authorization.startsWith('AWS ')) {
            throw errors.invalidRequest('Signature Version 2 is not supported by Hayloft. Use Signature Version 4.')
        }

        throw errors.authorizationMalformed('Unsupported authorization type')
    }

    const fields = new Map(authorization.slice('AWS4-HMAC-SHA256 '.length).split(',').map((part) => {
        const separator = part.indexOf('=')

        return [part.slice(0, separator).trim(), part.slice(separator + 1).trim()]
    }))
    const credential = fields.get('Credential')
    const signedHeaders = fields.get('SignedHeaders')
    const signature = fields.get('Signature')

    if (credential === undefined || signedHeaders === undefined || signature === undefined) {
        throw errors.authorizationMalformed('The authorization header is malformed; it must contain Credential, '
            + 'SignedHeaders and Signature.')
    }

    const scope = parseScope(credential, errors.authorizationMalformed)
    const secret = lookup(scope.accessKey)

    if (secret === null) {
        throw errors.invalidAccessKeyId()
    }

    const amzDate = request.headers['x-amz-date']
    const dateHeader = typeof amzDate === 'string' ? amzDate : null
    const time = dateHeader === null
        ? Date.parse(request.headers.date ?? '')
        : parseAmzDate(dateHeader)

    if (time === null || Number.isNaN(time)) {
        throw errors.accessDenied('AWS authentication requires a valid Date or x-amz-date header')
    }

    checkTime(time, now)

    const payloadHeader = request.headers['x-amz-content-sha256']
    const payloadHash = typeof payloadHeader === 'string' ? payloadHeader : EMPTY_SHA256
    const amzDateValue = dateHeader ?? new Date(time).toISOString().replace(/[-:]|\.\d{3}/g, '')
    const signingKey = verify(request, {
        scope,
        secret,
        amzDate: amzDateValue,
        signedHeaders: signedHeaders.split(';'),
        signature,
        payloadHash,
        excludeQuery: null,
    })

    return {
        accessKey: scope.accessKey,
        presigned: false,
        payload: typeof payloadHeader === 'string'
            ? payloadModeFor(payloadHash, {
                signature,
                signingKey,
                amzDate: amzDateValue,
                scope,
            })
            : {
                type: 'unsigned',
            },
    }
}

const authenticateQuery = (request: SignedRequest, lookup: SecretLookup, now: number): Authentication => {
    const query = new Map(parseQuery(request.rawQuery))
    const algorithm = query.get('X-Amz-Algorithm')
    const credential = query.get('X-Amz-Credential')
    const amzDate = query.get('X-Amz-Date')
    const expires = query.get('X-Amz-Expires')
    const signedHeaders = query.get('X-Amz-SignedHeaders')
    const signature = query.get('X-Amz-Signature')

    if (algorithm !== 'AWS4-HMAC-SHA256') {
        throw errors.authorizationQueryMalformed('X-Amz-Algorithm only supports "AWS4-HMAC-SHA256"')
    }

    if (credential === undefined || amzDate === undefined || expires === undefined || signedHeaders === undefined
        || signature === undefined) {
        throw errors.authorizationQueryMalformed('Query-string authentication version 4 requires the '
            + 'X-Amz-Algorithm, X-Amz-Credential, X-Amz-Signature, X-Amz-Date, X-Amz-SignedHeaders, and '
            + 'X-Amz-Expires parameters.')
    }

    const scope = parseScope(credential, errors.authorizationQueryMalformed)
    const secret = lookup(scope.accessKey)

    if (secret === null) {
        throw errors.invalidAccessKeyId()
    }

    const time = parseAmzDate(amzDate)
    const lifetime = Number(expires)

    if (time === null) {
        throw errors.authorizationQueryMalformed('X-Amz-Date must be in the ISO8601 Long Format '
            + '"yyyyMMdd\'T\'HHmmss\'Z\'"')
    }

    if (! /^\d+$/.test(expires) || lifetime < 1 || lifetime > maxPresignSeconds) {
        throw errors.authorizationQueryMalformed('X-Amz-Expires must be between 1 and 604800 seconds')
    }

    if (time - now > maxSkewMs) {
        throw errors.requestTimeTooSkewed()
    }

    if (now > time + lifetime * 1000) {
        throw errors.expiredPresign()
    }

    const payloadHash = query.get('X-Amz-Content-Sha256') ?? 'UNSIGNED-PAYLOAD'

    verify(request, {
        scope,
        secret,
        amzDate,
        signedHeaders: signedHeaders.split(';'),
        signature,
        payloadHash,
        excludeQuery: 'X-Amz-Signature',
    })

    return {
        accessKey: scope.accessKey,
        presigned: true,
        payload: payloadHash === 'UNSIGNED-PAYLOAD'
            ? {
                type: 'unsigned',
            }
            : {
                type: 'sha256',
                hash: payloadHash.toLowerCase(),
            },
    }
}

export const authenticate = (
    request: SignedRequest,
    lookup: SecretLookup,
    now = Date.now(),
): Authentication | null => {
    const authorization = request.headers.authorization

    if (authorization !== undefined && authorization !== '') {
        return authenticateHeader(request, authorization, lookup, now)
    }

    if (/(^|&)X-Amz-Signature=/.test(request.rawQuery) || /(^|&)X-Amz-Credential=/.test(request.rawQuery)) {
        return authenticateQuery(request, lookup, now)
    }

    if (/(^|&)Signature=/.test(request.rawQuery) && /(^|&)AWSAccessKeyId=/.test(request.rawQuery)) {
        throw errors.invalidRequest('Signature Version 2 is not supported by Hayloft. Use Signature Version 4.')
    }

    return null
}

export type PresignOptions = {
    method: string
    endpoint: string
    path: string
    accessKey: string
    secret: string
    region: string
    expiresIn: number
    now?: number
}

export const presignUrl = (options: PresignOptions): string => {
    const now = new Date(options.now ?? Date.now())
    const amzDate = now.toISOString().replace(/[-:]|\.\d{3}/g, '')
    const date = amzDate.slice(0, 8)
    const scope = `${date}/${options.region}/s3/aws4_request`
    const url = new URL(options.endpoint)
    const rawPath = options.path.split('/').map((segment) => uriEncode(segment)).join('/')
    const params: Array<[string, string]> = [
        ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
        ['X-Amz-Credential', `${options.accessKey}/${scope}`],
        ['X-Amz-Date', amzDate],
        ['X-Amz-Expires', String(options.expiresIn)],
        ['X-Amz-SignedHeaders', 'host'],
    ]
    const rawQuery = params.map(([name, value]) => `${uriEncode(name)}=${uriEncode(value)}`).join('&')
    const query = canonicalQuery(rawQuery, null)
    const canonical = [options.method, rawPath, query, `host:${url.host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n')
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonical)].join('\n')
    const signature = hmac(signingKeyFor(options.secret, {
        date,
        region: options.region,
        service: 's3',
    }), stringToSign).toString('hex')

    return `${url.origin}${rawPath}?${query}&X-Amz-Signature=${signature}`
}

export const chunkStringToSign = (
    mode: Extract<PayloadMode, {
        type: 'streaming-signed'
    }>,
    previousSignature: string,
    chunkHash: string,
): string => {
    return ['AWS4-HMAC-SHA256-PAYLOAD', mode.amzDate, mode.scope, previousSignature, EMPTY_SHA256, chunkHash]
        .join('\n')
}

export const signChunk = (signingKey: Buffer, stringToSign: string): string => {
    return hmac(signingKey, stringToSign).toString('hex')
}

export const signaturesMatch = signaturesEqual
