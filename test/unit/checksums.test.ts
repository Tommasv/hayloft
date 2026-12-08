import { describe, expect, it } from 'vitest'
import { checksumOf } from '../../src/s3/checksums.js'

const check = Buffer.from('123456789')
const hex = (algorithm: Parameters<typeof checksumOf>[0]) => Buffer.from(checksumOf(algorithm, check), 'base64')
    .toString('hex')

describe('checksums', () => {
    it('matches the standard check values', () => {
        expect(hex('crc32')).toBe('cbf43926')
        expect(hex('crc32c')).toBe('e3069283')
        expect(hex('crc64nvme')).toBe('ae8b14860a799888')
        expect(hex('sha1')).toBe('f7c3bc1d808e04732adf679965ccc34ca7ae3441')
    })

    it('gives the same result for data split into chunks', async () => {
        const { createChecksum } = await import('../../src/s3/checksums.js')
        const data = Buffer.from('The quick brown fox jumps over the lazy dog, again and again.')

        for (const algorithm of ['crc32', 'crc32c', 'crc64nvme'] as const) {
            const checksum = createChecksum(algorithm)
            checksum.update(data.subarray(0, 7))
            checksum.update(data.subarray(7, 31))
            checksum.update(data.subarray(31))
            expect(checksum.digest().toString('base64')).toBe(checksumOf(algorithm, data))
        }
    })
})
