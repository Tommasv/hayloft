<?php

declare(strict_types=1);

require __DIR__ . '/../vendor/autoload.php';

use Aws\S3\Exception\S3Exception;
use Aws\S3\MultipartUploader;
use Aws\S3\S3Client;
use GuzzleHttp\Psr7\Utils;
use League\Flysystem\AwsS3V3\AwsS3V3Adapter;
use League\Flysystem\Filesystem;
use League\Flysystem\StorageAttributes;

$passed = 0;

function check(bool $condition, string $name): void
{
    global $passed;

    if (! $condition) {
        fwrite(STDERR, "not ok - {$name}\n");
        exit(1);
    }

    echo "ok - {$name}\n";
    $passed++;
}

$client = new S3Client([
    'version' => 'latest',
    'region' => 'us-east-1',
    'endpoint' => getenv('HAYLOFT_ENDPOINT') ?: 'http://localhost:9000',
    'use_path_style_endpoint' => true,
    'credentials' => [
        'key' => 'e2e-access',
        'secret' => 'e2e-secret-key',
    ],
]);
$bucket = 'php-bucket';

$client->putObject([
    'Bucket' => $bucket,
    'Key' => 'sdk/hello.json',
    'Body' => '{"hello":"php"}',
    'ContentType' => 'application/json',
    'Metadata' => [
        'origin' => 'php',
    ],
]);
$object = $client->getObject([
    'Bucket' => $bucket,
    'Key' => 'sdk/hello.json',
]);
check((string) $object['Body'] === '{"hello":"php"}', 'aws sdk putObject and getObject');
check($object['ContentType'] === 'application/json' && $object['Metadata'] === ['origin' => 'php'], 'aws sdk metadata');

check($client->doesObjectExistV2($bucket, 'sdk/hello.json'), 'aws sdk doesObjectExistV2 finds an object');
check(! $client->doesObjectExistV2($bucket, 'sdk/missing.json'), 'aws sdk doesObjectExistV2 misses a missing object');

$large = random_bytes(11 * 1024 * 1024);
$uploader = new MultipartUploader($client, Utils::streamFor($large), [
    'bucket' => $bucket,
    'key' => 'sdk/large.bin',
    'part_size' => 5 * 1024 * 1024,
]);
$result = $uploader->upload();
$back = (string) $client->getObject([
    'Bucket' => $bucket,
    'Key' => 'sdk/large.bin',
])['Body'];
check(hash('sha256', $back) === hash('sha256', $large) && str_ends_with($result['ETag'], '-3"'), 'aws sdk multipart upload');

$request = $client->createPresignedRequest($client->getCommand('GetObject', [
    'Bucket' => $bucket,
    'Key' => 'sdk/hello.json',
]), '+5 minutes');
check(file_get_contents((string) $request->getUri()) === '{"hello":"php"}', 'aws sdk presigned url');

try {
    $client->getObject([
        'Bucket' => $bucket,
        'Key' => 'sdk/missing.json',
    ]);
    check(false, 'aws sdk missing object raises NoSuchKey');
} catch (S3Exception $exception) {
    check($exception->getAwsErrorCode() === 'NoSuchKey', 'aws sdk missing object raises NoSuchKey');
}

$filesystem = new Filesystem(new AwsS3V3Adapter($client, $bucket, 'flysystem'));
$filesystem->write('docs/readme.txt', 'flysystem body', [
    'visibility' => 'public',
]);
check($filesystem->read('docs/readme.txt') === 'flysystem body', 'flysystem write and read');
check($filesystem->fileExists('docs/readme.txt') && ! $filesystem->fileExists('docs/missing.txt'), 'flysystem fileExists');
check($filesystem->fileSize('docs/readme.txt') === 14, 'flysystem fileSize');
check($filesystem->mimeType('docs/readme.txt') === 'text/plain', 'flysystem mimeType');
check($filesystem->visibility('docs/readme.txt') === 'public', 'flysystem visibility from the object acl');
check(file_get_contents($filesystem->publicUrl('docs/readme.txt')) === 'flysystem body', 'flysystem public url without credentials');

$filesystem->setVisibility('docs/readme.txt', 'private');
check($filesystem->visibility('docs/readme.txt') === 'private', 'flysystem setVisibility');

$stream = fopen('php://memory', 'r+');
fwrite($stream, 'streamed');
rewind($stream);
$filesystem->writeStream('docs/nested/stream.txt', $stream);
check(stream_get_contents($filesystem->readStream('docs/nested/stream.txt')) === 'streamed', 'flysystem writeStream and readStream');

$filesystem->copy('docs/readme.txt', 'docs/copy.txt');
$filesystem->move('docs/copy.txt', 'docs/moved.txt');
check($filesystem->fileExists('docs/moved.txt') && ! $filesystem->fileExists('docs/copy.txt'), 'flysystem copy and move');

$filesystem->createDirectory('empty');
check($filesystem->directoryExists('empty'), 'flysystem createDirectory');

$paths = $filesystem->listContents('docs', true)
    ->filter(fn (StorageAttributes $attributes) => $attributes->isFile())
    ->map(fn (StorageAttributes $attributes) => $attributes->path())
    ->toArray();
sort($paths);
check($paths === ['docs/moved.txt', 'docs/nested/stream.txt', 'docs/readme.txt'], 'flysystem deep listing');

$shallow = $filesystem->listContents('docs', false)
    ->map(fn (StorageAttributes $attributes) => $attributes->type() . ':' . $attributes->path())
    ->toArray();
sort($shallow);
check($shallow === ['dir:docs/nested', 'file:docs/moved.txt', 'file:docs/readme.txt'], 'flysystem shallow listing');

$url = $filesystem->temporaryUrl('docs/readme.txt', new DateTimeImmutable('+5 minutes'));
check(file_get_contents($url) === 'flysystem body', 'flysystem temporaryUrl');

$filesystem->delete('docs/moved.txt');
$filesystem->deleteDirectory('docs');
check(! $filesystem->fileExists('docs/readme.txt') && iterator_to_array($filesystem->listContents('docs', true)) === [], 'flysystem delete and deleteDirectory');

echo "php: {$passed} checks passed\n";
