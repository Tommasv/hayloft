export class S3Error extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
        message: string,
        readonly extra: Record<string, string> = {},
    ) {
        super(message)
    }
}

export const errors = {
    accessDenied: (message = 'Access Denied') => new S3Error(403, 'AccessDenied', message),
    invalidAccessKeyId: () => new S3Error(403, 'InvalidAccessKeyId',
        'The AWS Access Key Id you provided does not exist in our records.'),
    signatureDoesNotMatch: (extra: Record<string, string> = {}) => new S3Error(403, 'SignatureDoesNotMatch',
        'The request signature we calculated does not match the signature you provided. Check your key and signing '
        + 'method.', extra),
    requestTimeTooSkewed: () => new S3Error(403, 'RequestTimeTooSkewed',
        'The difference between the request time and the current time is too large.'),
    expiredPresign: () => new S3Error(403, 'AccessDenied', 'Request has expired'),
    authorizationMalformed: (message: string) => new S3Error(400, 'AuthorizationHeaderMalformed', message),
    authorizationQueryMalformed: (message: string) => new S3Error(400, 'AuthorizationQueryParametersError', message),
    noSuchBucket: (bucket: string) => new S3Error(404, 'NoSuchBucket', 'The specified bucket does not exist', {
        BucketName: bucket,
    }),
    noSuchKey: (key: string) => new S3Error(404, 'NoSuchKey', 'The specified key does not exist.', {
        Key: key,
    }),
    noSuchUpload: (uploadId: string) => new S3Error(404, 'NoSuchUpload',
        'The specified upload does not exist. The upload ID may be invalid, or the upload may have been aborted or '
        + 'completed.', {
            UploadId: uploadId,
        }),
    bucketAlreadyOwnedByYou: (bucket: string) => new S3Error(409, 'BucketAlreadyOwnedByYou',
        'Your previous request to create the named bucket succeeded and you already own it.', {
            BucketName: bucket,
        }),
    bucketNotEmpty: (bucket: string) => new S3Error(409, 'BucketNotEmpty',
        'The bucket you tried to delete is not empty', {
            BucketName: bucket,
        }),
    invalidBucketName: (bucket: string) => new S3Error(400, 'InvalidBucketName',
        'The specified bucket is not valid.', {
            BucketName: bucket,
        }),
    keyTooLong: () => new S3Error(400, 'KeyTooLongError', 'Your key is too long'),
    invalidArgument: (message: string, name?: string, value?: string) => new S3Error(400, 'InvalidArgument',
        message, name === undefined ? {} : {
            ArgumentName: name,
            ArgumentValue: value ?? '',
        }),
    invalidRequest: (message: string) => new S3Error(400, 'InvalidRequest', message),
    malformedXml: () => new S3Error(400, 'MalformedXML',
        'The XML you provided was not well-formed or did not validate against our published schema'),
    invalidRange: (size: number) => new S3Error(416, 'InvalidRange', 'The requested range is not satisfiable', {
        ActualObjectSize: String(size),
    }),
    preconditionFailed: (condition: string) => new S3Error(412, 'PreconditionFailed',
        'At least one of the pre-conditions you specified did not hold', {
            Condition: condition,
        }),
    badDigest: () => new S3Error(400, 'BadDigest', 'The Content-MD5 you specified did not match what we received.'),
    invalidDigest: () => new S3Error(400, 'InvalidDigest', 'The Content-MD5 you specified is not valid.'),
    contentSha256Mismatch: () => new S3Error(400, 'XAmzContentSHA256Mismatch',
        'The provided \'x-amz-content-sha256\' header does not match what was computed.'),
    checksumMismatch: (algorithm: string) => new S3Error(400, 'BadDigest',
        `The ${algorithm.toUpperCase()} you specified did not match the calculated checksum.`),
    incompleteBody: () => new S3Error(400, 'IncompleteBody',
        'You did not provide the number of bytes specified by the Content-Length HTTP header.'),
    entityTooLarge: (max: number) => new S3Error(400, 'EntityTooLarge',
        'Your proposed upload exceeds the maximum allowed size', {
            MaxSizeAllowed: String(max),
        }),
    entityTooSmall: () => new S3Error(400, 'EntityTooSmall',
        'Your proposed upload is smaller than the minimum allowed object size.'),
    invalidPart: () => new S3Error(400, 'InvalidPart',
        'One or more of the specified parts could not be found. The part may not have been uploaded, or the '
        + 'specified entity tag may not match the part\'s entity tag.'),
    invalidPartOrder: () => new S3Error(400, 'InvalidPartOrder',
        'The list of parts was not in ascending order. Parts must be ordered by part number.'),
    notImplemented: (what: string) => new S3Error(501, 'NotImplemented',
        `${what} is not implemented by Hayloft. See the README for the supported operations.`),
    methodNotAllowed: () => new S3Error(405, 'MethodNotAllowed',
        'The specified method is not allowed against this resource.'),
    internal: () => new S3Error(500, 'InternalError', 'We encountered an internal error. Please try again.'),
}
