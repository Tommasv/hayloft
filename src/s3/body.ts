import { createHash, type Hash } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { Transform, type Readable, type TransformCallback } from 'node:stream'
import { createChecksum, isChecksumAlgorithm, type Checksum, type ChecksumAlgorithm } from './checksums.js'
import { errors, S3Error } from './errors.js'
import { chunkStringToSign, EMPTY_SHA256, sha256Hex, signaturesMatch, signChunk, type PayloadMode } from './sigv4.js'

type StreamingSigned = Extract<PayloadMode, {
    type: 'streaming-signed'
}>

const maxLine = 64 * 1024

export class ChunkedDecoder extends Transform {
    readonly trailers = new Map<string, string>()
    private buffer: Buffer = Buffer.alloc(0)
    private state: 'header' | 'data' | 'data-end' | 'trailer' | 'done' = 'header'
    private remaining = 0
    private chunkSignature: string | null = null
    private previousSignature: string
    private chunkHash: Hash | null = null
    private trailerLines: string[] = []

    constructor(private readonly signed: StreamingSigned | null) {
        super()
        this.previousSignature = signed?.seedSignature ?? ''
    }

    override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
        try {
            this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk])
            this.process()
            callback()
        } catch (error) {
            callback(error as Error)
        }
    }

    override _flush(callback: TransformCallback): void {
        if (this.state !== 'done' && ! (this.state === 'trailer' && this.buffer.length === 0)) {
            callback(errors.incompleteBody())

            return
        }

        try {
            this.finishTrailers()
            callback()
        } catch (error) {
            callback(error as Error)
        }
    }

    private readLine(): string | null {
        const end = this.buffer.indexOf('\r\n')

        if (end === -1) {
            if (this.buffer.length > maxLine) {
                throw errors.invalidRequest('The aws-chunked body has a line that is too long.')
            }

            return null
        }

        const line = this.buffer.subarray(0, end).toString('latin1')
        this.buffer = this.buffer.subarray(end + 2)

        return line
    }

    private process(): void {
        while (this.buffer.length > 0) {
            if (this.state === 'header') {
                const line = this.readLine()

                if (line === null) {
                    return
                }

                this.startChunk(line)
                continue
            }

            if (this.state === 'data') {
                const take = Math.min(this.remaining, this.buffer.length)
                const data = this.buffer.subarray(0, take)
                this.buffer = this.buffer.subarray(take)
                this.remaining -= take
                this.chunkHash?.update(data)
                this.push(data)

                if (this.remaining === 0) {
                    this.endChunk()
                    this.state = 'data-end'
                }

                continue
            }

            if (this.state === 'data-end') {
                if (this.buffer.length < 2) {
                    return
                }

                if (this.buffer[0] !== 13 || this.buffer[1] !== 10) {
                    throw errors.invalidRequest('The aws-chunked body is malformed.')
                }

                this.buffer = this.buffer.subarray(2)
                this.state = 'header'
                continue
            }

            if (this.state === 'trailer') {
                const line = this.readLine()

                if (line === null) {
                    return
                }

                if (line === '') {
                    this.state = 'done'
                    continue
                }

                this.trailerLines.push(line)
                continue
            }

            this.buffer = Buffer.alloc(0)
        }
    }

    private startChunk(line: string): void {
        const [sizeText, ...extensions] = line.split(';')
        const size = Number.parseInt(sizeText.trim(), 16)

        if (! /^[0-9a-fA-F]+$/.test(sizeText.trim()) || Number.isNaN(size)) {
            throw errors.invalidRequest('The aws-chunked body has an invalid chunk size.')
        }

        this.chunkSignature = null

        for (const extension of extensions) {
            const [name, value] = extension.split('=')

            if (name.trim() === 'chunk-signature') {
                this.chunkSignature = (value ?? '').trim().toLowerCase()
            }
        }

        if (this.signed !== null && this.chunkSignature === null) {
            throw errors.signatureDoesNotMatch()
        }

        this.remaining = size
        this.chunkHash = this.signed === null ? null : createHash('sha256')

        if (size === 0) {
            this.endChunk()
            this.state = 'trailer'

            return
        }

        this.state = 'data'
    }

    private endChunk(): void {
        if (this.signed === null || this.chunkHash === null || this.chunkSignature === null) {
            return
        }

        const expected = signChunk(this.signed.signingKey,
            chunkStringToSign(this.signed, this.previousSignature, this.chunkHash.digest('hex')))

        if (! signaturesMatch(expected, this.chunkSignature)) {
            throw errors.signatureDoesNotMatch()
        }

        this.previousSignature = expected
    }

    private finishTrailers(): void {
        let trailerSignature: string | null = null
        const signedLines: string[] = []

        for (const line of this.trailerLines) {
            const separator = line.indexOf(':')

            if (separator === -1) {
                throw errors.invalidRequest('The aws-chunked trailer is malformed.')
            }

            const name = line.slice(0, separator).trim().toLowerCase()
            const value = line.slice(separator + 1).trim()

            if (name === 'x-amz-trailer-signature') {
                trailerSignature = value.toLowerCase()
                continue
            }

            this.trailers.set(name, value)
            signedLines.push(`${name}:${value}\n`)
        }

        if (this.signed === null || ! this.signed.trailer) {
            return
        }

        if (trailerSignature === null) {
            throw errors.signatureDoesNotMatch()
        }

        const stringToSign = ['AWS4-HMAC-SHA256-TRAILER', this.signed.amzDate, this.signed.scope,
            this.previousSignature, sha256Hex(signedLines.join(''))].join('\n')

        if (! signaturesMatch(signChunk(this.signed.signingKey, stringToSign), trailerSignature)) {
            throw errors.signatureDoesNotMatch()
        }
    }
}

