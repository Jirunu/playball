# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS node
FROM ghcr.io/astral-sh/uv:0.8.22-python3.12-bookworm-slim AS python
FROM ghcr.io/astral-sh/uv:0.8.22 AS uv
FROM jenkins/jenkins:lts-jdk21

USER root

COPY --from=node /usr/local/ /usr/local/
COPY --from=python /usr/local/ /usr/local/
COPY --from=uv /uv /uvx /usr/local/bin/

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl gnupg util-linux \
    && install -m 0755 -d /etc/apt/keyrings \
    && curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc \
    && chmod a+r /etc/apt/keyrings/docker.asc \
    && . /etc/os-release \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $VERSION_CODENAME stable" > /etc/apt/sources.list.d/docker.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends docker-ce-cli docker-compose-plugin \
    && corepack enable pnpm \
    && corepack prepare pnpm@10.34.5 --activate \
    && rm -rf /var/lib/apt/lists/*

USER jenkins
