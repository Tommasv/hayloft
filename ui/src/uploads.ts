import { computed, ref } from 'vue'
import { uploadFile } from './api'

export type UploadItem = {
    id: number
    bucket: string
    key: string
    size: number
    loaded: number
    state: 'queued' | 'uploading' | 'done' | 'failed' | 'cancelled'
    error: string | null
    file: File
    abort: (() => void) | null
}

export const uploadItems = ref<UploadItem[]>([])

export const activeUploads = computed(() => uploadItems.value.filter((item) => item.state === 'queued'
    || item.state === 'uploading').length)

const concurrency = 3
let nextId = 1
const finishedListeners = new Set<(bucket: string) => void>()

export const onUploadFinished = (listener: (bucket: string) => void) => {
    finishedListeners.add(listener)

    return () => finishedListeners.delete(listener)
}

const pump = () => {
    const running = uploadItems.value.filter((item) => item.state === 'uploading').length

    for (const item of uploadItems.value.filter((entry) => entry.state === 'queued').slice(0, concurrency - running)) {
        start(item)
    }
}

const start = (item: UploadItem) => {
    item.state = 'uploading'

    const upload = uploadFile(item.bucket, item.key, item.file, (loaded) => {
        item.loaded = loaded
    })
    item.abort = upload.abort
    upload.promise.then(() => {
        item.state = 'done'
        item.loaded = item.size
    }, (error: Error) => {
        if (item.state !== 'cancelled') {
            item.state = 'failed'
            item.error = error.message
        }
    }).finally(() => {
        item.abort = null

        for (const listener of finishedListeners) {
            listener(item.bucket)
        }

        pump()
    })
}

export const enqueueUploads = (bucket: string, files: Array<{
    key: string
    file: File
}>) => {
    for (const entry of files) {
        uploadItems.value.push({
            id: nextId++,
            bucket,
            key: entry.key,
            size: entry.file.size,
            loaded: 0,
            state: 'queued',
            error: null,
            file: entry.file,
            abort: null,
        })
    }

    pump()
}

export const cancelUpload = (item: UploadItem) => {
    if (item.state === 'queued') {
        item.state = 'cancelled'

        return
    }

    if (item.state === 'uploading') {
        item.state = 'cancelled'
        item.abort?.()
    }
}

export const retryUpload = (item: UploadItem) => {
    item.state = 'queued'
    item.error = null
    item.loaded = 0
    pump()
}

export const clearFinishedUploads = () => {
    uploadItems.value = uploadItems.value.filter((item) => item.state === 'queued' || item.state === 'uploading')
}

type FileSystemEntryLike = {
    isFile: boolean
    isDirectory: boolean
    name: string
    file?: (success: (file: File) => void, failure: (error: unknown) => void) => void
    createReader?: () => {
        readEntries(success: (entries: FileSystemEntryLike[]) => void, failure: (error: unknown) => void): void
    }
}

const readEntry = async (entry: FileSystemEntryLike, path: string): Promise<Array<{
    path: string
    file: File
}>> => {
    if (entry.isFile && entry.file !== undefined) {
        const file = await new Promise<File>((resolve, reject) => entry.file?.(resolve, reject))

        return [{
            path: path + entry.name,
            file,
        }]
    }

    if (entry.isDirectory && entry.createReader !== undefined) {
        const reader = entry.createReader()
        const children: FileSystemEntryLike[] = []

        while (true) {
            const batch = await new Promise<FileSystemEntryLike[]>((resolve, reject) => reader.readEntries(resolve,
                reject))

            if (batch.length === 0) {
                break
            }

            children.push(...batch)
        }

        const nested = await Promise.all(children.map((child) => readEntry(child, `${path}${entry.name}/`)))

        return nested.flat()
    }

    return []
}

export const filesFromDrop = async (transfer: DataTransfer): Promise<Array<{
    path: string
    file: File
}>> => {
    const entries = [...transfer.items]
        .filter((item) => item.kind === 'file')
        .map((item) => (item as DataTransferItem & {
            webkitGetAsEntry?: () => FileSystemEntryLike | null
        }).webkitGetAsEntry?.() ?? null)

    if (entries.length > 0 && entries.every((entry) => entry !== null)) {
        const nested = await Promise.all(entries.map((entry) => readEntry(entry as FileSystemEntryLike, '')))

        return nested.flat()
    }

    return [...transfer.files].map((file) => ({
        path: file.name,
        file,
    }))
}
