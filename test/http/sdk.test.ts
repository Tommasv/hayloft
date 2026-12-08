import {
    AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CopyObjectCommand, CreateBucketCommand,
    CreateMultipartUploadCommand, DeleteBucketCommand, DeleteObjectCommand, DeleteObjectsCommand,
    GetBucketLocationCommand, GetObjectAclCommand, GetObjectCommand, HeadBucketCommand, HeadObjectCommand,
    ListBucketsCommand, ListMultipartUploadsCommand, ListObjectsCommand, ListObjectsV2Command, ListPartsCommand,
    PutObjectAclCommand, PutObjectCommand, S3Client, S3ServiceException, UploadPartCommand,
} from '@aws-sdk/client-s3'
import { Upload } from '@aws-sdk/lib-storage'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startHayloft, type TestHayloft } from '../helpers.js'

let server: TestHayloft
let s3: S3Client

const errorOf = async (promise: Promise<unknown>): Promise<S3ServiceException> => {
    try {
        await promise
    } catch (error) {
        if (error instanceof S3ServiceException) {
            return error
        }

        throw error
    }

    throw new Error('Expected the request to fail')
}

const text = async (body: unknown): Promise<string> => {
    return (body as {
        transformToString(): Promise<string>
    }).transformToString()
}

beforeAll(async () => {
    server = await startHayloft()
    s3 = server.client()
    await s3.send(new CreateBucketCommand({
        Bucket: 'media',
    }))
})

afterAll(async () => {
    await server.close()
})

describe('buckets', () => {
    it('creates, lists, heads and deletes buckets', async () => {
        await s3.send(new CreateBucketCommand({
            Bucket: 'temporary',
        }))

        const list = await s3.send(new ListBucketsCommand({}))
        expect(list.Buckets?.map((bucket) => bucket.Name)).toEqual(['media', 'temporary'])

        const head = await s3.send(new HeadBucketCommand({
            Bucket: 'temporary',
        }))
        expect(head.BucketRegion).toBe('us-east-1')

        const location = await s3.send(new GetBucketLocationCommand({
            Bucket: 'temporary',
        }))
        expect(location.LocationConstraint ?? '').toBe('')

        const duplicate = await errorOf(s3.send(new CreateBucketCommand({
            Bucket: 'temporary',
        })))
        expect(duplicate.name).toBe('BucketAlreadyOwnedByYou')

        await s3.send(new PutObjectCommand({
            Bucket: 'temporary',
            Key: 'file.txt',
            Body: 'x',
        }))
        expect((await errorOf(s3.send(new DeleteBucketCommand({
            Bucket: 'temporary',
        })))).name).toBe('BucketNotEmpty')

        await s3.send(new DeleteObjectCommand({
            Bucket: 'temporary',
            Key: 'file.txt',
        }))
        await s3.send(new DeleteBucketCommand({
            Bucket: 'temporary',
        }))

        const missing = await errorOf(s3.send(new HeadBucketCommand({
            Bucket: 'temporary',
        })))
        expect(missing.$metadata.httpStatusCode).toBe(404)
    })

    it('rejects invalid bucket names', async () => {
        const error = await errorOf(s3.send(new CreateBucketCommand({
            Bucket: 'Not_Valid',
        })))
        expect(error.name).toBe('InvalidBucketName')
    })
})

