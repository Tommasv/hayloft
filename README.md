# Hayloft

A small S3-compatible object storage for local development, with a web console that shows what your application
stores and what it asked for.

Hayloft runs in Docker and answers the S3 API the way the official SDKs expect: SigV4 signatures, path-style and
virtual-host addressing, multipart uploads, presigned URLs, checksums and S3 error codes. Point your application at
it, use a local key, and you can develop and test uploads, downloads and listings without a cloud account. Besides
the API it adds what a development store needs and MinIO's community edition no longer has:

- **Browser**: buckets and folders, previews of images, video, audio, PDF and text, search, drag-and-drop upload of
  files and folders, delete with confirmation, object detail with metadata, ready-made URLs and presigned links.
- **Request log**: every S3 request from your application, live, with operation, key, status, size, duration, the
  key that signed it and its headers. When a signature does not match, the detail shows the canonical request
  Hayloft expected, the usual way to find what the client did differently.
- **One-click reset**: empty a bucket, or return everything to the seed file.
- **Seed file**: buckets and access keys from a YAML file on every start.

Hayloft is meant for development and test environments, not for production data. It keeps one copy of each object
on a local disk, has no replication, no versioning and no IAM. Locally it runs without a console password and the
compose file publishes the ports on `127.0.0.1` only.

## Quick start

Run the published image (amd64 and arm64):

```bash
docker run -d --name hayloft -v hayloft-data:/app/data -p 127.0.0.1:9000:9000 -p 127.0.0.1:9001:9001 \
    ghcr.io/tommasv/hayloft:0.1
```

Or clone the repository, build the image yourself and start it with the example seed file:

```bash
git clone https://github.com/Tommasv/hayloft.git
cd hayloft
docker compose up -d --build
```

- S3 API: `http://localhost:9000`, access key `hayloft`, secret key `hayloft-secret`, any region
- Console: `http://localhost:9001`

The compose file mounts the example seed file with the buckets `uploads` and `public`; the plain `docker run`
starts without buckets (create one with `aws s3 mb s3://uploads` or in the console).

```bash
export AWS_ACCESS_KEY_ID=hayloft AWS_SECRET_ACCESS_KEY=hayloft-secret AWS_REGION=us-east-1
export AWS_ENDPOINT_URL=http://localhost:9000

aws s3 cp photo.jpg s3://uploads/photos/photo.jpg
aws s3 ls s3://uploads --recursive
aws s3 presign s3://uploads/photos/photo.jpg --expires-in 600
```

Data lives in the `hayloft-data` volume (`/app/data` in the container): object contents as files, metadata and the
request log in one SQLite database.

## Features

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
- **Console**: browser, request log and Connect page with endpoint, keys and ready-made snippets for `.env`, the
  AWS CLI, the JavaScript and PHP SDKs, Flysystem and Docker Compose; works on desktop, tablet and phone in light and
  dark mode.

### Seed file

Mount a YAML file as `/seed.yaml`. It is applied on every start and on **Reset all**, and is idempotent: buckets and
keys are matched by name, existing objects stay.

```yaml
keys:
    -   accessKey: hayloft
        secretKey: hayloft-secret

buckets:
    -   name: uploads
    -   name: public
        public: true          # anyone can read objects without a key
```

Without a seed file and without `HAYLOFT_ACCESS_KEY`, Hayloft creates the key `hayloft` / `hayloft-secret` so that
a fresh container is usable at once.

### Request log

The **Requests** page lists the newest 5000 S3 requests live. Filter by bucket, operation and status; pause the
stream while you read. Signatures and secrets are masked. Your tests can read the same data:

```bash
curl "http://localhost:9001/api/requests?bucket=uploads&operation=PutObject"
curl "http://localhost:9001/api/requests?status=error"
curl -X DELETE http://localhost:9001/api/requests
```

Filters: `bucket`, `operation`, `method`, `status` (`200`, `4xx`, `5xx` or `error`), `key`, `before`, `limit`.

### Command line

The image contains the `hayloft` command:

```bash
docker compose exec hayloft hayloft bucket:create avatars --public
docker compose exec hayloft hayloft bucket:empty uploads
docker compose exec hayloft hayloft key:create my-app my-app-secret
docker compose exec hayloft hayloft requests --limit 50
docker compose exec hayloft hayloft --help
```

