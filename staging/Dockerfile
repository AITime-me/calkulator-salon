FROM node:22-alpine
WORKDIR /app
COPY staging/package.json ./
RUN npm install --omit=dev --ignore-scripts
COPY staging/server.js ./server.js
COPY index.html ./legacy.html
EXPOSE 8080
CMD ["node", "server.js"]
