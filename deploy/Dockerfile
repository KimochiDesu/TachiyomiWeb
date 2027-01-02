# Tachiyomi Web: the website, its Node server and the Java extension runner in one image.
# Build the parts first (npm run build && npm run build:runner), then run deploy/package.mjs,
# which puts everything this file copies into deploy/out/.
FROM eclipse-temurin:21-jre-noble

# Node.js comes from the official image (same glibc family as Ubuntu)
COPY --from=node:22-bookworm-slim /usr/local/bin/node /usr/local/bin/node

# ffmpeg makes the videos in data/videos play in every browser (server/convert.mjs). The second package lets it use an
# Intel graphics chip (LOCAL_VAAPI); other kinds of computers don't have it
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg \
 && (apt-get install -y --no-install-recommends intel-media-va-driver-non-free || true) \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY app/ ./

ENV NODE_ENV=production \
    PORT=8080 \
    RUNNER_DATA=/data/runner \
    SYNC_DATA=/data/sync \
    USERS_FILE=/data/users.json \
    RUNNER_JAVA=java \
    HOME=/tmp

VOLUME ["/data"]
EXPOSE 8080
CMD ["node", "server.mjs"]