describe('objects', () => {
    it('stores content, metadata and headers', async () => {
        const put = await s3.send(new PutObjectCommand({
            Bucket: 'media',
            Key: 'docs/readme.txt',
            Body: 'hello hayloft',
            ContentType: 'text/plain; charset=utf-8',
            CacheControl: 'max-age=60',
            ContentDisposition: 'attachment; filename="readme.txt"',
            Metadata: {
                author: 'tester',
                'Project-Name': 'demo',
            },
        }))
        expect(put.ETag).toBe(`"${createHash('md5').update('hello hayloft').digest('hex')}"`)

        const get = await s3.send(new GetObjectCommand({
            Bucket: 'media',
            Key: 'docs/readme.txt',
        }))
        expect(await text(get.Body)).toBe('hello hayloft')
        expect(get.ContentType).toBe('text/plain; charset=utf-8')
        expect(get.CacheControl).toBe('max-age=60')
        expect(get.ContentDisposition).toBe('attachment; filename="readme.txt"')
        expect(get.Metadata).toEqual({
            author: 'tester',
            'project-name': 'demo',
        })
        expect(get.ContentLength).toBe(13)
        expect(get.ETag).toBe(put.ETag)

        const head = await s3.send(new HeadObjectCommand({
            Bucket: 'media',
            Key: 'docs/readme.txt',
        }))
        expect(head.ContentLength).toBe(13)
        expect(head.LastModified).toBeInstanceOf(Date)
    })

    it('handles keys with spaces, unicode and special characters', async () => {
        const keys = ['a folder/ž lu+ť kůň.txt', 'weird/?&=#%;.json', 'trailing space ', 'x//double/slash']

        for (const key of keys) {
            await s3.send(new PutObjectCommand({
                Bucket: 'media',
                Key: key,
                Body: key,
            }))
            const get = await s3.send(new GetObjectCommand({
                Bucket: 'media',
                Key: key,
            }))
            expect(await text(get.Body)).toBe(key)
        }

        const list = await s3.send(new ListObjectsV2Command({
            Bucket: 'media',
            Prefix: 'a folder/',
        }))
        expect(list.Contents?.map((item) => item.Key)).toEqual(['a folder/ž lu+ť kůň.txt'])
    })

    it('serves ranges and conditional requests', async () => {
        await s3.send(new PutObjectCommand({
            Bucket: 'media',
            Key: 'range.txt',
            Body: '0123456789',
        }))

        const range = await s3.send(new GetObjectCommand({
            Bucket: 'media',
            Key: 'range.txt',
            Range: 'bytes=2-5',
        }))
        expect(await text(range.Body)).toBe('2345')
        expect(range.ContentRange).toBe('bytes 2-5/10')

        const suffix = await s3.send(new GetObjectCommand({
            Bucket: 'media',
            Key: 'range.txt',
            Range: 'bytes=-3',
        }))
        expect(await text(suffix.Body)).toBe('789')

        const invalid = await errorOf(s3.send(new GetObjectCommand({
            Bucket: 'media',
            Key: 'range.txt',
            Range: 'bytes=20-30',
        })))
        expect(invalid.name).toBe('InvalidRange')

        const head = await s3.send(new HeadObjectCommand({
            Bucket: 'media',
            Key: 'range.txt',
        }))
        const notModified = await errorOf(s3.send(new GetObjectCommand({
            Bucket: 'media',
            Key: 'range.txt',
            IfNoneMatch: head.ETag,
        })))
        expect(notModified.$metadata.httpStatusCode).toBe(304)

        const failed = await errorOf(s3.send(new GetObjectCommand({
            Bucket: 'media',
            Key: 'range.txt',
            IfMatch: '"nope"',
        })))
        expect(failed.$metadata.httpStatusCode).toBe(412)
    })

    it('supports conditional writes', async () => {
        await s3.send(new PutObjectCommand({
            Bucket: 'media',
            Key: 'once.txt',
            Body: 'first',
            IfNoneMatch: '*',
        }))
        const error = await errorOf(s3.send(new PutObjectCommand({
            Bucket: 'media',
            Key: 'once.txt',
            Body: 'second',
            IfNoneMatch: '*',
        })))
        expect(error.$metadata.httpStatusCode).toBe(412)
    })

    it('answers NoSuchKey and NoSuchBucket', async () => {
        expect((await errorOf(s3.send(new GetObjectCommand({
            Bucket: 'media',
            Key: 'missing.txt',
        })))).name).toBe('NoSuchKey')
        expect((await errorOf(s3.send(new GetObjectCommand({
            Bucket: 'nothing-here',
            Key: 'missing.txt',
        })))).name).toBe('NoSuchBucket')
    })

    it('copies objects with copied or replaced metadata', async () => {
        await s3.send(new PutObjectCommand({
            Bucket: 'media',
            Key: 'source.json',
            Body: '{"a":1}',
            ContentType: 'application/json',
            Metadata: {
                origin: 'source',
            },
        }))
        await s3.send(new CopyObjectCommand({
            Bucket: 'media',
            Key: 'copies/copy.json',
            CopySource: 'media/source.json',
        }))

        const copied = await s3.send(new HeadObjectCommand({
            Bucket: 'media',
            Key: 'copies/copy.json',
        }))
        expect(copied.ContentType).toBe('application/json')
        expect(copied.Metadata).toEqual({
            origin: 'source',
        })

        await s3.send(new CopyObjectCommand({
            Bucket: 'media',
            Key: 'copies/replaced.json',
            CopySource: encodeURIComponent('media/source.json'),
            MetadataDirective: 'REPLACE',
            ContentType: 'text/plain',
            Metadata: {
                origin: 'replaced',
            },
        }))

        const replaced = await s3.send(new HeadObjectCommand({
            Bucket: 'media',
            Key: 'copies/replaced.json',
        }))
        expect(replaced.ContentType).toBe('text/plain')
        expect(replaced.Metadata).toEqual({
            origin: 'replaced',
        })

        const self = await errorOf(s3.send(new CopyObjectCommand({
            Bucket: 'media',
            Key: 'source.json',
            CopySource: 'media/source.json',
        })))
        expect(self.name).toBe('InvalidRequest')
    })

    it('deletes one or many objects', async () => {
        for (const key of ['del/a', 'del/b', 'del/c']) {
            await s3.send(new PutObjectCommand({
                Bucket: 'media',
                Key: key,
                Body: key,
            }))
        }

        await s3.send(new DeleteObjectCommand({
            Bucket: 'media',
            Key: 'del/a',
        }))
        const result = await s3.send(new DeleteObjectsCommand({
            Bucket: 'media',
            Delete: {
                Objects: [{
                    Key: 'del/b',
                }, {
                    Key: 'del/c',
                }, {
                    Key: 'del/never-existed',
                }],
            },
        }))
        expect(result.Deleted?.map((item) => item.Key).sort()).toEqual(['del/b', 'del/c', 'del/never-existed'])

        const list = await s3.send(new ListObjectsV2Command({
            Bucket: 'media',
            Prefix: 'del/',
        }))
        expect(list.KeyCount).toBe(0)
    })

    it('verifies checksums and returns them on request', async () => {
        for (const algorithm of ['CRC32', 'CRC32C', 'CRC64NVME', 'SHA1', 'SHA256'] as const) {
            const key = `checksums/${algorithm}.txt`
            const put = await s3.send(new PutObjectCommand({
                Bucket: 'media',
                Key: key,
                Body: `checksum ${algorithm}`,
                ChecksumAlgorithm: algorithm,
            }))
            expect(put.ETag).toBeDefined()

            const get = await s3.send(new GetObjectCommand({
                Bucket: 'media',
                Key: key,
                ChecksumMode: 'ENABLED',
            }))
            expect(await text(get.Body)).toBe(`checksum ${algorithm}`)
            expect(get[`Checksum${algorithm}`]).toBeTruthy()
        }

        const wrong = await errorOf(s3.send(new PutObjectCommand({
            Bucket: 'media',
            Key: 'checksums/wrong.txt',
            Body: 'content',
            ChecksumCRC32: 'AAAAAA==',
        })))
        expect(wrong.name).toBe('BadDigest')
    })

    it('accepts streamed bodies sent with aws-chunked trailers', async () => {
        const body = Buffer.alloc(300 * 1024, 'z')
        await s3.send(new PutObjectCommand({
            Bucket: 'media',
            Key: 'streamed.bin',
            Body: Readable.from([body.subarray(0, 100000), body.subarray(100000)]),
            ContentLength: body.length,
        }))

        const get = await s3.send(new GetObjectCommand({
            Bucket: 'media',
            Key: 'streamed.bin',
        }))
        const bytes = Buffer.from(await (get.Body as {
            transformToByteArray(): Promise<Uint8Array>
        }).transformToByteArray())
        expect(bytes.equals(body)).toBe(true)

        const logged = server.hayloft.services.requestLog.list({
            key: 'streamed.bin',
            operation: 'PutObject',
        })[0]
        expect(logged.requestHeaders['content-encoding']).toContain('aws-chunked')
        expect(logged.bytesIn).toBe(body.length)
    })

    it('manages object ACLs', async () => {
        await s3.send(new PutObjectCommand({
            Bucket: 'media',
            Key: 'acl.txt',
            Body: 'acl',
            ACL: 'public-read',
        }))

        const acl = await s3.send(new GetObjectAclCommand({
            Bucket: 'media',
            Key: 'acl.txt',
        }))
        expect(acl.Grants?.some((grant) => grant.Grantee?.URI === 'http://acs.amazonaws.com/groups/global/AllUsers'
            && grant.Permission === 'READ')).toBe(true)

        await s3.send(new PutObjectAclCommand({
            Bucket: 'media',
            Key: 'acl.txt',
            ACL: 'private',
        }))
        const after = await s3.send(new GetObjectAclCommand({
            Bucket: 'media',
            Key: 'acl.txt',
        }))
        expect(after.Grants).toHaveLength(1)
    })
})

