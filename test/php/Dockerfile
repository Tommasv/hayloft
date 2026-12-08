FROM php:8.4-cli-alpine
COPY --from=composer:2 /usr/bin/composer /usr/bin/composer
WORKDIR /app
RUN composer require --no-interaction --no-progress aws/aws-sdk-php:^3.3 league/flysystem-aws-s3-v3:^3.29 \
    && rm -rf /root/.composer/cache
