FROM node:22-alpine
WORKDIR /app
COPY package.json server.mjs ./
COPY lib ./lib
USER node
EXPOSE 8787
CMD ["node", "server.mjs"]
