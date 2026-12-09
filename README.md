# Hayloft

S3-compatible object storage for local development and tests: a small Docker container in place of a cloud bucket,
MinIO or LocalStack, with a web console that shows what your application stored and every request it sent.

<picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/browser-dark.png">
    <img alt="The Hayloft file browser: product photos in a bucket, with a preview and the details of the selected image" src="docs/images/browser-light.png">
</picture>

```bash
docker run -d --name hayloft -v hayloft-data:/app/data \
    -p 127.0.0.1:9000:9000 -p 127.0.0.1:9001:9001 ghcr.io/tommasv/hayloft:0.1
```

S3 API on `http://localhost:9000` (access key `hayloft`, secret key `hayloft-secret`, any region), console on
`http://localhost:9001`. Hayloft is for development and tests, not for production data.

- [Quick start](#quick-start)
- [What you get](#what-you-get)
- [Connecting your application](#connecting-your-application)
- [How it compares](#how-it-compares)
- [Project status](#project-status)
- [Development](#development)
- [Related tools](#related-tools)
- Reference: [configuration](docs/configuration.md), [compatibility](docs/compatibility.md),
  [changelog](CHANGELOG.md)

## Quick start

The image is published for `linux/amd64` and `linux/arm64`. The command above starts Hayloft without buckets; create
one in the console or with any S3 client. With the [AWS CLI](https://aws.amazon.com/cli/):

```bash
export AWS_ACCESS_KEY_ID=hayloft AWS_SECRET_ACCESS_KEY=hayloft-secret AWS_REGION=us-east-1
export AWS_ENDPOINT_URL=http://localhost:9000

aws s3 mb s3://uploads
aws s3 cp photo.jpg s3://uploads/photos/photo.jpg
aws s3 ls s3://uploads --recursive
aws s3 presign s3://uploads/photos/photo.jpg --expires-in 600
```

Data lives in the `hayloft-data` volume: object contents as files, metadata and the request log in one SQLite
database. To create buckets and keys on every start, mount a [seed file](docs/configuration.md#seed-file). To remove
everything again:

```bash
docker rm -f hayloft && docker volume rm hayloft-data
```

### With Docker Compose

The repository contains a compose file that builds the image and mounts an example seed file with the buckets
`uploads` and `public`:

```bash
git clone https://github.com/Tommasv/hayloft.git
cd hayloft
docker compose up -d --build
```

## What you get

**Browser.** Buckets and folders, previews of images, video, audio, PDF and text, search, drag-and-drop upload of
files and folders, delete with confirmation, and an object detail with metadata, ready-made URLs and presigned links.

<picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/object-detail-dark.png">
    <img alt="Object detail: size, type, ETag, access, URLs, presigned URL form and user metadata of a JSON export" src="docs/images/object-detail-light.png">
</picture>

**Request log.** Every S3 request from your application, live, with operation, key, status, size, duration, the
key that signed it and its headers. Your tests can read the same log over a [JSON API](docs/configuration.md#request-log-api).

<picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/upload-to-requests-dark.gif">
    <img alt="An application uploads an invoice PDF; the PutObject request appears at the top of the request log at once and its detail opens" src="docs/images/upload-to-requests-light.gif">
</picture>

<picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/requests-dark.png">
    <img alt="The request log: uploads, multipart parts, listings, a NoSuchKey and a SignatureDoesNotMatch error" src="docs/images/requests-light.png">
</picture>

**Signature errors you can read.** When a signature does not match, the request detail shows the canonical request
Hayloft expected, the usual way to find what the client did differently: another host, path encoding or header value.

<picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/signature-error-dark.png">
    <img alt="Detail of a PutObject rejected with SignatureDoesNotMatch, with the canonical request Hayloft expected" src="docs/images/signature-error-light.png">
</picture>

**And also**

- The S3 API the official SDKs expect: SigV4 and presigned URLs, path-style and virtual-host addressing, multipart
  uploads, checksums, conditional requests and S3 error codes. Details and the parts of S3 that are left out are in
  [compatibility](docs/compatibility.md).
- One-click reset: empty a bucket, or return everything to the seed file.
- A Connect page with the endpoint, keys and snippets for `.env`, the AWS CLI, the JavaScript and PHP SDKs,
  Flysystem and Docker Compose.
- A `hayloft` [command](docs/configuration.md#command-line) in the image for buckets, keys and the request log.
- The console works on desktop, tablet and phone, in light and dark mode.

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

**Laravel** (with `league/flysystem-aws-s3-v3` installed)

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

## How it compares

Hayloft does one job: an S3 endpoint on your machine that shows what your application does with it. The other
projects are object stores for real data (MinIO, SeaweedFS, Garage) or an emulator of many AWS services
(LocalStack). Every statement about them links to its source; all were checked on 2026-12-09.

| | Hayloft | MinIO (community) | SeaweedFS | Garage | LocalStack |
|---|---|---|---|---|---|
| Built for | Development and tests | High-performance object storage for AI and analytics workloads [M1] | Distributed storage for billions of files [S1] | Self-hosted, small to medium, geo-distributed [G1] | Developing and testing AWS applications locally [L1] |
| Status | Active personal project | Repository archived on 2026-04-25, "no longer maintained", source only, no binaries; the vendor points to AIStor [M1] | Active [S1] | Active, v2.6.0 [G2] | Repository archived on 2026-03-23; the image needs an account and auth token [L1] [L2] |
| License | MIT | AGPLv3 [M1] | Apache 2.0 [S1] | AGPLv3 [G1] | Free Hobby plan for non-commercial use, paid plans [L3] |
| First start | One `docker run`, key ready | Build from source or build the image yourself [M1] | `weed mini`, one command [S2] | `garage server --single-node --default-bucket` (since v2.3.0) [G2] | Container with an auth token [L2] |
| Web console with a file browser | Yes | Embedded object browser [M1]; the console was marked deprecated in May 2025 [M2] | Filer UI and Admin UI ("still work in progress") [S2] [S3] | Admin web UI since v2.6.0 [G2] | Resource Browser on app.localstack.cloud [L4] |
| Log of S3 requests | Live in the console and over a JSON API, with the expected canonical request on signature errors | `mc admin trace` on the command line [M3]; `mc` archived 2026-07-14 [M4] | Audit log to Fluentd, no UI [S4] | Debug logging (`RUST_LOG`) [G2] | App Inspector; Hobby keeps 10 operations, paid plans 1,000 [L3] |
| Versioning, object lock | No | Yes [M5] [M6] | Yes [S5] | No [G3] | Versioning yes [L5] |
| IAM, bucket policies | No, a key can do everything | Users and policies [M7] | Yes [S5] | No bucket policies, per-key bucket permissions [G3] [G2] | Not checked |
| More than one node | No | Yes, distributed mode [M8] | Yes [S1] | Yes [G1] | Not applicable |
| Data kept after a restart | Yes, in a volume | Yes | Yes | Yes | Not by default; persistence is in paid plans [L6] [L3] |

Pick Hayloft when you want an S3 endpoint for development and tests and need to see what your application sends.
Pick one of the others when you store data that matters, need versioning, object lock, IAM or several nodes, or
emulate other AWS services as well.

Sources:
[M1] [minio/minio README](https://github.com/minio/minio),
[M2] [MinIO RELEASE.2025-05-24T17-08-30Z](https://github.com/minio/minio/releases/tag/RELEASE.2025-05-24T17-08-30Z),
[M3] [MinIO debugging guide](https://github.com/minio/minio/blob/master/docs/debugging/README.md),
[M4] [minio/mc](https://github.com/minio/mc),
[M5] [MinIO versioning guide](https://github.com/minio/minio/blob/master/docs/bucket/versioning/README.md),
[M6] [MinIO object lock guide](https://github.com/minio/minio/blob/master/docs/bucket/retention/README.md),
[M7] [MinIO multi-user guide](https://github.com/minio/minio/blob/master/docs/multi-user/README.md),
[M8] [Distributed MinIO](https://github.com/minio/minio/blob/master/docs/distributed/README.md);
[S1] [seaweedfs/seaweedfs](https://github.com/seaweedfs/seaweedfs),
[S2] [Quick start with weed mini](https://github.com/seaweedfs/seaweedfs/wiki/Quick-Start-with-weed-mini),
[S3] [Admin UI](https://github.com/seaweedfs/seaweedfs/wiki/Admin-UI),
[S4] [S3 API audit log](https://github.com/seaweedfs/seaweedfs/wiki/S3-API-Audit-log),
[S5] [Amazon S3 API](https://github.com/seaweedfs/seaweedfs/wiki/Amazon-S3-API);
[G1] [Garage repository](https://github.com/deuxfleurs-org/garage),
[G2] [Garage quick start](https://garagehq.deuxfleurs.fr/documentation/quick-start/),
[G3] [Garage S3 compatibility](https://garagehq.deuxfleurs.fr/documentation/reference-manual/s3-compatibility/);
[L1] [localstack/localstack](https://github.com/localstack/localstack),
[L2] [LocalStack auth token](https://docs.localstack.cloud/getting-started/auth-token/),
[L3] [LocalStack pricing](https://www.localstack.cloud/pricing),
[L4] [LocalStack Resource Browser](https://docs.localstack.cloud/aws/connecting/console/resource-browser/),
[L5] [LocalStack S3](https://docs.localstack.cloud/aws/services/s3/),
[L6] [LocalStack persistence](https://docs.localstack.cloud/aws/developer-tools/snapshots/persistence/).

## Project status

Hayloft is a personal project. I mostly fix what I use myself; bug reports and pull requests are welcome in
[issues](https://github.com/Tommasv/hayloft/issues). It is written with the help of AI and covered by tests against
real clients: the AWS SDK for JavaScript, the AWS CLI, the AWS SDK for PHP and Flysystem.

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
docker compose build hayloft
docker compose --profile screenshots run --rm screenshots
docker compose --profile screenshots down

# the images in this README (written to docs/images)
SCREENSHOT_DIR=./docs/images docker compose --profile screenshots run --rm screenshots node readme-media.mjs
docker compose --profile screenshots down
```

## Related tools

Other open-source tools from the same author:

- [Postroom](https://github.com/Tommasv/postroom): a local SMTP inbox that shows how each email will fare in Outlook,
  Gmail and Apple Mail.
- [Strata](https://github.com/Tommasv/strata): a local database studio with one-click database states and a
  rule-based query advisor.
- [Docket](https://github.com/Tommasv/docket): a background job queue that needs nothing but PostgreSQL, with a
  dashboard and a SQL protocol.
- [Source Cascade](https://github.com/Tommasv/source-cascade): queries several unreliable sources in order, falls
  back on outages and keeps the provenance of every answer.

## License

[MIT](LICENSE)
