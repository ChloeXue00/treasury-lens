FROM node:22-alpine
WORKDIR /app
COPY --chown=node:node package.json server.mjs ./
COPY --chown=node:node public ./public
ENV HOST=0.0.0.0 PORT=4173
USER node
EXPOSE 4173
CMD ["npm", "start"]
