import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export type Sqlite = Database.Database

const migrations = [
    `
    CREATE TABLE buckets (
        name TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        public INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE objects (
        bucket TEXT NOT NULL REFERENCES buckets (name) ON DELETE CASCADE,
        key TEXT NOT NULL,
        size INTEGER NOT NULL,
        etag TEXT NOT NULL,
        content_type TEXT NOT NULL,
        last_modified INTEGER NOT NULL,
        metadata TEXT NOT NULL DEFAULT '{}',
        headers TEXT NOT NULL DEFAULT '{}',
        acl TEXT NOT NULL DEFAULT 'private',
        storage_class TEXT NOT NULL DEFAULT 'STANDARD',
        checksum_algorithm TEXT,
        checksum_value TEXT,
        part_sizes TEXT,
        blob TEXT NOT NULL,
        PRIMARY KEY (bucket, key)
    );

    CREATE TABLE uploads (
        id TEXT PRIMARY KEY,
        bucket TEXT NOT NULL REFERENCES buckets (name) ON DELETE CASCADE,
        key TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        content_type TEXT NOT NULL,
        metadata TEXT NOT NULL DEFAULT '{}',
        headers TEXT NOT NULL DEFAULT '{}',
        acl TEXT NOT NULL DEFAULT 'private',
        storage_class TEXT NOT NULL DEFAULT 'STANDARD',
        checksum_algorithm TEXT
    );

    CREATE INDEX uploads_bucket_key ON uploads (bucket, key);

    CREATE TABLE parts (
        upload_id TEXT NOT NULL REFERENCES uploads (id) ON DELETE CASCADE,
        part_number INTEGER NOT NULL,
        size INTEGER NOT NULL,
        etag TEXT NOT NULL,
        checksum_value TEXT,
        last_modified INTEGER NOT NULL,
        blob TEXT NOT NULL,
        PRIMARY KEY (upload_id, part_number)
    );

    CREATE TABLE access_keys (
        access_key TEXT PRIMARY KEY,
        secret_key TEXT NOT NULL,
        source TEXT NOT NULL,
        created_at INTEGER NOT NULL
    );

    CREATE TABLE requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        time INTEGER NOT NULL,
        method TEXT NOT NULL,
        operation TEXT NOT NULL,
        bucket TEXT,
        key TEXT,
        url TEXT NOT NULL,
        status INTEGER NOT NULL,
        error_code TEXT,
        error_message TEXT,
        bytes_in INTEGER NOT NULL DEFAULT 0,
        bytes_out INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL,
        access_key TEXT,
        auth TEXT NOT NULL,
        remote_address TEXT,
        user_agent TEXT,
        request_headers TEXT NOT NULL,
        response_headers TEXT NOT NULL,
        details TEXT
    );

    CREATE INDEX requests_bucket ON requests (bucket, id);
    `,
]

export const openDatabase = (path: string): Sqlite => {
    if (path !== ':memory:') {
        mkdirSync(dirname(path), {
            recursive: true,
        })
    }

    const sqlite = new Database(path)
    sqlite.pragma('journal_mode = WAL')
    sqlite.pragma('synchronous = NORMAL')
    sqlite.pragma('foreign_keys = ON')
    sqlite.pragma('busy_timeout = 5000')
    sqlite.pragma('cache_size = -4000')

    const version = sqlite.pragma('user_version', {
        simple: true,
    }) as number

    for (let index = version; index < migrations.length; index++) {
        sqlite.transaction(() => {
            sqlite.exec(migrations[index])
            sqlite.pragma(`user_version = ${index + 1}`)
        })()
    }

    return sqlite
}