export type BodyResult = {
    size: number
    md5: Buffer
    checksum: {
        algorithm: ChecksumAlgorithm
        value: string
    } | null
}

export type BodyOptions = {
    maxSize: number
}

class BodyVerifier extends Transform {
    result: BodyResult | null = null
    private size = 0
    private readonly md5 = createHash('md5')
    private readonly sha256: Hash | null
    private readonly checksum: Checksum | null

    constructor(
        private readonly expectations: {
            sha256: string | null
            md5: string | null
            length: number | null
            algorithm: ChecksumAlgorithm | null
            checksumValue: () => string | null
            maxSize: number
        },
    ) {
        super()
        this.sha256 = expectations.sha256 === null ? null : createHash('sha256')
        this.checksum = expectations.algorithm === null ? null : createChecksum(expectations.algorithm)
    }

    override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
        this.size += chunk.length

        if (this.size > this.expectations.maxSize) {
            callback(errors.entityTooLarge(this.expectations.maxSize))

            return
        }

        this.md5.update(chunk)
        this.sha256?.update(chunk)
        this.checksum?.update(chunk)
        callback(null, chunk)
    }

    override _flush(callback: TransformCallback): void {
        const md5 = this.md5.digest()

        if (this.expectations.length !== null && this.expectations.length !== this.size) {
            callback(errors.incompleteBody())

            return
        }

        if (this.sha256 !== null && this.sha256.digest('hex') !== this.expectations.sha256) {
            callback(errors.contentSha256Mismatch())

            return
        }

        if (this.expectations.md5 !== null && md5.toString('base64') !== this.expectations.md5) {
            callback(errors.badDigest())

            return
        }

        let checksum: BodyResult['checksum'] = null

        if (this.checksum !== null && this.expectations.algorithm !== null) {
            const value = this.checksum.digest().toString('base64')
            const expected = this.expectations.checksumValue()

            if (expected !== null && expected !== value) {
                callback(errors.checksumMismatch(this.expectations.algorithm))

                return
            }

            checksum = {
                algorithm: this.expectations.algorithm,
                value,
            }
        }

        this.result = {
            size: this.size,
            md5,
            checksum,
        }
        callback()
    }
}

