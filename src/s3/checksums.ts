import { createHash, type Hash } from 'node:crypto'
import { crc32 } from 'node:zlib'

export const checksumAlgorithms = ['crc32', 'crc32c', 'crc64nvme', 'sha1', 'sha256'] as const

export type ChecksumAlgorithm = typeof checksumAlgorithms[number]

export type Checksum = {
    update(chunk: Buffer): void
    digest(): Buffer
}

const crc32cTable = (() => {
    const table = new Uint32Array(256)

    for (let index = 0; index < 256; index++) {
        let value = index

        for (let bit = 0; bit < 8; bit++) {
            value = value & 1 ? (value >>> 1) ^ 0x82f63b78 : value >>> 1
        }

        table[index] = value >>> 0
    }

    return table
})()

const crc64Tables = (() => {
    const low = new Uint32Array(256)
    const high = new Uint32Array(256)
    const polyLow = 0xac4bc9b5
    const polyHigh = 0x9a6c9329

    for (let index = 0; index < 256; index++) {
        let lo = index
        let hi = 0

        for (let bit = 0; bit < 8; bit++) {
            const carry = lo & 1
            lo = ((lo >>> 1) | ((hi & 1) << 31)) >>> 0
            hi = hi >>> 1

            if (carry) {
                lo = (lo ^ polyLow) >>> 0
                hi = (hi ^ polyHigh) >>> 0
            }
        }

        low[index] = lo
        high[index] = hi
    }

    return {
        low,
        high,
    }
})()

const crc32Checksum = (): Checksum => {
    let value = 0

    return {
        update(chunk) {
            value = crc32(chunk, value)
        },
        digest() {
            const result = Buffer.alloc(4)
            result.writeUInt32BE(value >>> 0)

            return result
        },
    }
}

const crc32cChecksum = (): Checksum => {
    let value = 0xffffffff

    return {
        update(chunk) {
            for (let index = 0; index < chunk.length; index++) {
                value = crc32cTable[(value ^ chunk[index]) & 0xff] ^ (value >>> 8)
            }
        },
        digest() {
            const result = Buffer.alloc(4)
            result.writeUInt32BE((value ^ 0xffffffff) >>> 0)

            return result
        },
    }
}

const crc64Checksum = (): Checksum => {
    let lo = 0xffffffff
    let hi = 0xffffffff

    return {
        update(chunk) {
            for (let index = 0; index < chunk.length; index++) {
                const entry = (lo ^ chunk[index]) & 0xff
                const nextLo = ((lo >>> 8) | ((hi & 0xff) << 24)) >>> 0
                const nextHi = hi >>> 8
                lo = (nextLo ^ crc64Tables.low[entry]) >>> 0
                hi = (nextHi ^ crc64Tables.high[entry]) >>> 0
            }
        },
        digest() {
            const result = Buffer.alloc(8)
            result.writeUInt32BE((hi ^ 0xffffffff) >>> 0, 0)
            result.writeUInt32BE((lo ^ 0xffffffff) >>> 0, 4)

            return result
        },
    }
}

const hashChecksum = (hash: Hash): Checksum => ({
    update(chunk) {
        hash.update(chunk)
    },
    digest() {
        return hash.digest()
    },
})

export const createChecksum = (algorithm: ChecksumAlgorithm): Checksum => {
    switch (algorithm) {
        case 'crc32':
            return crc32Checksum()
        case 'crc32c':
            return crc32cChecksum()
        case 'crc64nvme':
            return crc64Checksum()
        case 'sha1':
            return hashChecksum(createHash('sha1'))
        case 'sha256':
            return hashChecksum(createHash('sha256'))
    }
}

export const checksumOf = (algorithm: ChecksumAlgorithm, data: Buffer): string => {
    const checksum = createChecksum(algorithm)
    checksum.update(data)

    return checksum.digest().toString('base64')
}

export const isChecksumAlgorithm = (value: string): value is ChecksumAlgorithm => {
    return (checksumAlgorithms as readonly string[]).includes(value)
}

export const checksumHeader = (algorithm: ChecksumAlgorithm): string => `x-amz-checksum-${algorithm}`
