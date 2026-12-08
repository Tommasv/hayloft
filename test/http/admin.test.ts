import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { get } from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createAdminApp } from '../../src/admin/admin.js'
import { startHayloft, type TestHayloft } from '../helpers.js'

let server: TestHayloft
let s3: S3Client

const api = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown) => {
    return server.hayloft.admin.inject({
        method,
        url,
        payload: payload as never,
    })
}

const upload = (bucket: string, key: string, body: string, contentType = 'text/plain') => {
    return server.hayloft.admin.inject({
        method: 'PUT',
        url: `/api/buckets/${bucket}/upload?key=${encodeURIComponent(key)}`,
        headers: {
            'content-type': 'application/octet-stream',
            'x-content-type': contentType,
        },
        payload: body,
    })
}

beforeAll(async () => {
    server = await startHayloft()
    s3 = server.client()
})

afterAll(async () => {
    await server.close()
})

describe('console api', () => {
    it('creates buckets and rejects invalid or duplicate names', async () => {
        expect((await api('POST', '/api/buckets', {
            name: 'console',
        })).statusCode).toBe(201)
        expect((await api('POST', '/api/buckets', {
            name: 'console',
        })).statusCode).toBe(409)
        expect((await api('POST', '/api/buckets', {
            name: 'Bad_Name',
        })).statusCode).toBe(422)

        const buckets = (await api('GET', '/api/buckets')).json() as Array<{
            name: string
        }>
        expect(buckets.map((bucket) => bucket.name)).toContain('console')
    })

    it('uploads objects that the S3 api then serves', async () => {
        const response = await upload('console', 'docs/readme.txt', 'hello console')
        expect(response.statusCode).toBe(201)
        expect(response.json()).toMatchObject({
            key: 'docs/readme.txt',
            size: 13,
            contentType: 'text/plain',
        })

        const object = await s3.send(new GetObjectCommand({
            Bucket: 'console',
            Key: 'docs/readme.txt',
        }))
        expect(await object.Body?.transformToString()).toBe('hello console')
        expect((await upload('console', '', 'x')).statusCode).toBe(422)
        expect((await upload('missing-bucket', 'a.txt', 'x')).statusCode).toBe(404)
    })

    it('lists folders and objects with a cursor', async () => {
        await upload('console', 'a.txt', 'a')
        await upload('console', 'b.txt', 'b')
        await upload('console', 'c.txt', 'c')

        const first = (await api('GET', '/api/buckets/console/objects?limit=2')).json() as {
            folders: string[]
            objects: Array<{
                key: string
            }>
            nextCursor: string | null
        }
        expect(first.folders).toEqual([])
        expect(first.objects.map((object) => object.key)).toEqual(['a.txt', 'b.txt'])
        expect(first.nextCursor).not.toBeNull()

        const second = (await api(
            'GET',
            `/api/buckets/console/objects?limit=10&cursor=${encodeURIComponent(first.nextCursor ?? '')}`,
        )).json() as {
            folders: string[]
            objects: Array<{
                key: string
            }>
            nextCursor: string | null
        }
        expect(second.folders).toEqual(['docs/'])
        expect(second.objects.map((object) => object.key)).toEqual(['c.txt'])
        expect(second.nextCursor).toBeNull()

        const nested = (await api('GET', '/api/buckets/console/objects?prefix=docs%2F')).json() as {
            objects: Array<{
                key: string
            }>
        }
        expect(nested.objects.map((object) => object.key)).toEqual(['docs/readme.txt'])
    })

    it('searches keys inside a bucket', async () => {
        const result = (await api('GET', '/api/buckets/console/search?q=READ')).json() as {
            objects: Array<{
                key: string
            }>
        }
        expect(result.objects.map((object) => object.key)).toEqual(['docs/readme.txt'])
        expect((await api('GET', '/api/buckets/console/search?q=')).json()).toMatchObject({
            objects: [],
        })
    })

    it('describes an object with urls and the requests that touched it', async () => {
        const detail = (await api('GET', '/api/buckets/console/object?key=docs%2Freadme.txt')).json() as {
            key: string
            urls: Record<string, string>
            requests: Array<{
                operation: string
            }>
        }
        expect(detail.key).toBe('docs/readme.txt')
        expect(JSON.stringify(detail.urls)).toContain('/console/docs/readme.txt')
        expect(detail.requests.map((entry) => entry.operation)).toContain('GetObject')
        expect((await api('GET', '/api/buckets/console/object?key=nope')).statusCode).toBe(404)
    })

    it('serves downloads with ranges and safe headers', async () => {
        const full = await api('GET', '/api/buckets/console/download?key=docs%2Freadme.txt')
        expect(full.body).toBe('hello console')
        expect(full.headers['content-disposition']).toContain('attachment')
        expect(full.headers['content-security-policy']).toBe('sandbox')
        expect(full.headers['x-content-type-options']).toBe('nosniff')

        const partial = await server.hayloft.admin.inject({
            method: 'GET',
            url: '/api/buckets/console/download?key=docs%2Freadme.txt&inline=1',
            headers: {
                range: 'bytes=6-12',
            },
        })
        expect(partial.statusCode).toBe(206)
        expect(partial.body).toBe('console')
        expect(partial.headers['content-disposition']).toContain('inline')

        await upload('console', 'docs/manual.pdf', '%PDF-1.4', 'application/pdf')
        const pdf = await api('GET', '/api/buckets/console/download?key=docs%2Fmanual.pdf&inline=1')
        expect(pdf.headers['content-security-policy']).toBeUndefined()
        expect(pdf.headers['x-content-type-options']).toBe('nosniff')
    })

    it('changes object acl and bucket visibility', async () => {
        const acl = await api('PATCH', '/api/buckets/console/object?key=a.txt', {
            acl: 'public-read',
        })
        expect(acl.json()).toMatchObject({
            acl: 'public-read',
        })

        const bucket = await api('PATCH', '/api/buckets/console', {
            public: true,
        })
        expect(bucket.json()).toMatchObject({
            public: true,
        })
    })

    it('creates folders and deletes keys and whole prefixes', async () => {
        expect((await api('POST', '/api/buckets/console/folders', {
            prefix: 'empty/',
        })).statusCode).toBe(201)
        expect((await api('POST', '/api/buckets/console/folders', {
            prefix: 'bad//',
        })).statusCode).toBe(422)

        await upload('console', 'empty/inside.txt', 'x')

        const deleted = (await api('POST', '/api/buckets/console/delete', {
            keys: ['c.txt'],
            prefixes: ['empty/'],
        })).json() as {
            deleted: number
        }
        expect(deleted.deleted).toBe(3)

        const listing = (await api('GET', '/api/buckets/console/objects')).json() as {
            folders: string[]
            objects: Array<{
                key: string
            }>
        }
        expect(listing.folders).toEqual(['docs/'])
        expect(listing.objects.map((object) => object.key)).toEqual(['a.txt', 'b.txt'])
    })

    it('presigns urls that work against the S3 api', async () => {
        const response = (await api('POST', '/api/presign', {
            bucket: 'console',
            key: 'b.txt',
            expiresIn: 600,
        })).json() as {
            url: string
        }
        const url = new URL(response.url)
        const fetched = await new Promise<{
            status: number
            body: string
        }>((resolve, reject) => {
            get({
                host: '127.0.0.1',
                port: server.port,
                path: `${url.pathname}${url.search}`,
                headers: {
                    host: url.host,
                },
            }, (res) => {
                let body = ''
                res.setEncoding('utf8').on('data', (chunk: string) => {
                    body += chunk
                }).on('end', () => resolve({
                    status: res.statusCode ?? 0,
                    body,
                }))
            }).once('error', reject)
        })
        expect(url.host).toBe('localhost:9000')
        expect(fetched).toEqual({
            status: 200,
            body: 'b',
        })
        expect((await api('POST', '/api/presign', {
            bucket: 'console',
            key: 'b.txt',
            expiresIn: 604801,
        })).statusCode).toBe(422)
    })

    it('manages access keys and keeps the last one', async () => {
        const generated = (await api('POST', '/api/keys', {})).json() as {
            accessKey: string
            secretKey: string
        }
        expect(generated.accessKey).toMatch(/^HL/)

        const client = server.client({
            accessKey: generated.accessKey,
            secret: generated.secretKey,
        })
        await client.send(new PutObjectCommand({
            Bucket: 'console',
            Key: 'by-new-key.txt',
            Body: 'ok',
        }))

        expect((await api('POST', '/api/keys', {
            accessKey: 'x',
            secretKey: '',
        })).statusCode).toBe(422)
        expect((await api('DELETE', `/api/keys/${generated.accessKey}`)).statusCode).toBe(204)
        expect((await api('DELETE', '/api/keys/unknown-key')).statusCode).toBe(404)

        const keys = (await api('GET', '/api/keys')).json() as Array<{
            accessKey: string
        }>
        const [last, ...others] = keys

        for (const key of others) {
            expect((await api('DELETE', `/api/keys/${key.accessKey}`)).statusCode).toBe(204)
        }

        expect((await api('DELETE', `/api/keys/${last.accessKey}`)).statusCode).toBe(409)
        expect((await api('GET', '/api/keys')).json()).toHaveLength(1)
    })

    it('filters and clears the request log', async () => {
        const puts = (await api('GET', '/api/requests?operation=PutObject')).json() as Array<{
            id: number
            operation: string
            status: number
        }>
        expect(puts.length).toBeGreaterThan(0)
        expect(puts.every((entry) => entry.operation === 'PutObject')).toBe(true)

        const entry = (await api('GET', `/api/requests/${puts[0].id}`)).json() as {
            requestHeaders: Record<string, string>
        }
        expect(entry.requestHeaders.authorization ?? '').not.toMatch(/Signature=[0-9a-f]{64}/)

        const errors = (await api('GET', '/api/requests?status=error')).json() as Array<{
            status: number
        }>
        expect(errors.every((item) => item.status >= 400)).toBe(true)
        expect((await api('GET', '/api/requests/operations')).json()).toContain('PutObject')

        expect((await api('DELETE', '/api/requests')).statusCode).toBe(204)
        expect((await api('GET', '/api/requests')).json()).toEqual([])
    })

    it('empties and deletes buckets', async () => {
        const emptied = (await api('POST', '/api/buckets/console/empty')).json() as {
            objects: number
        }
        expect(emptied.objects).toBe(5)

        const listing = (await api('GET', '/api/buckets/console/objects')).json() as {
            objects: unknown[]
            folders: unknown[]
        }
        expect(listing.objects).toEqual([])
        expect(listing.folders).toEqual([])

        await upload('console', 'again.txt', 'x')
        expect((await api('DELETE', '/api/buckets/console')).statusCode).toBe(204)
        expect((await api('GET', '/api/buckets/console/objects')).statusCode).toBe(404)
    })

    it('rejects cross-origin writes', async () => {
        const crossSite = await server.hayloft.admin.inject({
            method: 'POST',
            url: '/api/buckets',
            headers: {
                'sec-fetch-site': 'cross-site',
            },
            payload: {
                name: 'evil',
            },
        })
        expect(crossSite.statusCode).toBe(403)

        const foreignOrigin = await server.hayloft.admin.inject({
            method: 'POST',
            url: '/api/reset',
            headers: {
                host: 'localhost:9001',
                origin: 'http://attacker.example.test',
            },
        })
        expect(foreignOrigin.statusCode).toBe(403)

        const sameOrigin = await server.hayloft.admin.inject({
            method: 'POST',
            url: '/api/buckets',
            headers: {
                host: 'localhost:9001',
                origin: 'http://localhost:9001',
            },
            payload: {
                name: 'same-origin',
            },
        })
        expect(sameOrigin.statusCode).toBe(201)
    })

    it('resets storage to the seed', async () => {
        expect((await api('POST', '/api/reset')).json()).toEqual({
            status: 'ok',
        })
        expect((await api('GET', '/api/buckets')).json()).toEqual([])
    })
})

describe('console authentication', () => {
    it('requires basic auth except for the health check', async () => {
        const app = createAdminApp(server.hayloft.services, {
            uiDir: null,
            auth: {
                user: 'admin',
                password: 'secret',
            },
            publicUrl: server.endpoint,
            region: 'us-east-1',
            domains: ['localhost'],
            maxObjectSize: 1024,
        })

        expect((await app.inject({
            method: 'GET',
            url: '/api/buckets',
        })).statusCode).toBe(401)
        expect((await app.inject({
            method: 'GET',
            url: '/api/buckets',
            headers: {
                authorization: `Basic ${Buffer.from('admin:wrong').toString('base64')}`,
            },
        })).statusCode).toBe(401)
        expect((await app.inject({
            method: 'GET',
            url: '/api/buckets',
            headers: {
                authorization: `Basic ${Buffer.from('admin:secret').toString('base64')}`,
            },
        })).statusCode).toBe(200)
        expect((await app.inject({
            method: 'GET',
            url: '/api/health',
        })).statusCode).toBe(200)

        await app.close()
    })
})
