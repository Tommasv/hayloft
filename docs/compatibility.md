# Compatibility

[Back to the README](../README.md)

- [S3 API](#s3-api)
- [Supported versions](#supported-versions)
- [Not supported](#not-supported)

## S3 API

- **Buckets**: create, delete, head, list, location, public read access per bucket.
- **Objects**: put, get, head, delete, batch delete, copy (with `COPY` or `REPLACE` metadata), ranged reads,
  `partNumber` reads, conditional reads and writes (`If-Match`, `If-None-Match`, `If-Modified-Since`,
  `If-Unmodified-Since`), user metadata, `Cache-Control`, `Content-Disposition`, `Content-Encoding`,
  `Content-Language`, `Expires`, `response-*` overrides, canned ACLs `private` and `public-read`.
- **Listings**: ListObjectsV2 and ListObjects (v1) with `prefix`, `delimiter`, `max-keys`, continuation tokens,
  `start-after`, `marker` and `encoding-type=url`.
- **Multipart uploads**: create, upload part, complete, abort, list parts, list uploads; ETags in the S3 format
  (`"…-N"`), 5 MiB minimum part size.
- **Signatures**: AWS Signature Version 4 in the `Authorization` header and in presigned URLs (up to 7 days),
  streaming uploads (`STREAMING-AWS4-HMAC-SHA256-PAYLOAD`, `STREAMING-UNSIGNED-PAYLOAD-TRAILER`) with chunk
  signatures, `x-amz-content-sha256` and `Content-MD5` verified, 15-minute clock skew.
- **Checksums**: CRC32, CRC32C, CRC64NVME, SHA-1 and SHA-256 from headers or trailers are verified, stored and
  returned in checksum mode, so SDKs with default integrity protection work unchanged.
- **Addressing**: path style (`http://localhost:9000/bucket/key`) and virtual host
  (`http://bucket.localhost:9000/key`, hostnames from `HAYLOFT_DOMAINS`).
- **CORS**: browsers can upload with presigned URLs straight from your front end; `HAYLOFT_CORS_ORIGINS` limits the
  allowed origins.

## Supported versions

| What | Supported | Tested |
|---|---|---|
| Docker image | `linux/amd64` and `linux/arm64`, built from `node:24-slim` | Both pulled from the registry and passed the end-to-end runs with all clients below (amd64 under emulation); arm64 natively uses 33 MiB of memory idle |
| Without Docker | Node.js 24 or newer | Node.js 24 on Linux |
| AWS SDK for JavaScript v3 | `@aws-sdk/client-s3`, `lib-storage` and `s3-request-presigner` 3.x | 25 HTTP tests and an end-to-end run against the image: buckets, objects, Unicode keys, ranges, conditionals, copy, checksums, aws-chunked uploads, ACLs, paging, multipart, presigned GET and PUT, virtual host, wrong keys |
| AWS CLI | 2.27 | `s3 cp`, `ls`, `sync`, `rm --recursive`, `mb`, `rb --force`, `presign`, 20 MiB multipart, `s3api head-object`, `get-object --range`, `copy-object`, `list-objects-v2` paging, wrong secret |
| AWS SDK for PHP | 3.x on PHP 8.4 | `putObject`, `getObject`, metadata, `doesObjectExistV2`, `MultipartUploader`, presigned URLs, `NoSuchKey` |
| Flysystem | `league/flysystem-aws-s3-v3` 3.x | write, read, streams, `fileExists`, `fileSize`, `mimeType`, visibility, public and temporary URLs, copy, move, directories, deep and shallow listing, delete |
| Laravel | 13 with `league/flysystem-aws-s3-v3` | The `.env` from the README: `Storage::put`, `get`, `files`, `url` and `temporaryUrl` |
| Console | Current desktop and mobile browsers | Chromium at phone, tablet and desktop widths in light and dark mode |

## Not supported

Hayloft covers what applications and their SDKs use in development. These parts of S3 are left out:

- Versioning, object lock, retention and legal hold.
- IAM, bucket policies, STS and temporary credentials; access is all or nothing per key, plus public read.
- Encryption at rest: `x-amz-server-side-encryption` and SSE-C headers are accepted and ignored, objects are stored
  as plain files.
- Requests for a specific object version (`versionId`) are refused with `NotImplemented`.
- Object and bucket tagging (`GetObjectTagging` returns an empty set, writes are refused), lifecycle, replication,
  website hosting, inventory, analytics, notifications and logging configuration (reads answer that no
  configuration exists, writes are refused with `NotImplemented`).
- `UploadPartCopy`, `SelectObjectContent`, `RestoreObject`, `GetObjectAttributes` and browser POST uploads with a
  policy document.
- Signature Version 2 and SigV4a (multi-region signatures).
- Storage classes other than `STANDARD`; the header is accepted and stored, nothing else changes.
- Existing MinIO data directories, the `mc` admin API and the MinIO console API.
