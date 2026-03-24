FROM node:20-slim

WORKDIR /app

# 패키지 설치
COPY package*.json ./
RUN npm install --production

# 소스 복사
COPY . .

# 데이터 디렉토리 생성
RUN mkdir -p /data/backups

# 포트
EXPOSE 3000

# 환경변수
ENV NODE_ENV=production
ENV DATA_DIR=/data

CMD ["node", "server/index.js"]
