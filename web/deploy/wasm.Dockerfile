# Архив уже объединён и проверен merge-wasm.py. Компрессоры нужны только
# этой стадии; в готовом образе службы их нет.
ARG RAW_IMAGE=scratch
FROM debian:bookworm-slim AS compressed
RUN apt-get update \
 && apt-get install -y --no-install-recommends brotli gzip diffutils \
 && rm -rf /var/lib/apt/lists/*
COPY wasm/ /wasm/
COPY compress-wasm.sh /compress-wasm.sh
RUN sh /compress-wasm.sh /wasm

FROM ${RAW_IMAGE}
USER root
COPY --from=compressed /wasm/ /srv/takt/static/wasm/
RUN chmod 0755 /srv/takt/static/wasm
USER takt
