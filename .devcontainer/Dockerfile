ARG BASE_IMAGE
# Microsoft base image pinned by digest (multi-arch index, amd64 and arm64). Override with BASE_IMAGE to use a mirror of it.
FROM ${BASE_IMAGE:-mcr.microsoft.com/devcontainers/base:ubuntu-24.04@sha256:d94c97dd9cacf183d0a6fd12a8e87b526e9e928307674ae9c94139139c0c6eae}

SHELL ["/bin/bash", "-o", "pipefail", "-c"]
USER root

# Feed overrides: base URLs only, never credentials. Empty means the public default (see install-toolchain.sh).
ARG APT_MIRROR_URL
ARG NODE_DIST_URL
ARG NPM_REGISTRY_URL
ARG JDK_DOWNLOAD_URL
ARG MAVEN_MIRROR_URL
ARG HASHICORP_RELEASES_URL
ARG GITHUB_URL
ARG MS_PACKAGES_URL
ARG PIP_INDEX_URL

COPY toolchain.env install-toolchain.sh checkov-requirements.txt /opt/devcontainer-toolchain/

RUN bash /opt/devcontainer-toolchain/install-toolchain.sh apt-base
RUN bash /opt/devcontainer-toolchain/install-toolchain.sh azure-cli
RUN bash /opt/devcontainer-toolchain/install-toolchain.sh node
RUN bash /opt/devcontainer-toolchain/install-toolchain.sh jdk
RUN bash /opt/devcontainer-toolchain/install-toolchain.sh maven
RUN bash /opt/devcontainer-toolchain/install-toolchain.sh terraform
RUN bash /opt/devcontainer-toolchain/install-toolchain.sh tflint
RUN bash /opt/devcontainer-toolchain/install-toolchain.sh azd
RUN bash /opt/devcontainer-toolchain/install-toolchain.sh func
RUN bash /opt/devcontainer-toolchain/install-toolchain.sh checkov \
    && rm -rf /opt/devcontainer-toolchain

ENV JAVA_HOME=/usr/lib/jvm/msopenjdk-21

USER vscode
