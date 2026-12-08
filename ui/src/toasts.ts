import { ref } from 'vue'

export type Toast = {
    id: number
    kind: 'success' | 'error' | 'info'
    message: string
}

export const toasts = ref<Toast[]>([])

let nextId = 1

export const notify = (message: string, kind: Toast['kind'] = 'success') => {
    const id = nextId++
    toasts.value.push({
        id,
        kind,
        message,
    })
    setTimeout(() => {
        toasts.value = toasts.value.filter((toast) => toast.id !== id)
    }, kind === 'error' ? 7000 : 3500)
}

export const notifyError = (error: unknown) => {
    notify(error instanceof Error ? error.message : String(error), 'error')
}
