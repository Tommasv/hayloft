FROM mcr.microsoft.com/playwright:v1.65.0-noble
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg > /dev/null && rm -rf /var/lib/apt/lists/*
WORKDIR /shots
RUN npm init -y > /dev/null \
    && npm install --no-fund --no-audit playwright@1.65.0 @aws-sdk/client-s3@3 > /dev/null
COPY screenshots.mjs readme-media.mjs ./
CMD ["node", "screenshots.mjs"]
