import { randomBytes } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import type { ChecksumAlgorithm } from '../s3/checksums.js'
import type { BlobStore } from './blobs.js'
import type { Sqlite } from './database.js'

export type Acl = 'private' | 'public-read'

export type Bucket = {
    name: string
    createdAt: number
    public: boolean
}

export type BucketWithStats = Bucket & {
    objects: number
    size: number
    uploads: number
}

export type StoredObject = {
    bucket: string
    key: string
    size: number
    etag: string
    contentType: string
    lastModified: number
    metadata: Record<string, string>
    headers: Record<string, string>
    acl: Acl
    storageClass: string
    checksum: {
        algorithm: ChecksumAlgorithm
        value: string
    } | null
    partSizes: number[] | null
    blob: string
}

export type ObjectAttributes = Pick<StoredObject, 'contentType' | 'metadata' | 'headers' | 'acl' | 'storageClass'>

export type NewObject = ObjectAttributes & {
    bucket: string
    key: string
    size: number
    etag: string
    checksum: StoredObject['checksum']
    partSizes?: number[] | null
    blob: string
}

export type Upload = ObjectAttributes & {
    id: string
    bucket: string
    key: string
    createdAt: number
    checksumAlgorithm: ChecksumAlgorithm | null
}

export type Part = {
    partNumber: number
    size: number
    etag: string
    checksumValue: string | null
    lastModified: number
    blob: string
}

export type ListOptions = {
    prefix: string
    delimiter: string
    startAfter: string
    maxKeys: number
}

export type ListResult = {
    objects: StoredObject[]
    commonPrefixes: string[]
    isTruncated: boolean
    lastItem: string | null
}

export type WriteCondition = {
    ifNoneMatch?: string | null
    ifMatch?: string | null
}

export class ConditionFailedError extends Error {}

export class BucketExistsError extends Error {}

export class BucketNotEmptyError extends Error {}

export class MissingBucketError extends Error {}

type ObjectRow = {
    bucket: string
    key: string
    size: number
    etag: string
    content_type: string
    last_modified: number
    metadata: string
    headers: string
    acl: string
    storage_class: string
    checksum_algorithm: string | null
    checksum_value: string | null
    part_sizes: string | null
    blob: string
}

type UploadRow = {
    id: string
    bucket: string
    key: string
    created_at: number
    content_type: string
    metadata: string
    headers: string
    acl: string
    storage_class: string
    checksum_algorithm: string | null
}

const maxChar = '\u{10FFFF}'

const toObject = (row: ObjectRow): StoredObject => ({
    bucket: row.bucket,
    key: row.key,
    size: row.size,
    etag: row.etag,
    contentType: row.content_type,
    lastModified: row.last_modified,
    metadata: JSON.parse(row.metadata) as Record<string, string>,
    headers: JSON.parse(row.headers) as Record<string, string>,
    acl: row.acl === 'public-read' ? 'public-read' : 'private',
    storageClass: row.storage_class,
    checksum: row.checksum_algorithm === null || row.checksum_value === null
        ? null
        : {
            algorithm: row.checksum_algorithm as ChecksumAlgorithm,
            value: row.checksum_value,
        },
    partSizes: row.part_sizes === null ? null : JSON.parse(row.part_sizes) as number[],
    blob: row.blob,
})

const toUpload = (row: UploadRow): Upload => ({
    id: row.id,
    bucket: row.bucket,
    key: row.key,
    createdAt: row.created_at,
    contentType: row.content_type,
    metadata: JSON.parse(row.metadata) as Record<string, string>,
    headers: JSON.parse(row.headers) as Record<string, string>,
    acl: row.acl === 'public-read' ? 'public-read' : 'private',
    storageClass: row.storage_class,
    checksumAlgorithm: row.checksum_algorithm as ChecksumAlgorithm | null,
})

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (char) => `\\${char}`)

