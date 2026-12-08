export const validateBucketName = (name: string): string | null => {
    if (name.length < 3 || name.length > 63) {
        return 'a bucket name has 3 to 63 characters'
    }

    if (! /^[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(name)) {
        return 'a bucket name has lowercase letters, digits, dots and hyphens and starts and ends with a letter or '
            + 'digit'
    }

    if (name.includes('..') || /^\d+\.\d+\.\d+\.\d+$/.test(name)) {
        return 'a bucket name cannot contain two dots in a row or look like an IP address'
    }

    if (name.startsWith('xn--') || name.endsWith('-s3alias') || name.endsWith('--ol-s3')) {
        return 'a bucket name cannot start with "xn--" or end with "-s3alias" or "--ol-s3"'
    }

    return null
}

export const validateKey = (key: string): string | null => {
    if (key === '') {
        return 'the key is empty'
    }

    if (Buffer.byteLength(key) > 1024) {
        return 'the key is longer than 1024 bytes'
    }

    return null
}
