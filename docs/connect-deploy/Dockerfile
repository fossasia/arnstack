FROM node:24-bookworm-slim
WORKDIR /opt/arnstack
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY bin ./bin
COPY skills ./skills
RUN install -d -m 0700 -o node -g node /data
USER node
ENTRYPOINT ["node", "bin/arnstack.mjs", "org", "serve", "/etc/arnstack/registry.json"]