export const createStorage = (sqlite: Sqlite, blobs: BlobStore, clock: () => number = Date.now) => {
    const removeBlobs = (list: string[]) => {
        for (const blob of list) {
            void blobs.remove(blob).catch(() => undefined)
        }
    }

    const bucketRow = sqlite.prepare<[string], {
        name: string
        created_at: number
        public: number
    }>('SELECT name, created_at, public FROM buckets WHERE name = ?')
    const objectRow = sqlite.prepare<[string, string], ObjectRow>(
        'SELECT * FROM objects WHERE bucket = ? AND key = ?')
    const insertObject = sqlite.prepare(`
        INSERT INTO objects (bucket, key, size, etag, content_type, last_modified, metadata, headers, acl,
            storage_class, checksum_algorithm, checksum_value, part_sizes, blob)
        VALUES (@bucket, @key, @size, @etag, @content_type, @last_modified, @metadata, @headers, @acl,
            @storage_class, @checksum_algorithm, @checksum_value, @part_sizes, @blob)
        ON CONFLICT (bucket, key) DO UPDATE SET size = excluded.size, etag = excluded.etag,
            content_type = excluded.content_type, last_modified = excluded.last_modified,
            metadata = excluded.metadata, headers = excluded.headers, acl = excluded.acl,
            storage_class = excluded.storage_class, checksum_algorithm = excluded.checksum_algorithm,
            checksum_value = excluded.checksum_value, part_sizes = excluded.part_sizes, blob = excluded.blob
    `)
    const listRows = sqlite.prepare<[string, string, string, string, number], ObjectRow>(`
        SELECT * FROM objects WHERE bucket = ? AND key > ? AND key >= ? AND key < ? ORDER BY key LIMIT ?
    `)

    const getBucket = (name: string): Bucket | null => {
        const row = bucketRow.get(name)

        return row === undefined
            ? null
            : {
                name: row.name,
                createdAt: row.created_at,
                public: row.public === 1,
            }
    }

    const requireBucket = (name: string): Bucket => {
        const bucket = getBucket(name)

        if (bucket === null) {
            throw new MissingBucketError(name)
        }

        return bucket
    }

    const getObject = (bucket: string, key: string): StoredObject | null => {
        const row = objectRow.get(bucket, key)

        return row === undefined ? null : toObject(row)
    }

    const checkCondition = (current: StoredObject | null, condition: WriteCondition) => {
        if (condition.ifNoneMatch !== undefined && condition.ifNoneMatch !== null) {
            const value = condition.ifNoneMatch.trim()

            if (current !== null && (value === '*' || value.split(',').map((tag) => tag.trim())
                .includes(current.etag))) {
                throw new ConditionFailedError('If-None-Match')
            }
        }

        if (condition.ifMatch !== undefined && condition.ifMatch !== null) {
            const value = condition.ifMatch.trim()

            if (current === null || (value !== '*' && ! value.split(',').map((tag) => tag.trim())
                .includes(current.etag))) {
                throw new ConditionFailedError('If-Match')
            }
        }
    }

    const writeObject = (input: NewObject, condition: WriteCondition = {}): StoredObject => {
        let replaced: string | null = null
        const lastModified = clock()

        sqlite.transaction(() => {
            requireBucket(input.bucket)

            const current = getObject(input.bucket, input.key)
            checkCondition(current, condition)
            replaced = current?.blob ?? null
            insertObject.run({
                bucket: input.bucket,
                key: input.key,
                size: input.size,
                etag: input.etag,
                content_type: input.contentType,
                last_modified: lastModified,
                metadata: JSON.stringify(input.metadata),
                headers: JSON.stringify(input.headers),
                acl: input.acl,
                storage_class: input.storageClass,
                checksum_algorithm: input.checksum?.algorithm ?? null,
                checksum_value: input.checksum?.value ?? null,
                part_sizes: input.partSizes === undefined || input.partSizes === null
                    ? null
                    : JSON.stringify(input.partSizes),
                blob: input.blob,
            })
        })()

        if (replaced !== null && replaced !== input.blob) {
            removeBlobs([replaced])
        }

        return getObject(input.bucket, input.key) as StoredObject
    }

    const deleteWhere = (where: string, params: unknown[]): number => {
        const rows = sqlite.prepare<unknown[], {
            blob: string
        }>(`DELETE FROM objects WHERE ${where} RETURNING blob`).all(...params)
        removeBlobs(rows.map((row) => row.blob))

        return rows.length
    }

    const abortUploadsWhere = (where: string, params: unknown[]): number => {
        const parts = sqlite.prepare<unknown[], {
            blob: string
        }>(`SELECT blob FROM parts WHERE upload_id IN (SELECT id FROM uploads WHERE ${where})`).all(...params)
        const count = sqlite.prepare(`DELETE FROM uploads WHERE ${where}`).run(...params).changes
        removeBlobs(parts.map((part) => part.blob))

        return count
    }


    return {
        getBucket,

        requireBucket,

        listBuckets(): Bucket[] {
            return sqlite.prepare<[], {
                name: string
                created_at: number
                public: number
            }>('SELECT name, created_at, public FROM buckets ORDER BY name').all().map((row) => ({
                name: row.name,
                createdAt: row.created_at,
                public: row.public === 1,
            }))
        },

        listBucketsWithStats(): BucketWithStats[] {
            return sqlite.prepare<[], {
                name: string
                created_at: number
                public: number
                objects: number
                size: number
                uploads: number
            }>(`
                SELECT b.name, b.created_at, b.public,
                    (SELECT count(*) FROM objects o WHERE o.bucket = b.name) AS objects,
                    (SELECT coalesce(sum(size), 0) FROM objects o WHERE o.bucket = b.name) AS size,
                    (SELECT count(*) FROM uploads u WHERE u.bucket = b.name) AS uploads
                FROM buckets b ORDER BY b.name
            `).all().map((row) => ({
                name: row.name,
                createdAt: row.created_at,
                public: row.public === 1,
                objects: row.objects,
                size: row.size,
                uploads: row.uploads,
            }))
        },

        createBucket(name: string, isPublic = false): Bucket {
            const result = sqlite.prepare('INSERT OR IGNORE INTO buckets (name, created_at, public) VALUES (?, ?, ?)')
                .run(name, clock(), isPublic ? 1 : 0)

            if (result.changes === 0) {
                throw new BucketExistsError(name)
            }

            return requireBucket(name)
        },

        ensureBucket(name: string, isPublic: boolean | undefined): Bucket {
            sqlite.prepare('INSERT OR IGNORE INTO buckets (name, created_at, public) VALUES (?, ?, ?)')
                .run(name, clock(), isPublic === true ? 1 : 0)

            if (isPublic !== undefined) {
                sqlite.prepare('UPDATE buckets SET public = ? WHERE name = ?').run(isPublic ? 1 : 0, name)
            }

            return requireBucket(name)
        },

        setBucketPublic(name: string, isPublic: boolean): Bucket {
            requireBucket(name)
            sqlite.prepare('UPDATE buckets SET public = ? WHERE name = ?').run(isPublic ? 1 : 0, name)

            return requireBucket(name)
        },

        deleteBucket(name: string, force = false): void {
            sqlite.transaction(() => {
                requireBucket(name)

                const count = sqlite.prepare<[string], {
                    count: number
                }>('SELECT count(*) AS count FROM objects WHERE bucket = ?').get(name)?.count ?? 0

                if (count > 0 && ! force) {
                    throw new BucketNotEmptyError(name)
                }

                deleteWhere('bucket = ?', [name])
                abortUploadsWhere('bucket = ?', [name])
                sqlite.prepare('DELETE FROM buckets WHERE name = ?').run(name)
            })()
        },

        emptyBucket(name: string): {
            objects: number
            uploads: number
        } {
            return sqlite.transaction(() => {
                requireBucket(name)

                return {
                    objects: deleteWhere('bucket = ?', [name]),
                    uploads: abortUploadsWhere('bucket = ?', [name]),
                }
            })()
        },

        getObject,

        writeObject,

        setObjectAcl(bucket: string, key: string, acl: Acl): boolean {
            return sqlite.prepare('UPDATE objects SET acl = ? WHERE bucket = ? AND key = ?')
                .run(acl, bucket, key).changes > 0
        },

        deleteObject(bucket: string, key: string): boolean {
            return deleteWhere('bucket = ? AND key = ?', [bucket, key]) > 0
        },

        deletePrefix(bucket: string, prefix: string): number {
            return deleteWhere('bucket = ? AND key >= ? AND key < ?', [bucket, prefix, prefix + maxChar])
        },

        list(bucket: string, options: ListOptions): ListResult {
            const upper = options.prefix + maxChar
            const batch = Math.min(1000, options.maxKeys + 1)
            const objects: StoredObject[] = []
            const commonPrefixes: string[] = []
            const count = () => objects.length + commonPrefixes.length
            const commonPrefixOf = (key: string): string | null => {
                if (options.delimiter === '' || ! key.startsWith(options.prefix)) {
                    return null
                }

                const rest = key.slice(options.prefix.length)
                const index = rest.indexOf(options.delimiter)

                return index === -1 ? null : options.prefix + rest.slice(0, index + options.delimiter.length)
            }

            const startPrefix = commonPrefixOf(options.startAfter)
            let after = startPrefix === null ? options.startAfter : startPrefix + maxChar
            let lastItem: string | null = null
            let isTruncated = false

            scan: while (true) {
                const rows = listRows.all(bucket, after, options.prefix, upper, batch)

                for (const row of rows) {
                    if (count() >= options.maxKeys) {
                        isTruncated = true
                        break scan
                    }

                    const prefix = commonPrefixOf(row.key)

                    if (prefix !== null) {
                        commonPrefixes.push(prefix)
                        lastItem = prefix
                        after = prefix + maxChar
                        continue scan
                    }

                    objects.push(toObject(row))
                    lastItem = row.key
                    after = row.key
                }

                if (rows.length < batch) {
                    break
                }
            }

            return {
                objects,
                commonPrefixes,
                isTruncated,
                lastItem,
            }
        },

        search(bucket: string, prefix: string, term: string, limit: number): StoredObject[] {
            return sqlite.prepare<[string, string, string, string, number], ObjectRow>(`
                SELECT * FROM objects WHERE bucket = ? AND key >= ? AND key < ? AND key LIKE ? ESCAPE '\\'
                ORDER BY key LIMIT ?
            `).all(bucket, prefix, prefix + maxChar, `%${escapeLike(term)}%`, limit).map(toObject)
        },

        createUpload(input: ObjectAttributes & {
            bucket: string
            key: string
            checksumAlgorithm: ChecksumAlgorithm | null
        }): Upload {
            requireBucket(input.bucket)

            const id = randomBytes(24).toString('base64url')
            sqlite.prepare(`
                INSERT INTO uploads (id, bucket, key, created_at, content_type, metadata, headers, acl, storage_class,
                    checksum_algorithm)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(id, input.bucket, input.key, clock(), input.contentType, JSON.stringify(input.metadata),
                JSON.stringify(input.headers), input.acl, input.storageClass, input.checksumAlgorithm)

            return this.getUpload(id) as Upload
        },

        getUpload(id: string): Upload | null {
            const row = sqlite.prepare<[string], UploadRow>('SELECT * FROM uploads WHERE id = ?').get(id)

            return row === undefined ? null : toUpload(row)
        },

        listUploads(bucket: string, prefix: string, limit: number): Upload[] {
            return sqlite.prepare<[string, string, string, number], UploadRow>(`
                SELECT * FROM uploads WHERE bucket = ? AND key >= ? AND key < ? ORDER BY key, created_at LIMIT ?
            `).all(bucket, prefix, prefix + maxChar, limit).map(toUpload)
        },

        savePart(uploadId: string, part: Omit<Part, 'lastModified'>): Part | null {
            let replaced: string | null = null
            const lastModified = clock()
            const saved = sqlite.transaction(() => {
                if (this.getUpload(uploadId) === null) {
                    return false
                }

                replaced = sqlite.prepare<[string, number], {
                    blob: string
                }>('SELECT blob FROM parts WHERE upload_id = ? AND part_number = ?').get(uploadId, part.partNumber)
                    ?.blob ?? null
                sqlite.prepare(`
                    INSERT INTO parts (upload_id, part_number, size, etag, checksum_value, last_modified, blob)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT (upload_id, part_number) DO UPDATE SET size = excluded.size, etag = excluded.etag,
                        checksum_value = excluded.checksum_value, last_modified = excluded.last_modified,
                        blob = excluded.blob
                `).run(uploadId, part.partNumber, part.size, part.etag, part.checksumValue, lastModified, part.blob)

                return true
            })()

            if (! saved) {
                removeBlobs([part.blob])

                return null
            }

            if (replaced !== null) {
                removeBlobs([replaced])
            }

            return {
                ...part,
                lastModified,
            }
        },

        listParts(uploadId: string): Part[] {
            return sqlite.prepare<[string], {
                part_number: number
                size: number
                etag: string
                checksum_value: string | null
                last_modified: number
                blob: string
            }>('SELECT * FROM parts WHERE upload_id = ? ORDER BY part_number').all(uploadId).map((row) => ({
                partNumber: row.part_number,
                size: row.size,
                etag: row.etag,
                checksumValue: row.checksum_value,
                lastModified: row.last_modified,
                blob: row.blob,
            }))
        },

        async concatenateParts(parts: Part[]): Promise<string> {
            const temp = blobs.createTemp()

            try {
                for (const [index, part] of parts.entries()) {
                    await pipeline(blobs.read(part.blob), temp.stream, {
                        end: index === parts.length - 1,
                    })
                }

                if (parts.length === 0) {
                    temp.stream.end()
                }

                await new Promise<void>((resolve, reject) => {
                    if (temp.stream.closed) {
                        resolve()

                        return
                    }

                    temp.stream.once('close', resolve)
                    temp.stream.once('error', reject)
                })

                return await blobs.commit(temp.path)
            } catch (error) {
                temp.stream.destroy()
                await blobs.discardTemp(temp.path)
                throw error
            }
        },

        finishUpload(uploadId: string, object: NewObject, condition: WriteCondition = {}): StoredObject {
            const partBlobs = this.listParts(uploadId).map((part) => part.blob)
            const stored = sqlite.transaction(() => {
                const result = writeObject(object, condition)
                sqlite.prepare('DELETE FROM uploads WHERE id = ?').run(uploadId)

                return result
            })()
            removeBlobs(partBlobs)

            return stored
        },

        abortUpload(uploadId: string): boolean {
            return abortUploadsWhere('id = ?', [uploadId]) > 0
        },

        totals(): {
            buckets: number
            objects: number
            size: number
        } {
            return sqlite.prepare<[], {
                buckets: number
                objects: number
                size: number
            }>(`
                SELECT (SELECT count(*) FROM buckets) AS buckets, count(*) AS objects, coalesce(sum(size), 0) AS size
                FROM objects
            `).get() as {
                buckets: number
                objects: number
                size: number
            }
        },
    }
}

export type Storage = ReturnType<typeof createStorage>