const header = (request: IncomingMessage, name: string): string | null => {
    const value = request.headers[name]

    return typeof value === 'string' && value !== '' ? value : null
}

const requestedAlgorithm = (request: IncomingMessage): ChecksumAlgorithm | null => {
    for (const name of Object.keys(request.headers)) {
        const match = /^x-amz-checksum-([a-z0-9]+)$/.exec(name)

        if (match !== null && isChecksumAlgorithm(match[1])) {
            return match[1]
        }
    }

    const trailer = header(request, 'x-amz-trailer')
    const trailerMatch = trailer === null ? null : /^x-amz-checksum-([a-z0-9]+)$/.exec(trailer.trim().toLowerCase())

    if (trailerMatch !== null && isChecksumAlgorithm(trailerMatch[1])) {
        return trailerMatch[1]
    }

    const sdk = header(request, 'x-amz-sdk-checksum-algorithm')?.toLowerCase() ?? null

    return sdk !== null && isChecksumAlgorithm(sdk) ? sdk : null
}

export type Body = {
    stream: Readable
    result(): BodyResult
}

export const openBody = (request: IncomingMessage, payload: PayloadMode, options: BodyOptions): Body => {
    const contentEncoding = header(request, 'content-encoding') ?? ''
    const streaming = payload.type === 'streaming-signed' || payload.type === 'streaming-unsigned'
        || contentEncoding.split(',').map((part) => part.trim()).includes('aws-chunked')
    const decoder = streaming ? new ChunkedDecoder(payload.type === 'streaming-signed' ? payload : null) : null
    const md5Header = header(request, 'content-md5')

    if (md5Header !== null && Buffer.from(md5Header, 'base64').length !== 16) {
        throw errors.invalidDigest()
    }

    const decodedLength = header(request, 'x-amz-decoded-content-length')
    const contentLength = header(request, 'content-length')
    const lengthText = streaming ? decodedLength : contentLength
    const length = lengthText === null ? null : Number(lengthText)

    if (length !== null && (! Number.isSafeInteger(length) || length < 0)) {
        throw errors.invalidArgument('The content length is not valid.', 'Content-Length', lengthText ?? '')
    }

    if (length !== null && length > options.maxSize) {
        throw errors.entityTooLarge(options.maxSize)
    }

    const algorithm = requestedAlgorithm(request)
    const verifier = new BodyVerifier({
        sha256: payload.type === 'sha256' && payload.hash !== EMPTY_SHA256 ? payload.hash : null,
        md5: md5Header,
        length,
        algorithm,
        checksumValue: () => algorithm === null
            ? null
            : header(request, `x-amz-checksum-${algorithm}`) ?? decoder?.trailers.get(`x-amz-checksum-${algorithm}`)
                ?? null,
        maxSize: options.maxSize,
    })

    if (payload.type === 'sha256' && payload.hash === EMPTY_SHA256 && length !== null && length > 0) {
        throw errors.contentSha256Mismatch()
    }

    const forward = (error: Error) => verifier.destroy(error)

    request.on('error', forward)

    if (decoder === null) {
        request.pipe(verifier)
    } else {
        decoder.on('error', forward)
        request.pipe(decoder).pipe(verifier)
    }

    return {
        stream: verifier,
        result() {
            if (verifier.result === null) {
                throw errors.incompleteBody()
            }

            return verifier.result
        },
    }
}

export const readSmallBody = async (request: IncomingMessage, payload: PayloadMode, limit = 2 * 1024 * 1024) => {
    const body = openBody(request, payload, {
        maxSize: limit,
    })
    const chunks: Buffer[] = []

    for await (const chunk of body.stream) {
        chunks.push(chunk as Buffer)
    }

    return Buffer.concat(chunks)
}

export const isS3Error = (error: unknown): error is S3Error => error instanceof S3Error
