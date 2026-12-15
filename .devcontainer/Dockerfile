ARG BASE_IMAGE_REPOSITORY
# Microsoft base image pinned by digest (multi-arch index, amd64 and arm64). The digest is committed here and is
# always appended: BASE_IMAGE_REPOSITORY only redirects the repository to a mirror that serves the same digest
# (no tag, no digest in the value), so a mutable tag can never select the image.
FROM ${BASE_IMAGE_REPOSITORY:-mcr.microsoft.com/devcontainers/base}:ubuntu-24.04@sha256:d94c97dd9cacf183d0a6fd12a8e87b526e9e928307674ae9c94139139c0c6eae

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

COPY toolchain.env install-toolchain.sh feed-guards.sh extra-ca-guards.sh checkov-requirements.txt /opt/devcontainer-toolchain/

# extra-ca/ is never copied into the image. It is mounted read-only for this one step, which validates every file
# and installs only openssl's re-encoding of each public certificate (see extra-ca-guards.sh). Needs BuildKit.
RUN --mount=type=bind,source=extra-ca,target=/mnt/extra-ca,readonly \
    bash /opt/devcontainer-toolchain/install-toolchain.sh ca-certs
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
    && rm -rf /opt/devcontainer-toolchain /mnt/extra-ca

ENV JAVA_HOME=/usr/lib/jvm/msopenjdk-21

USER vscode
