export type AccessKey = {
    accessKey: string
    secretKey: string
    source: 'seed' | 'env' | 'console' | 'default'
    createdAt: number
}

export type Info = {
    version: string
    endpoint: string
    region: string
    domains: string[]
    maxObjectSize: number
    keys: AccessKey[]
    totals: {
        buckets: number
        objects: number
        size: number
    }
}

export type Bucket = {
    name: string
    createdAt: number
    public: boolean
    objects: number
    size: number
    uploads: number
}

export type ObjectSummary = {
    key: string
    size: number
    contentType: string
    lastModified: number
    etag: string
    acl: 'private' | 'public-read'
}

export type Listing = {
    prefix: string
    folders: string[]
    objects: ObjectSummary[]
    nextCursor: string | null
}

export type RequestSummary = {
    id: number
    time: number
    method: string
    operation: string
    bucket: string | null
    key: string | null
    url: string
    status: number
    errorCode: string | null
    errorMessage: string | null
    bytesIn: number
    bytesOut: number
    durationMs: number
    accessKey: string | null
    auth: 'signed' | 'presigned' | 'anonymous' | 'invalid'
    remoteAddress: string | null
    userAgent: string | null
    details: Record<string, unknown> | null
}

export type RequestDetail = RequestSummary & {
    requestHeaders: Record<string, string>
    responseHeaders: Record<string, string>
}

export type ObjectDetail = ObjectSummary & {
    bucket: string
    metadata: Record<string, string>
    headers: Record<string, string>
    storageClass: string
    checksum: {
        algorithm: string
        value: string
    } | null
    parts: number | null
    urls: {
        path: string
        virtualHost: string | null
        s3: string
        anonymous: boolean
    }
    requests: RequestSummary[]
}

export class ApiError extends Error {
    constructor(readonly status: number, message: string) {
        super(message)
    }
}

const handle = async <T>(response: Response): Promise<T> => {
    if (! response.ok) {
        let message = `${response.status} ${response.statusText}`

        try {
            message = ((await response.json()) as {
                error?: string
            }).error ?? message
        } catch {
            // The body is not JSON; keep the status text.
        }

        throw new ApiError(response.status, message)
    }

    if (response.status === 204) {
        return undefined as T
    }

    return response.json() as Promise<T>
}

export const api = async <T>(path: string): Promise<T> => handle<T>(await fetch(path))

export const send = async <T>(path: string, method: string, body?: unknown): Promise<T> => {
    return handle<T>(await fetch(path, {
        method,
        headers: body === undefined
            ? {}
            : {
                'Content-Type': 'application/json',
            },
        body: body === undefined ? undefined : JSON.stringify(body),
    }))
}

export const bucketPath = (bucket: string) => `/api/buckets/${encodeURIComponent(bucket)}`

export const downloadUrl = (bucket: string, key: string, inline = false) => {
    return `${bucketPath(bucket)}/download?key=${encodeURIComponent(key)}${inline ? '&inline=1' : ''}`
}

export const uploadFile = (
    bucket: string,
    key: string,
    file: File,
    onProgress: (loaded: number) => void,
): {
    promise: Promise<void>
    abort(): void
} => {
    const request = new XMLHttpRequest()
    const promise = new Promise<void>((resolve, reject) => {
        request.open('PUT', `${bucketPath(bucket)}/upload?key=${encodeURIComponent(key)}`)
        request.setRequestHeader('Content-Type', 'application/octet-stream')
        request.setRequestHeader('X-Content-Type', file.type || 'application/octet-stream')
        request.upload.onprogress = (event) => onProgress(event.loaded)
        request.onload = () => {
            if (request.status >= 200 && request.status < 300) {
                resolve()

                return
            }

            let message = `${request.status} ${request.statusText}`

            try {
                message = (JSON.parse(request.responseText) as {
                    error?: string
                }).error ?? message
            } catch {
                // Not JSON.
            }

            reject(new ApiError(request.status, message))
        }

        request.onerror = () => reject(new ApiError(0, 'The upload failed. Is Hayloft still running?'))
        request.onabort = () => reject(new ApiError(0, 'Cancelled'))
        request.send(file)
    })

    return {
        promise,
        abort: () => request.abort(),
    }
}

export const copyText = async (value: string): Promise<void> => {
    if (navigator.clipboard !== undefined && window.isSecureContext) {
        await navigator.clipboard.writeText(value)

        return
    }

    const area = document.createElement('textarea')
    area.value = value
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    document.execCommand('copy')
    area.remove()
}