describe('listing', () => {
    beforeAll(async () => {
        await s3.send(new CreateBucketCommand({
            Bucket: 'listing',
        }))

        const keys = ['a.txt', 'b/1.txt', 'b/2.txt', 'b/c/3.txt', 'd.txt']

        for (let index = 0; index < 25; index++) {
            keys.push(`many/item-${String(index).padStart(2, '0')}.txt`)
        }

        for (const key of keys) {
            await s3.send(new PutObjectCommand({
                Bucket: 'listing',
                Key: key,
                Body: key,
            }))
        }
    })

    it('groups keys by delimiter', async () => {
        const root = await s3.send(new ListObjectsV2Command({
            Bucket: 'listing',
            Delimiter: '/',
        }))
        expect(root.Contents?.map((item) => item.Key)).toEqual(['a.txt', 'd.txt'])
        expect(root.CommonPrefixes?.map((item) => item.Prefix)).toEqual(['b/', 'many/'])

        const folder = await s3.send(new ListObjectsV2Command({
            Bucket: 'listing',
            Delimiter: '/',
            Prefix: 'b/',
        }))
        expect(folder.Contents?.map((item) => item.Key)).toEqual(['b/1.txt', 'b/2.txt'])
        expect(folder.CommonPrefixes?.map((item) => item.Prefix)).toEqual(['b/c/'])
    })

    it('pages with continuation tokens', async () => {
        const keys: string[] = []
        let token: string | undefined
        let pages = 0

        do {
            const page = await s3.send(new ListObjectsV2Command({
                Bucket: 'listing',
                Prefix: 'many/',
                MaxKeys: 10,
                ContinuationToken: token,
            }))
            keys.push(...(page.Contents ?? []).map((item) => item.Key as string))
            token = page.NextContinuationToken
            pages++
        } while (token !== undefined)

        expect(pages).toBe(3)
        expect(keys).toHaveLength(25)
        expect(new Set(keys).size).toBe(25)
    })

    it('pages common prefixes and keys together', async () => {
        const seen: string[] = []
        let token: string | undefined

        do {
            const page = await s3.send(new ListObjectsV2Command({
                Bucket: 'listing',
                Delimiter: '/',
                MaxKeys: 1,
                ContinuationToken: token,
            }))
            seen.push(...(page.Contents ?? []).map((item) => item.Key as string),
                ...(page.CommonPrefixes ?? []).map((item) => item.Prefix as string))
            token = page.NextContinuationToken
        } while (token !== undefined)

        expect(seen).toEqual(['a.txt', 'b/', 'd.txt', 'many/'])
    })

    it('supports list v1 with markers and start-after', async () => {
        const first = await s3.send(new ListObjectsCommand({
            Bucket: 'listing',
            MaxKeys: 2,
        }))
        expect(first.Contents?.map((item) => item.Key)).toEqual(['a.txt', 'b/1.txt'])
        expect(first.IsTruncated).toBe(true)

        const second = await s3.send(new ListObjectsCommand({
            Bucket: 'listing',
            MaxKeys: 2,
            Marker: 'b/1.txt',
        }))
        expect(second.Contents?.map((item) => item.Key)).toEqual(['b/2.txt', 'b/c/3.txt'])

        const after = await s3.send(new ListObjectsV2Command({
            Bucket: 'listing',
            StartAfter: 'many/item-23.txt',
        }))
        expect(after.Contents?.map((item) => item.Key)).toEqual(['many/item-24.txt'])
    })
})

