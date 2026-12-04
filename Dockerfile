FROM node:22-alpine
WORKDIR /app
COPY package.json server.mjs ./
COPY lib ./lib
COPY public ./public
COPY data/seed-nodes.json ./data/seed-nodes.json
EXPOSE 3868
CMD ["node", "server.mjs"]
