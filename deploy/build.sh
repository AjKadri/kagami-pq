#!/bin/sh
# Builds deploy/dist: one server file and the web app. Nothing else is needed on the server but Node.
set -eu
cd "$(dirname "$0")/.."
rm -rf deploy/dist
pnpm --filter web build
node_modules/.bin/esbuild deploy/server.ts --bundle --platform=node --format=esm --target=node22 \
  --legal-comments=none --outfile=deploy/dist/server.mjs \
  --banner:js="import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);"
# The daily anchor job runs as its own process, with its own user and the operator's phrase.
node_modules/.bin/esbuild services/anchor/src/anchor.ts --bundle --platform=node --format=esm --target=node22 \
  --legal-comments=none --log-level=warning --outfile=deploy/dist/anchor.mjs \
  --banner:js="import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);"
cp -R apps/web/dist deploy/dist/web
cp deploy/restart.sh deploy/kagami-pq.service deploy/kagami-anchor.service deploy/kagami-anchor.timer deploy/dist/
