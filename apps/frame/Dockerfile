FROM oven/bun:1.3.13
WORKDIR /app
ENV FRAME_WEB_ROOT=/app/web/dist
COPY dist/server.mjs ./server.mjs
COPY web/dist ./web/dist
USER 65532:65532
EXPOSE 8080
CMD ["bun", "run", "/app/server.mjs"]
