FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
ENV HUSKY=0
RUN npm install
COPY . .
ENV NODE_ENV=production
EXPOSE 3004
CMD ["npm", "run", "start"]
