import { describe, expect, it } from 'vitest'
import { ChunkedDecoder } from '../../src/s3/body.js'
import { authenticate, presignUrl, type SignedRequest } from '../../src/s3/sigv4.js'

const accessKey = 'AKIAIOSFODNN7EXAMPLE'
const secret = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'
const lookup = (key: string) => key === accessKey ? secret : null
const exampleTime = Date.UTC(2013, 4, 24, 0, 0, 0)

const request = (method: string, url: string, headers: Array<[string, string]>): SignedRequest => {
    const [rawPath, rawQuery = ''] = url.split('?')

    return {
        method,
        rawPath,
        rawQuery,
        headers: Object.fromEntries(headers.map(([name, value]) => [name.toLowerCase(), value])),
        rawHeaders: headers.flat(),
    }
}

describe('SigV4 with the examples from the AWS documentation', () => {
    it('accepts the GET object example', () => {
        const auth = authenticate(request('GET', '/test.txt', [
            ['Host', 'examplebucket.s3.amazonaws.com'],
            ['Range', 'bytes=0-9'],
            ['x-amz-content-sha256', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
            ['x-amz-date', '20130524T000000Z'],
            ['Authorization', `AWS4-HMAC-SHA256 Credential=${accessKey}/20130524/us-east-1/s3/aws4_request,`
                + 'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,'
                + 'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41'],
        ]), lookup, exampleTime)

        expect(auth?.accessKey).toBe(accessKey)
        expect(auth?.presigned).toBe(false)
    })

    it('rejects a changed header', () => {
        expect(() => authenticate(request('GET', '/test.txt', [
            ['Host', 'examplebucket.s3.amazonaws.com'],
            ['Range', 'bytes=0-10'],
            ['x-amz-content-sha256', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
            ['x-amz-date', '20130524T000000Z'],
            ['Authorization', `AWS4-HMAC-SHA256 Credential=${accessKey}/20130524/us-east-1/s3/aws4_request,`
                + 'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,'
                + 'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41'],
        ]), lookup, exampleTime)).toThrow(/signature we calculated/)
    })

    it('accepts the presigned URL example and rejects it once expired', () => {
        const url = '/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256'
            + `&X-Amz-Credential=${accessKey}%2F20130524%2Fus-east-1%2Fs3%2Faws4_request`
            + '&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host'
            + '&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404'
        const headers: Array<[string, string]> = [['Host', 'examplebucket.s3.amazonaws.com']]

        expect(authenticate(request('GET', url, headers), lookup, exampleTime)?.presigned).toBe(true)
        expect(() => authenticate(request('GET', url, headers), lookup, exampleTime + 86401 * 1000))
            .toThrow(/expired/)
    })

    it('rejects requests outside the allowed clock skew', () => {
        expect(() => authenticate(request('GET', '/test.txt', [
            ['Host', 'examplebucket.s3.amazonaws.com'],
            ['Range', 'bytes=0-9'],
            ['x-amz-content-sha256', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
            ['x-amz-date', '20130524T000000Z'],
            ['Authorization', `AWS4-HMAC-SHA256 Credential=${accessKey}/20130524/us-east-1/s3/aws4_request,`
                + 'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,'
                + 'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41'],
        ]), lookup, exampleTime + 16 * 60 * 1000)).toThrow(/too large/)
    })

    it('verifies the signed chunked upload example', async () => {
        const auth = authenticate(request('PUT', '/examplebucket/chunkObject.txt', [
            ['Host', 's3.amazonaws.com'],
            ['x-amz-date', '20130524T000000Z'],
            ['x-amz-storage-class', 'REDUCED_REDUNDANCY'],
            ['Authorization', `AWS4-HMAC-SHA256 Credential=${accessKey}/20130524/us-east-1/s3/aws4_request,`
                + 'SignedHeaders=content-encoding;content-length;host;x-amz-content-sha256;x-amz-date;'
                + 'x-amz-decoded-content-length;x-amz-storage-class,'
                + 'Signature=4f232c4386841ef735655705268965c44a0e4690baa4adea153f7db9fa80a0a9'],
            ['x-amz-content-sha256', 'STREAMING-AWS4-HMAC-SHA256-PAYLOAD'],
            ['Content-Encoding', 'aws-chunked'],
            ['x-amz-decoded-content-length', '66560'],
            ['Content-Length', '66824'],
        ]), lookup, exampleTime)

        expect(auth?.payload.type).toBe('streaming-signed')

        const chunks: Array<[number, string]> = [
            [65536, 'ad80c730a21e5b8d04586a2213dd63b9a0e99e0e2307b0ade35a65485a288648'],
            [1024, '0055627c9e194cb4542bae2aa5492e3c1575bbb81b612b7d234b86a503ef5497'],
            [0, 'b6c6ea8a5354eaf15b3cb7646744f4275b71ea724fed81ceb9323e279d449df9'],
        ]
        const encode = (tamper: boolean) => Buffer.concat(chunks.map(([size, signature]) => Buffer.concat([
            Buffer.from(`${size.toString(16)};chunk-signature=${signature}\r\n`),
            Buffer.alloc(size, tamper && size === 1024 ? 'b' : 'a'),
            Buffer.from('\r\n'),
        ])))
        const decode = async (body: Buffer) => {
            if (auth?.payload.type !== 'streaming-signed') {
                throw new Error('expected a streaming payload')
            }

            const decoder = new ChunkedDecoder(auth.payload)
            const parts: Buffer[] = []
            decoder.on('data', (part: Buffer) => parts.push(part))
            await new Promise<void>((resolve, reject) => {
                decoder.on('end', resolve)
                decoder.on('error', reject)
                decoder.end(body)
            })

            return Buffer.concat(parts)
        }

        expect(encode(false).length).toBe(66824)
        expect((await decode(encode(false))).equals(Buffer.alloc(66560, 'a'))).toBe(true)
        await expect(decode(encode(true))).rejects.toThrow(/signature/)
    })

    it('creates presigned URLs that it accepts itself', () => {
        const now = Date.UTC(2026, 0, 1)
        const url = new URL(presignUrl({
            method: 'GET',
            endpoint: 'http://localhost:9000',
            path: '/bucket/a folder/ž+file.txt',
            accessKey,
            secret,
            region: 'eu-central-1',
            expiresIn: 60,
            now,
        }))

        expect(authenticate(request('GET', `${url.pathname}${url.search}`, [['Host', url.host]]), lookup, now)
            ?.accessKey).toBe(accessKey)
    })
})
