FROM node:24-alpine
RUN apk add --no-cache ffmpeg
WORKDIR /app
COPY src ./src
USER node
ENTRYPOINT ["node", "src/main.ts"]
