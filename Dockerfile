FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev && mkdir /data && chown node /data
COPY bot.js player.js player.test.js ./
RUN npm test && node --check bot.js && node --input-type=module -e "import 'discord.js'; import {generateDependencyReport} from '@discordjs/voice'; import 'opusscript'; console.log(generateDependencyReport())"
USER node
ENV MUSIC_DIR=/library DATA_DIR=/data
CMD ["node","bot.js"]
