import { ref } from 'vue'
import type { RequestSummary } from './api'

type Listener = {
    request?: (entry: RequestSummary) => void
    cleared?: () => void
    storage?: () => void
}

export const live = ref(false)

const listeners = new Set<Listener>()
let source: EventSource | null = null

const connect = () => {
    source = new EventSource('/api/events')
    source.onopen = () => {
        live.value = true
    }

    source.onerror = () => {
        live.value = false
    }

    source.addEventListener('request', (event) => {
        const entry = JSON.parse((event as MessageEvent).data) as RequestSummary

        for (const listener of listeners) {
            listener.request?.(entry)
        }
    })
    source.addEventListener('cleared', () => {
        for (const listener of listeners) {
            listener.cleared?.()
        }
    })
    source.addEventListener('storage', () => {
        for (const listener of listeners) {
            listener.storage?.()
        }
    })
}

export const subscribe = (listener: Listener): (() => void) => {
    if (source === null) {
        connect()
    }

    listeners.add(listener)

    return () => listeners.delete(listener)
}

export const mutatingOperations = new Set(['PutObject', 'CopyObject', 'DeleteObject', 'DeleteObjects',
    'CompleteMultipartUpload', 'CreateBucket', 'DeleteBucket', 'PutObjectAcl', 'PutBucketAcl',
    'CreateMultipartUpload', 'AbortMultipartUpload'])
