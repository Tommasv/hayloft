# Changelog

## Unreleased

- First version: an S3-compatible API for local development (buckets, objects, listings v1 and v2, multipart
  uploads, copy, batch delete, ranges, conditional requests, canned ACLs, checksums, SigV4 with presigned URLs and
  streaming uploads, path-style and virtual-host addressing, CORS).
- Console: bucket and folder browser with previews, search, drag-and-drop upload of files and folders, selection and
  delete, object detail with metadata, URLs and presigned links; live request log with filters and the expected
  canonical request on signature errors; Connect page with keys and snippets; empty a bucket and reset to the seed.
- Seed file with buckets and access keys, `hayloft` command line, MinIO credential variables, one Docker image with
  data in a volume.
