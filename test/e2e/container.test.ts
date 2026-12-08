import {
    CreateBucketCommand, DeleteBucketCommand, GetObjectCommand, HeadObjectCommand, ListBucketsCommand,
    ListObjectsV2Command, PutObjectCommand, S3Client,
} from '@aws-sdk/client-s3'
import { Upload } from '@aws-sdk/lib-storage'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { createHash, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'

const endpoint = process.env.HAYLOFT_ENDPOINT ?? 'http://localhost:9000'
const consoleUrl = process.env.HAYLOFT_CONSOLE ?? 'http://localhost:9001'

const client = (virtualHost = false) => new S3Client({
    endpoint,
    region: 'eu-central-1',
    forcePathStyle: ! virtualHost,
    credentials: {
        accessKeyId: 'e2e-access',
        secretAccessKey: 'e2e-secret-key',
    },
})

describe('hayloft container', () => {
    it('starts with the buckets from the seed file', async () => {
        const result = await client().send(new ListBucketsCommand({}))
        expect(result.Buckets?.map((bucket) => bucket.Name)).toEqual(
            expect.arrayContaining(['e2e-bucket', 'e2e-public', 'cli-bucket', 'php-bucket']),
        )
    })

    it('stores and reads objects with metadata over path and virtual host style', async () => {
        await client().send(new PutObjectCommand({
            Bucket: 'e2e-bucket',
            Key: 'notes/žluťoučký kůň.txt',
            Body: 'path style',
            ContentType: 'text/plain; charset=utf-8',
            Metadata: {
                origin: 'e2e',
            },
        }))

        const head = await client(true).send(new HeadObjectCommand({
            Bucket: 'e2e-bucket',
            Key: 'notes/žluťoučký kůň.txt',
        }))
        expect(head.Metadata).toEqual({
            origin: 'e2e',
        })
        expect(head.ContentType).toBe('text/plain; charset=utf-8')

        const object = await client(true).send(new GetObjectCommand({
            Bucket: 'e2e-bucket',
            Key: 'notes/žluťoučký kůň.txt',
        }))
        expect(await object.Body?.transformToString()).toBe('path style')
    })

    it('uploads a 12 MiB file in parts and keeps it intact', async () => {
        const body = randomBytes(12 * 1024 * 1024)
        await new Upload({
            client: client(),
            params: {
                Bucket: 'e2e-bucket',
                Key: 'large/blob.bin',
                Body: body,
            },
            partSize: 5 * 1024 * 1024,
        }).done()

        const object = await client().send(new GetObjectCommand({
            Bucket: 'e2e-bucket',
            Key: 'large/blob.bin',
        }))
        const read = Buffer.from(await object.Body?.transformToByteArray() ?? [])
        expect(object.ETag).toMatch(/-3"$/)
        expect(createHash('sha256').update(read).digest('hex')).toBe(createHash('sha256').update(body).digest('hex'))
    })

    it('lists with a prefix across pages', async () => {
        for (let index = 0; index < 5; index++) {
            await client().send(new PutObjectCommand({
                Bucket: 'e2e-bucket',
                Key: `pages/item-${index}.txt`,
                Body: String(index),
            }))
        }

        const keys: string[] = []
        let token: string | undefined

        do {
            const page = await client().send(new ListObjectsV2Command({
                Bucket: 'e2e-bucket',
                Prefix: 'pages/',
                MaxKeys: 2,
                ContinuationToken: token,
            }))
            keys.push(...(page.Contents ?? []).map((item) => item.Key ?? ''))
            token = page.NextContinuationToken
        } while (token !== undefined)

        expect(keys).toEqual([0, 1, 2, 3, 4].map((index) => `pages/item-${index}.txt`))
    })

    it('serves presigned urls and public buckets without credentials', async () => {
        const url = await getSignedUrl(client(), new GetObjectCommand({
            Bucket: 'e2e-bucket',
            Key: 'pages/item-1.txt',
        }), {
            expiresIn: 60,
        })
        const signed = await fetch(url)
        expect(signed.status).toBe(200)
        expect(await signed.text()).toBe('1')
        expect((await fetch(`${endpoint}/e2e-bucket/pages/item-1.txt`)).status).toBe(403)

        await client().send(new PutObjectCommand({
            Bucket: 'e2e-public',
            Key: 'logo.txt',
            Body: 'public',
        }))
        const anonymous = await fetch(`${endpoint}/e2e-public/logo.txt`)
        expect(anonymous.status).toBe(200)
        expect(await anonymous.text()).toBe('public')
    })

    it('rejects a wrong secret', async () => {
        const wrong = new S3Client({
            endpoint,
            region: 'us-east-1',
            forcePathStyle: true,
            credentials: {
                accessKeyId: 'e2e-access',
                secretAccessKey: 'not-the-secret',
            },
        })
        await expect(wrong.send(new ListBucketsCommand({}))).rejects.toMatchObject({
            name: 'SignatureDoesNotMatch',
        })
    })

    it('creates and deletes buckets', async () => {
        await client().send(new CreateBucketCommand({
            Bucket: 'e2e-temporary',
        }))
        await client().send(new DeleteBucketCommand({
            Bucket: 'e2e-temporary',
        }))
    })

    it('shows the requests in the console log', async () => {
        const health = await fetch(`${consoleUrl}/api/health`)
        expect(health.status).toBe(200)

        const entries = await (await fetch(`${consoleUrl}/api/requests?bucket=e2e-bucket&limit=200`)).json() as Array<{
            operation: string
        }>
        const operations = new Set(entries.map((entry) => entry.operation))

        for (const operation of [
            'PutObject', 'GetObject', 'HeadObject', 'ListObjectsV2', 'CreateMultipartUpload', 'UploadPart',
            'CompleteMultipartUpload',
        ]) {
            expect(operations).toContain(operation)
        }
    })
})
