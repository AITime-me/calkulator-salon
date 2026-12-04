FROM node:22-alpine
WORKDIR /app
COPY staging/package.json staging/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY staging/server.js ./server.js
COPY index.html ./legacy.html
COPY analytics ./analytics
EXPOSE 8080
CMD ["node", "server.js"]