describe('multipart uploads', () => {
    it('uploads a large file in parts with lib-storage', async () => {
        const body = Buffer.alloc(12 * 1024 * 1024)

        for (let index = 0; index < body.length; index += 4) {
            body.writeUInt32LE(index, index)
        }

        const upload = new Upload({
            client: s3,
            params: {
                Bucket: 'media',
                Key: 'large/file.bin',
                Body: body,
                ContentType: 'application/x-test',
            },
            partSize: 5 * 1024 * 1024,
        })
        const result = await upload.done()
        expect(result.ETag).toMatch(/-3"$/)

        const get = await s3.send(new GetObjectCommand({
            Bucket: 'media',
            Key: 'large/file.bin',
        }))
        const bytes = Buffer.from(await (get.Body as {
            transformToByteArray(): Promise<Uint8Array>
        }).transformToByteArray())
        expect(bytes.equals(body)).toBe(true)
        expect(get.ContentType).toBe('application/x-test')

        const part = await s3.send(new GetObjectCommand({
            Bucket: 'media',
            Key: 'large/file.bin',
            PartNumber: 2,
        }))
        expect(part.ContentLength).toBe(5 * 1024 * 1024)
        expect(part.PartsCount).toBe(3)
    })

    it('lists, validates and aborts uploads', async () => {
        const created = await s3.send(new CreateMultipartUploadCommand({
            Bucket: 'media',
            Key: 'parts.bin',
        }))
        const uploadId = created.UploadId as string
        const first = await s3.send(new UploadPartCommand({
            Bucket: 'media',
            Key: 'parts.bin',
            UploadId: uploadId,
            PartNumber: 1,
            Body: 'small',
        }))
        const second = await s3.send(new UploadPartCommand({
            Bucket: 'media',
            Key: 'parts.bin',
            UploadId: uploadId,
            PartNumber: 2,
            Body: 'end',
        }))

        const parts = await s3.send(new ListPartsCommand({
            Bucket: 'media',
            Key: 'parts.bin',
            UploadId: uploadId,
        }))
        expect(parts.Parts?.map((part) => part.PartNumber)).toEqual([1, 2])

        const uploads = await s3.send(new ListMultipartUploadsCommand({
            Bucket: 'media',
        }))
        expect(uploads.Uploads?.map((upload) => upload.UploadId)).toContain(uploadId)

        const tooSmall = await errorOf(s3.send(new CompleteMultipartUploadCommand({
            Bucket: 'media',
            Key: 'parts.bin',
            UploadId: uploadId,
            MultipartUpload: {
                Parts: [{
                    PartNumber: 1,
                    ETag: first.ETag,
                }, {
                    PartNumber: 2,
                    ETag: second.ETag,
                }],
            },
        })))
        expect(tooSmall.name).toBe('EntityTooSmall')

        const wrongPart = await errorOf(s3.send(new CompleteMultipartUploadCommand({
            Bucket: 'media',
            Key: 'parts.bin',
            UploadId: uploadId,
            MultipartUpload: {
                Parts: [{
                    PartNumber: 1,
                    ETag: '"0000"',
                }],
            },
        })))
        expect(wrongPart.name).toBe('InvalidPart')

        const single = await s3.send(new CompleteMultipartUploadCommand({
            Bucket: 'media',
            Key: 'parts.bin',
            UploadId: uploadId,
            MultipartUpload: {
                Parts: [{
                    PartNumber: 2,
                    ETag: second.ETag,
                }],
            },
        }))
        expect(single.ETag).toMatch(/-1"$/)

        const created2 = await s3.send(new CreateMultipartUploadCommand({
            Bucket: 'media',
            Key: 'aborted.bin',
        }))
        await s3.send(new AbortMultipartUploadCommand({
            Bucket: 'media',
            Key: 'aborted.bin',
            UploadId: created2.UploadId,
        }))
        const gone = await errorOf(s3.send(new ListPartsCommand({
            Bucket: 'media',
            Key: 'aborted.bin',
            UploadId: created2.UploadId,
        })))
        expect(gone.name).toBe('NoSuchUpload')
    })
})

describe('authentication', () => {
    it('rejects a wrong secret and an unknown key', async () => {
        const wrongSecret = await errorOf(server.client({
            secret: 'not-the-secret',
        }).send(new ListBucketsCommand({})))
        expect(wrongSecret.name).toBe('SignatureDoesNotMatch')

        const unknown = await errorOf(server.client({
            accessKey: 'nobody',
        }).send(new ListBucketsCommand({})))
        expect(unknown.name).toBe('InvalidAccessKeyId')
    })

    it('accepts any region in the signature', async () => {
        const list = await server.client({
            region: 'eu-central-1',
        }).send(new ListBucketsCommand({}))
        expect(list.Buckets?.length).toBeGreaterThan(0)
    })

    it('serves presigned GET and PUT URLs', async () => {
        const putUrl = await getSignedUrl(s3, new PutObjectCommand({
            Bucket: 'media',
            Key: 'presigned/upload.txt',
            ContentType: 'text/plain',
        }), {
            expiresIn: 60,
        })
        const put = await fetch(putUrl, {
            method: 'PUT',
            body: 'from the browser',
            headers: {
                'Content-Type': 'text/plain',
            },
        })
        expect(put.status).toBe(200)

        const getUrl = await getSignedUrl(s3, new GetObjectCommand({
            Bucket: 'media',
            Key: 'presigned/upload.txt',
            ResponseContentDisposition: 'attachment; filename="x.txt"',
        }), {
            expiresIn: 60,
        })
        const get = await fetch(getUrl)
        expect(await get.text()).toBe('from the browser')
        expect(get.headers.get('content-disposition')).toBe('attachment; filename="x.txt"')

        const tampered = await fetch(getUrl.replace('upload.txt', 'other.txt'))
        expect(tampered.status).toBe(403)
        expect(await tampered.text()).toContain('SignatureDoesNotMatch')
    })

    it('allows anonymous reads only for public objects and buckets', async () => {
        await s3.send(new PutObjectCommand({
            Bucket: 'media',
            Key: 'private.txt',
            Body: 'secret',
        }))
        const denied = await fetch(`${server.endpoint}/media/private.txt`)
        expect(denied.status).toBe(403)
        expect(await denied.text()).toContain('<Code>AccessDenied</Code>')

        await s3.send(new PutObjectAclCommand({
            Bucket: 'media',
            Key: 'private.txt',
            ACL: 'public-read',
        }))
        expect((await fetch(`${server.endpoint}/media/private.txt`)).status).toBe(200)

        await s3.send(new CreateBucketCommand({
            Bucket: 'public-assets',
            ACL: 'public-read',
        }))
        await s3.send(new PutObjectCommand({
            Bucket: 'public-assets',
            Key: 'logo.svg',
            Body: '<svg/>',
            ContentType: 'image/svg+xml',
        }))
        const open = await fetch(`${server.endpoint}/public-assets/logo.svg`)
        expect(open.status).toBe(200)
        expect(open.headers.get('content-type')).toBe('image/svg+xml')

        expect((await fetch(`${server.endpoint}/public-assets/`)).status).toBe(403)
        expect((await fetch(`${server.endpoint}/public-assets/logo.svg`, {
            method: 'DELETE',
        })).status).toBe(403)
    })

    it('answers CORS preflights and adds CORS headers', async () => {
        const preflight = await fetch(`${server.endpoint}/media/cors.txt`, {
            method: 'OPTIONS',
            headers: {
                Origin: 'http://app.example.test',
                'Access-Control-Request-Method': 'PUT',
                'Access-Control-Request-Headers': 'content-type',
            },
        })
        expect(preflight.status).toBe(200)
        expect(preflight.headers.get('access-control-allow-origin')).toBe('http://app.example.test')
        expect(preflight.headers.get('access-control-allow-methods')).toContain('PUT')
    })
})

describe('virtual-hosted style', () => {
    it('reads the bucket from the hostname', async () => {
        const client = server.client({
            virtualHost: true,
        })
        await client.send(new PutObjectCommand({
            Bucket: 'media',
            Key: 'vhost/file.txt',
            Body: 'virtual',
        }))
        const get = await client.send(new GetObjectCommand({
            Bucket: 'media',
            Key: 'vhost/file.txt',
        }))
        expect(await text(get.Body)).toBe('virtual')

        const list = await client.send(new ListObjectsV2Command({
            Bucket: 'media',
            Prefix: 'vhost/',
        }))
        expect(list.KeyCount).toBe(1)
    })
})

describe('request log', () => {
    it('records operations, keys, sizes and errors', async () => {
        const entries = server.hayloft.services.requestLog.list({
            bucket: 'media',
        })
        const put = entries.find((entry) => entry.operation === 'PutObject' && entry.key === 'docs/readme.txt')
        expect(put?.status).toBe(200)
        expect(put?.bytesIn).toBe(13)
        expect(put?.accessKey).toBe('test-access')
        expect(put?.requestHeaders.authorization).toContain('Signature=…')

        const missing = entries.find((entry) => entry.errorCode === 'NoSuchKey')
        expect(missing?.status).toBe(404)
        expect(missing?.operation).toBe('GetObject')

        const presigned = entries.find((entry) => entry.auth === 'presigned')
        expect(presigned?.url).toContain('X-Amz-Signature=…')
    })
})
