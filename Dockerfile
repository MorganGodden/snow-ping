FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install
COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
RUN npm run build

FROM node:22-slim
RUN npm install -g @anthropic-ai/claude-code
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --omit=dev
COPY --from=build /app/dist ./dist
COPY prompts ./prompts
COPY schemas ./schemas
# The monitoring dashboard's page (src/dashboard serves it from memory).
COPY web ./web

# node:22-slim ships a non-root "node" user (uid 1000, home /home/node) —
# ~/.claude under that home is what the claude-config volume mounts onto.
RUN mkdir -p /data && chown -R node:node /data /app
USER node

ENV NODE_ENV=production
CMD ["node", "dist/src/index.js"]