## Connecting your application

Use path-style addressing unless you set up DNS for `bucket.localhost`; most SDKs have a switch for it.

From another container on the same Docker network the endpoint is `http://hayloft:9000`. Presigned URLs are signed
for the host the client uses, so a URL created inside a container with `http://hayloft:9000` opens only where that
hostname resolves. Set `HAYLOFT_PUBLIC_URL` to the address your browser uses; the console builds its URLs and
presigned links from it.

**JavaScript (AWS SDK v3)**

```js
import { S3Client } from '@aws-sdk/client-s3'

const s3 = new S3Client({
    endpoint: 'http://localhost:9000',
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: {
        accessKeyId: 'hayloft',
        secretAccessKey: 'hayloft-secret',
    },
})
```

**PHP (AWS SDK for PHP and Flysystem)**

```php
$client = new Aws\S3\S3Client([
    'version' => 'latest',
    'region' => 'us-east-1',
    'endpoint' => 'http://localhost:9000',
    'use_path_style_endpoint' => true,
    'credentials' => ['key' => 'hayloft', 'secret' => 'hayloft-secret'],
]);

$filesystem = new League\Flysystem\Filesystem(
    new League\Flysystem\AwsS3V3\AwsS3V3Adapter($client, 'uploads'),
);
```

**Laravel**

```dotenv
FILESYSTEM_DISK=s3
AWS_ACCESS_KEY_ID=hayloft
AWS_SECRET_ACCESS_KEY=hayloft-secret
AWS_DEFAULT_REGION=us-east-1
AWS_BUCKET=uploads
AWS_ENDPOINT=http://localhost:9000
AWS_URL=http://localhost:9000/uploads
AWS_USE_PATH_STYLE_ENDPOINT=true
```

**AWS CLI**: set `AWS_ENDPOINT_URL=http://localhost:9000` or pass `--endpoint-url`.

### Coming from MinIO

Hayloft uses the same ports (9000 for S3, 9001 for the console) and reads `MINIO_ROOT_USER` and
`MINIO_ROOT_PASSWORD` (or `MINIO_ACCESS_KEY` and `MINIO_SECRET_KEY`) when `HAYLOFT_ACCESS_KEY` is not set, so in many
compose files it is enough to swap the image and the command. The `mc` client is not part of the image; use the AWS
CLI or the `hayloft` command. Existing MinIO data directories cannot be read: copy the objects with
`aws s3 sync` from a running MinIO.

## Ports

| Port | What |
|---|---|
| 9000 | S3 API |
| 9001 | Console and its JSON API (`/api/…`) |

## Configuration

All settings are environment variables. Invalid values stop the start with a message.

| Variable | Default | Meaning |
|---|---|---|
| `HAYLOFT_DATA_DIR` | `/app/data` in the image, `./data` without Docker | Object files and the database |
| `HAYLOFT_DATABASE` | `$HAYLOFT_DATA_DIR/hayloft.sqlite` | SQLite database file |
| `HAYLOFT_SEED_FILE` | `/seed.yaml` in the image, `./seed.yaml` without Docker | Seed file, skipped when missing |
| `HAYLOFT_ACCESS_KEY`, `HAYLOFT_SECRET_KEY` | — | One more access key from the environment (MinIO names are read too) |
| `HAYLOFT_S3_PORT` | `9000` | S3 API port |
| `HAYLOFT_CONSOLE_PORT` | `9001` | Console port |
| `HAYLOFT_LISTEN_HOST` | `0.0.0.0` in the image, `127.0.0.1` without Docker | Listen address |
| `HAYLOFT_PUBLIC_URL` | `http://localhost:9000` | S3 address shown in the console and used for presigned links |
| `HAYLOFT_PUBLISHED_S3_PORT` | `HAYLOFT_S3_PORT` | Port in the default public URL when Docker publishes another one |
| `HAYLOFT_DOMAINS` | `localhost` | Comma-separated base hostnames for virtual-host addressing |
| `HAYLOFT_REGION` | `us-east-1` | Region reported by `GetBucketLocation` and used for console presigned links |
| `HAYLOFT_CORS_ORIGINS` | `*` | Comma-separated origins allowed to call the S3 API from a browser |
| `HAYLOFT_MAX_OBJECT_SIZE` | `5368709120` (5 GiB) | Largest single upload and largest part, in bytes |
| `HAYLOFT_CONSOLE_AUTH` | — | `user:password` for HTTP Basic auth on the console |

