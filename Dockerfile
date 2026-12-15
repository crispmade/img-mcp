FROM node:22-alpine

WORKDIR /app

COPY package.json server.json LICENSE README.md ./
COPY bin ./bin
COPY src ./src

RUN chmod +x /app/bin/crispmade-img-mcp.js && chown -R node:node /app

USER node

ENTRYPOINT ["node", "/app/bin/crispmade-img-mcp.js"]
