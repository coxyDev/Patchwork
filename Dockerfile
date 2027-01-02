# syntax=docker/dockerfile:1

# ---- build: compile the client and bundle the server -----------------------
FROM node:26-slim AS build
WORKDIR /app

# Install dependencies first so this layer is cached until a package.json changes.
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci

COPY tsconfig.base.json ./
COPY shared shared
COPY server server
COPY client client
RUN npm run build

# ---- runtime: one small image serving the API and the built client ---------
FROM node:26-slim
ENV NODE_ENV=production \
    PORT=8080 \
    STATIC_DIR=/app/client/dist \
    DB_SSL_CA_PATH=/certs/rds-ca.pem
WORKDIR /app

# AWS's published RDS certificate bundle, so the database connection is verified, not just encrypted.
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /certs/rds-ca.pem
# ADD applies --chmod to the parent folder as well, which left /certs without the execute bit,
# so the non-root app user could not read the file inside it. Folders need 755.
RUN chmod 755 /certs

COPY --from=build /app/server/dist server/dist
COPY --from=build /app/server/migrations server/migrations
COPY --from=build /app/client/dist client/dist

USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/dist/index.mjs"]
