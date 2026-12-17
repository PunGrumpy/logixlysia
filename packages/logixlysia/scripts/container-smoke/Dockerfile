# run.ts builds this from a directory that holds the packed package, a
# package.json that depends on it, and app.mjs. It sets BUN_TAG to the slim
# image of the Bun in the root packageManager field.
ARG BUN_TAG=slim
FROM oven/bun:${BUN_TAG}
WORKDIR /app
COPY package.json logixlysia.tgz ./
RUN bun install --production
COPY app.mjs ./
USER bun
CMD ["bun", "app.mjs"]