The compose file also reads `HAYLOFT_S3_PORT`, `HAYLOFT_CONSOLE_PORT`, `HAYLOFT_PUBLISH_ADDRESS` (`127.0.0.1`) and
`HAYLOFT_SEED_FILE` from `.env` to change the published ports and the mounted seed file.

## Security

- The compose file publishes the ports on `127.0.0.1` only, and without Docker Hayloft listens on `127.0.0.1` only.
  Expose it to a network only behind HTTPS and with `HAYLOFT_CONSOLE_AUTH`.
- The S3 API always checks signatures. Anonymous reads (`GET`, `HEAD`) work only for public buckets and for objects
  with the `public-read` ACL; anonymous writes are refused.
- `HAYLOFT_CONSOLE_AUTH` protects the console and its API with HTTP Basic auth compared in constant time;
  `/api/health` stays open. The console API shows secret keys, so do not expose it without a password.
- The console API refuses writes from other origins (protection against CSRF): a request with `Sec-Fetch-Site` other
  than `same-origin` or `none`, or with an `Origin` that matches neither `Host` nor `X-Forwarded-Host`, gets 403.
  `curl` and test suites without an `Origin` are not affected.
- Files opened from the console are served with `X-Content-Type-Options: nosniff` and
  `Content-Security-Policy: sandbox` (PDFs without the sandbox, which would stop the browser's PDF viewer), so an
  uploaded HTML file cannot run scripts in the console.
- Signatures and secrets are masked in the request log.
- The image runs Hayloft as the unprivileged `node` user (uid 1000) and makes no outgoing connections.

## Compatibility

### Supported versions

| What | Supported | Tested |
|---|---|---|
| Docker image | `linux/amd64` and `linux/arm64`, built from `node:24-slim` | Both pulled from the registry and passed the end-to-end runs with all clients below (amd64 under emulation); arm64 natively uses 33 MiB of memory idle |
| Without Docker | Node.js 24 or newer | Node.js 24 on Linux |
| AWS SDK for JavaScript v3 | `@aws-sdk/client-s3`, `lib-storage` and `s3-request-presigner` 3.x | 25 HTTP tests and an end-to-end run against the image: buckets, objects, Unicode keys, ranges, conditionals, copy, checksums, aws-chunked uploads, ACLs, paging, multipart, presigned GET and PUT, virtual host, wrong keys |
| AWS CLI | 2.27 | `s3 cp`, `ls`, `sync`, `rm --recursive`, `mb`, `rb --force`, `presign`, 20 MiB multipart, `s3api head-object`, `get-object --range`, `copy-object`, `list-objects-v2` paging, wrong secret |
| AWS SDK for PHP | 3.x on PHP 8.4 | `putObject`, `getObject`, metadata, `doesObjectExistV2`, `MultipartUploader`, presigned URLs, `NoSuchKey` |
| Flysystem | `league/flysystem-aws-s3-v3` 3.x | write, read, streams, `fileExists`, `fileSize`, `mimeType`, visibility, public and temporary URLs, copy, move, directories, deep and shallow listing, delete |
| Console | Current desktop and mobile browsers | Chromium at phone, tablet and desktop widths in light and dark mode |

### Not supported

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

## Development

All tooling runs in Docker, nothing has to be installed on your machine.

```bash
# lint, type check, unit and HTTP tests, build
docker compose --profile dev run --rm dev

# end-to-end against the built image with real clients
docker compose --profile test build
docker compose --profile test run --rm e2e        # AWS SDK for JavaScript
docker compose --profile test run --rm e2e-cli    # AWS CLI
docker compose --profile test run --rm e2e-php    # AWS SDK for PHP and Flysystem
docker compose --profile test down

# screenshots of every console screen at phone, tablet and desktop width in light and dark mode,
# with a report of overflowing or cut-off content
docker compose --profile screenshots run --rm screenshots
docker compose --profile screenshots down
```

## License

MIT
