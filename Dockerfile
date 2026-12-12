FROM node:22-alpine

WORKDIR /app

COPY package.json ./
COPY shared ./shared
COPY public ./public
COPY server ./server

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["node", "server/index.js"]
