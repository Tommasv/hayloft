import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, mkdirSync, type ReadStream, type WriteStream } from 'node:fs'
import { copyFile, mkdir, rename, rm, unlink } from 'node:fs/promises'
import { join } from 'node:path'

export type BlobStore = ReturnType<typeof createBlobStore>

export const createBlobStore = (root: string) => {
    const objectsDir = join(root, 'objects')
    const tmpDir = join(root, 'tmp')

    mkdirSync(objectsDir, {
        recursive: true,
    })
    mkdirSync(tmpDir, {
        recursive: true,
    })

    const pathOf = (blob: string) => join(objectsDir, blob)

    const newBlobName = async (): Promise<string> => {
        const id = randomUUID()
        const folder = id.slice(0, 2)

        await mkdir(join(objectsDir, folder), {
            recursive: true,
        })

        return `${folder}/${id}`
    }

    return {
        root,

        pathOf,

        createTemp(): {
            path: string
            stream: WriteStream
        } {
            const path = join(tmpDir, randomUUID())

            return {
                path,
                stream: createWriteStream(path),
            }
        },

        async discardTemp(path: string): Promise<void> {
            await rm(path, {
                force: true,
            })
        },

        async commit(tempPath: string): Promise<string> {
            const blob = await newBlobName()
            await rename(tempPath, pathOf(blob))

            return blob
        },

        async copy(blob: string): Promise<string> {
            const target = await newBlobName()
            await copyFile(pathOf(blob), pathOf(target))

            return target
        },

        read(blob: string, range?: {
            start: number
            end: number
        }): ReadStream {
            return createReadStream(pathOf(blob), range === undefined
                ? {}
                : {
                    start: range.start,
                    end: range.end,
                })
        },

        async remove(blob: string): Promise<void> {
            await unlink(pathOf(blob)).catch((error: NodeJS.ErrnoException) => {
                if (error.code !== 'ENOENT') {
                    throw error
                }
            })
        },

        async clearTemp(): Promise<void> {
            await rm(tmpDir, {
                recursive: true,
                force: true,
            })
            await mkdir(tmpDir, {
                recursive: true,
            })
        },
    }
}
