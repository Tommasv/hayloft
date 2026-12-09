# Configuration

[Back to the README](../README.md)

- [Seed file](#seed-file)
- [Environment variables](#environment-variables)
- [Ports](#ports)
- [Command line](#command-line)
- [Request log API](#request-log-api)
- [Security](#security)

## Seed file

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

```bash
docker run -d --name hayloft -v hayloft-data:/app/data -v ./seed.yaml:/seed.yaml:ro \
    -p 127.0.0.1:9000:9000 -p 127.0.0.1:9001:9001 ghcr.io/tommasv/hayloft:0.1
```

Without a seed file and without `HAYLOFT_ACCESS_KEY`, Hayloft creates the key `hayloft` / `hayloft-secret` so that
a fresh container is usable at once.

## Environment variables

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

## Ports

| Port | What |
|---|---|
| 9000 | S3 API |
| 9001 | Console and its JSON API (`/api/…`) |

## Command line

The image contains the `hayloft` command. With `docker run` call it through `docker exec hayloft hayloft …`, with
the compose file through `docker compose exec hayloft hayloft …`:

```bash
docker exec hayloft hayloft bucket:create avatars --public
docker exec hayloft hayloft bucket:empty uploads
docker exec hayloft hayloft key:create my-app my-app-secret
docker exec hayloft hayloft requests --limit 50
docker exec hayloft hayloft --help
```

## Request log API

The **Requests** page lists the newest 5000 S3 requests live. Filter by bucket, operation and status; pause the
stream while you read. Signatures and secrets are masked. Your tests can read the same data:

```bash
curl "http://localhost:9001/api/requests?bucket=uploads&operation=PutObject"
curl "http://localhost:9001/api/requests?status=error"
curl -X DELETE http://localhost:9001/api/requests
```

Filters: `bucket`, `operation`, `method`, `status` (`200`, `4xx`, `5xx` or `error`), `key`, `before`, `limit`.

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
