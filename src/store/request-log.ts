import { EventEmitter } from 'node:events'
import type { Sqlite } from './database.js'

export type AuthKind = 'signed' | 'presigned' | 'anonymous' | 'invalid'

export type LoggedRequest = {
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
    auth: AuthKind
    remoteAddress: string | null
    userAgent: string | null
    requestHeaders: Record<string, string>
    responseHeaders: Record<string, string>
    details: Record<string, unknown> | null
}

export type NewLoggedRequest = Omit<LoggedRequest, 'id'>

export type RequestFilter = {
    bucket?: string
    operation?: string
    method?: string
    status?: string
    key?: string
    before?: number
    limit?: number
}

type Row = {
    id: number
    time: number
    method: string
    operation: string
    bucket: string | null
    key: string | null
    url: string
    status: number
    error_code: string | null
    error_message: string | null
    bytes_in: number
    bytes_out: number
    duration_ms: number
    access_key: string | null
    auth: string
    remote_address: string | null
    user_agent: string | null
    request_headers: string
    response_headers: string
    details: string | null
}

const retainedRows = 5000

const toRequest = (row: Row): LoggedRequest => ({
    id: row.id,
    time: row.time,
    method: row.method,
    operation: row.operation,
    bucket: row.bucket,
    key: row.key,
    url: row.url,
    status: row.status,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    bytesIn: row.bytes_in,
    bytesOut: row.bytes_out,
    durationMs: row.duration_ms,
    accessKey: row.access_key,
    auth: row.auth as AuthKind,
    remoteAddress: row.remote_address,
    userAgent: row.user_agent,
    requestHeaders: JSON.parse(row.request_headers) as Record<string, string>,
    responseHeaders: JSON.parse(row.response_headers) as Record<string, string>,
    details: row.details === null ? null : JSON.parse(row.details) as Record<string, unknown>,
})

export const createRequestLog = (sqlite: Sqlite) => {
    const events = new EventEmitter()
    events.setMaxListeners(200)
    const insert = sqlite.prepare(`
        INSERT INTO requests (time, method, operation, bucket, key, url, status, error_code, error_message, bytes_in,
            bytes_out, duration_ms, access_key, auth, remote_address, user_agent, request_headers, response_headers,
            details)
        VALUES (@time, @method, @operation, @bucket, @key, @url, @status, @error_code, @error_message, @bytes_in,
            @bytes_out, @duration_ms, @access_key, @auth, @remote_address, @user_agent, @request_headers,
            @response_headers, @details)
    `)
    let inserted = 0

    return {
        events,

        record(entry: NewLoggedRequest): LoggedRequest {
            const id = Number(insert.run({
                time: entry.time,
                method: entry.method,
                operation: entry.operation,
                bucket: entry.bucket,
                key: entry.key,
                url: entry.url,
                status: entry.status,
                error_code: entry.errorCode,
                error_message: entry.errorMessage,
                bytes_in: entry.bytesIn,
                bytes_out: entry.bytesOut,
                duration_ms: entry.durationMs,
                access_key: entry.accessKey,
                auth: entry.auth,
                remote_address: entry.remoteAddress,
                user_agent: entry.userAgent,
                request_headers: JSON.stringify(entry.requestHeaders),
                response_headers: JSON.stringify(entry.responseHeaders),
                details: entry.details === null ? null : JSON.stringify(entry.details),
            }).lastInsertRowid)
            inserted++

            if (inserted % 100 === 0) {
                sqlite.prepare('DELETE FROM requests WHERE id <= ?').run(id - retainedRows)
            }

            const logged = {
                ...entry,
                id,
            }
            events.emit('request', logged)

            return logged
        },

        list(filter: RequestFilter = {}): LoggedRequest[] {
            const conditions: string[] = []
            const params: unknown[] = []
            const add = (condition: string, value: unknown) => {
                conditions.push(condition)
                params.push(value)
            }

            if (filter.bucket !== undefined) {
                add('bucket = ?', filter.bucket)
            }

            if (filter.operation !== undefined) {
                add('operation = ?', filter.operation)
            }

            if (filter.method !== undefined) {
                add('method = ?', filter.method.toUpperCase())
            }

            if (filter.key !== undefined) {
                add('key = ?', filter.key)
            }

            if (filter.status === 'error') {
                conditions.push('status >= 400')
            } else if (filter.status !== undefined && /^\d{3}$/.test(filter.status)) {
                add('status = ?', Number(filter.status))
            } else if (filter.status !== undefined && /^\dxx$/.test(filter.status)) {
                add('status / 100 = ?', Number(filter.status[0]))
            }

            if (filter.before !== undefined) {
                add('id < ?', filter.before)
            }

            const where = conditions.length === 0 ? '' : `WHERE ${conditions.join(' AND ')}`
            const limit = Math.max(1, Math.min(filter.limit ?? 200, 1000))

            return sqlite.prepare<unknown[], Row>(`SELECT * FROM requests ${where} ORDER BY id DESC LIMIT ${limit}`)
                .all(...params).map(toRequest)
        },

        get(id: number): LoggedRequest | null {
            const row = sqlite.prepare<[number], Row>('SELECT * FROM requests WHERE id = ?').get(id)

            return row === undefined ? null : toRequest(row)
        },

        operations(): string[] {
            return sqlite.prepare<[], {
                operation: string
            }>('SELECT DISTINCT operation FROM requests ORDER BY operation').all().map((row) => row.operation)
        },

        clear(): number {
            const changes = sqlite.prepare('DELETE FROM requests').run().changes
            events.emit('cleared')

            return changes
        },
    }
}

export type RequestLog = ReturnType<typeof createRequestLog>
