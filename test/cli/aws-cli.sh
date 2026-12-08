#!/usr/bin/env bash
set -euo pipefail

work="$(mktemp -d)"
bucket=cli-bucket
passed=0

check() {
    echo "ok - $1"
    passed=$((passed + 1))
}

fail() {
    echo "not ok - $1" >&2
    exit 1
}

buckets="$(aws s3 ls)"
grep -q " $bucket\$" <<< "$buckets" || fail 'seeded bucket is listed'
check 'aws s3 ls lists the seeded bucket'

echo 'hello from the aws cli' > "$work/hello.txt"
aws s3 cp "$work/hello.txt" "s3://$bucket/docs/hello.txt" --content-type text/plain --metadata origin=cli > /dev/null
aws s3 cp "s3://$bucket/docs/hello.txt" "$work/back.txt" > /dev/null
cmp -s "$work/hello.txt" "$work/back.txt" || fail 'cp round trip'
check 'aws s3 cp uploads and downloads a file'

head="$(aws s3api head-object --bucket "$bucket" --key docs/hello.txt)"
grep -q '"origin": "cli"' <<< "$head" || fail 'metadata from head-object'
grep -q '"ContentType": "text/plain"' <<< "$head" || fail 'content type from head-object'
check 's3api head-object returns metadata and content type'

dd if=/dev/urandom of="$work/large.bin" bs=1M count=20 status=none
aws configure set default.s3.multipart_chunksize 8MB
aws s3 cp "$work/large.bin" "s3://$bucket/large.bin" > /dev/null
aws s3 cp "s3://$bucket/large.bin" "$work/large-back.bin" > /dev/null
cmp -s "$work/large.bin" "$work/large-back.bin" || fail 'multipart round trip'
etag="$(aws s3api head-object --bucket "$bucket" --key large.bin --query ETag --output text)"
[[ "$etag" == *-3\" ]] || fail "multipart etag $etag"
check 'aws s3 cp uploads 20 MiB in three parts'

mkdir -p "$work/site/css" "$work/site/img"
echo '<h1>Hi</h1>' > "$work/site/index.html"
echo 'body{}' > "$work/site/css/app.css"
head -c 2048 /dev/urandom > "$work/site/img/a.bin"
aws s3 sync "$work/site" "s3://$bucket/site" > /dev/null
count="$(aws s3 ls "s3://$bucket/site/" --recursive | wc -l)"
[[ "$count" -eq 3 ]] || fail "sync uploaded $count files"
second="$(aws s3 sync "$work/site" "s3://$bucket/site")"
[[ -z "$second" ]] || fail "second sync uploaded again: $second"
check 'aws s3 sync uploads a tree once and then skips unchanged files'

listing="$(aws s3 ls "s3://$bucket/site/")"
grep -q 'PRE css/' <<< "$listing" || fail 'folder prefixes in ls'
check 'aws s3 ls shows folders as prefixes'

pages="$(aws s3api list-objects-v2 --bucket "$bucket" --prefix site/ --page-size 1 --query 'Contents[].Key' --output text)"
[[ "$(wc -w <<< "$pages")" -eq 3 ]] || fail "paged listing returned $pages"
check 's3api list-objects-v2 pages through results'

url="$(aws s3 presign "s3://$bucket/docs/hello.txt" --expires-in 120)"
curl -fsS "$url" -o "$work/presigned.txt" || fail 'presigned download'
cmp -s "$work/hello.txt" "$work/presigned.txt" || fail 'presigned content'
check 'aws s3 presign creates a working url'

aws s3api copy-object --bucket "$bucket" --copy-source "$bucket/docs/hello.txt" --key docs/copy.txt > /dev/null
copied="$(aws s3 cp "s3://$bucket/docs/copy.txt" -)"
grep -q 'hello from the aws cli' <<< "$copied" || fail 'copy-object'
check 's3api copy-object copies within the bucket'

aws s3api get-object --bucket "$bucket" --key large.bin --range bytes=0-9 "$work/range.bin" > /dev/null
[[ "$(stat -c %s "$work/range.bin")" -eq 10 ]] || fail 'ranged get'
check 's3api get-object reads a byte range'

aws s3 rm "s3://$bucket/site" --recursive > /dev/null
[[ -z "$(aws s3 ls "s3://$bucket/site/" --recursive || true)" ]] || fail 'recursive rm'
check 'aws s3 rm --recursive deletes a prefix'

aws s3 mb s3://cli-temporary > /dev/null
aws s3 cp "$work/hello.txt" s3://cli-temporary/x.txt > /dev/null
aws s3 rb s3://cli-temporary --force > /dev/null
buckets="$(aws s3 ls)"
grep -q ' cli-temporary$' <<< "$buckets" && fail 'rb --force'
check 'aws s3 mb and rb --force manage buckets'

if AWS_SECRET_ACCESS_KEY=wrong aws s3 ls "s3://$bucket" > /dev/null 2> "$work/error.txt"; then
    fail 'wrong secret was accepted'
fi
grep -q SignatureDoesNotMatch "$work/error.txt" || fail 'wrong secret error'
check 'a wrong secret fails with SignatureDoesNotMatch'

echo "aws cli: $passed checks passed"
