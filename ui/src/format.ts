export const formatSize = (bytes: number): string => {
    if (bytes < 1024) {
        return `${bytes} B`
    }

    const units = ['KB', 'MB', 'GB', 'TB']
    let value = bytes / 1024
    let unit = 0

    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024
        unit++
    }

    return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`
}

export const formatDate = (time: number): string => {
    return new Date(time).toLocaleString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    })
}

export const formatTime = (time: number): string => {
    return new Date(time).toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    })
}

export const relativeTime = (time: number, now = Date.now()): string => {
    const seconds = Math.round((now - time) / 1000)

    if (seconds < 5) {
        return 'just now'
    }

    if (seconds < 60) {
        return `${seconds}s ago`
    }

    const minutes = Math.round(seconds / 60)

    if (minutes < 60) {
        return `${minutes} min ago`
    }

    const hours = Math.round(minutes / 60)

    if (hours < 24) {
        return `${hours} h ago`
    }

    return formatDate(time)
}

export const baseName = (key: string): string => {
    const trimmed = key.endsWith('/') ? key.slice(0, -1) : key

    return trimmed.slice(trimmed.lastIndexOf('/') + 1)
}

export type FileKind = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'archive' | 'code' | 'font' | 'other'

const extension = (key: string) => {
    const name = baseName(key)
    const dot = name.lastIndexOf('.')

    return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase()
}

const textExtensions = ['txt', 'md', 'csv', 'tsv', 'log', 'ini', 'env', 'conf', 'yaml', 'yml', 'toml', 'neon']
const codeExtensions = ['json', 'xml', 'html', 'htm', 'css', 'js', 'mjs', 'ts', 'php', 'latte', 'sql', 'sh', 'py',
    'vue', 'svg']

export const fileKind = (key: string, contentType: string): FileKind => {
    const type = contentType.toLowerCase()
    const ext = extension(key)

    if (type.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'ico', 'bmp']
        .includes(ext)) {
        return 'image'
    }

    if (type.startsWith('video/') || ['mp4', 'webm', 'mov', 'm4v'].includes(ext)) {
        return 'video'
    }

    if (type.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'flac', 'm4a'].includes(ext)) {
        return 'audio'
    }

    if (type === 'application/pdf' || ext === 'pdf') {
        return 'pdf'
    }

    if (['zip', 'gz', 'tgz', 'tar', 'rar', '7z', 'bz2', 'xz', 'zst'].includes(ext)) {
        return 'archive'
    }

    if (['woff', 'woff2', 'ttf', 'otf'].includes(ext) || type.startsWith('font/')) {
        return 'font'
    }

    if (codeExtensions.includes(ext) || type.includes('json') || type.includes('xml') || type.includes('javascript')) {
        return 'code'
    }

    if (type.startsWith('text/') || textExtensions.includes(ext)) {
        return 'text'
    }

    return 'other'
}

export const isPreviewableText = (kind: FileKind) => kind === 'text' || kind === 'code'

export const typeLabel = (key: string, contentType: string): string => {
    const ext = extension(key)

    if (contentType === 'application/x-directory') {
        return 'Folder marker'
    }

    return ext === '' ? contentType : `${ext.toUpperCase()} · ${contentType.split(';')[0]}`
}
