# Dev container

The lab toolchain in one container: Node.js, Java 21 with Maven, Terraform, TFLint, Checkov, Azure CLI, Azure
Developer CLI (`azd`) and Azure Functions Core Tools. Versions are pinned in [`toolchain.env`](toolchain.env); the
reasons and the dates they were checked are in [`docs/versions.md`](../docs/versions.md).

Nothing in the build signs in to Azure or needs a secret.

## Use it

- **VS Code:** install the Dev Containers extension, open the repository and run **Dev Containers: Reopen in
  Container**.
- **Command line:** `npx @devcontainers/cli@0.92.0 build --workspace-folder .`, then `npx @devcontainers/cli@0.92.0 up
  --workspace-folder .` and `npx @devcontainers/cli@0.92.0 exec --workspace-folder . bash .devcontainer/verify-toolchain.sh`.

`verify-toolchain.sh` prints every tool's version and fails if one differs from `toolchain.env`. It is offline and
read-only.

The image supports `linux/amd64` and `linux/arm64`.

## Feeds

Every download comes from a configurable base URL and defaults to the public source. To use your organization's
feed, set the matching variable on the machine that builds the container, then rebuild with no cache
(`--build-no-cache`, or **Dev Containers: Rebuild Container Without Cache**).

| Variable | What it redirects | Public default |
|---|---|---|
| `LAB_BASE_IMAGE` | Base image (keep the digest-pinned Microsoft image, mirrored) | `mcr.microsoft.com/devcontainers/base:ubuntu-24.04@sha256:…` |
| `LAB_APT_MIRROR_URL` | Ubuntu package archive (must serve your architecture) | Ubuntu archive in the base image |
| `LAB_MS_PACKAGES_URL` | Microsoft package repository (Azure CLI) | `https://packages.microsoft.com` |
| `LAB_NODE_DIST_URL` | Node.js binary downloads | `https://nodejs.org/dist` |
| `LAB_NPM_REGISTRY_URL` | npm registry set in the container | npm's default |
| `LAB_JDK_DOWNLOAD_URL` | Microsoft Build of OpenJDK downloads | `https://aka.ms/download-jdk` |
| `LAB_MAVEN_MIRROR_URL` | Maven download and the container's Maven mirror (`org-feed`) | Maven Central |
| `LAB_HASHICORP_RELEASES_URL` | Terraform downloads | `https://releases.hashicorp.com` |
| `LAB_GITHUB_URL` | TFLint, `azd` and Core Tools release downloads | `https://github.com` |
| `LAB_PIP_INDEX_URL` | Python package index for Checkov, and pip in the container | `https://pypi.org/simple` |

PowerShell example:

```powershell
$env:LAB_NPM_REGISTRY_URL = 'https://pkgs.example.com/npm/registry'
$env:LAB_MAVEN_MIRROR_URL = 'https://pkgs.example.com/maven'
code .
```

Rules for feeds:

- **A feed must serve the same files.** A mirror has to host the same release files under the same paths as the
  public source (for example `/v24.24.0/node-v24.24.0-linux-x64.tar.xz`). The build checks every file against the
  checksums in `toolchain.env`, so a mirror that serves anything else fails the build instead of installing.
- **HTTPS only.** Downloads use HTTPS, including redirects. The apt mirror can be `http://`.
- **URLs only, never credentials.** The build rejects a feed URL with user info, a query string or special
  characters, because build arguments are visible in `docker history`. Use anonymous or network-restricted feeds for
  the build.
- **Feeds that need a login.** At run time, copy [`.npmrc.example`](../.npmrc.example) to `~/.npmrc` and
  [`maven-settings.example.xml`](../maven-settings.example.xml) to `~/.m2/settings.xml` inside the container. The
  container passes `NPM_TOKEN`, `MAVEN_FEED_USER` and `MAVEN_FEED_TOKEN` through from your machine when you have
  set them; they are never written into the image.

## How it is put together

| File | Purpose |
|---|---|
| `devcontainer.json` | Maps the `LAB_*` variables to build arguments |
| `Dockerfile` | Digest-pinned Microsoft base image; one install step per tool |
| `install-toolchain.sh` | Downloads from the feed, checks the checksum, installs |
| `toolchain.env` | Exact versions and checksums |
| `checkov-requirements.in`, `checkov-requirements.txt` | Checkov and all its dependencies, pinned with hashes |
| `verify-toolchain.sh` | Prints and checks the installed versions |

Supply-chain choices:

- The tools are installed by `install-toolchain.sh` and not by Dev Container Features. The Features' install
  scripts use fixed download hosts, accept no mirror, and don't check a checksum that is committed to this repository.
  This keeps one checksum-verified, feed-configurable path for every tool.
- Every download is checked against a checksum committed in `toolchain.env`. Azure CLI comes from the Microsoft
  apt repository; the repository key is accepted only if it has the fingerprint in `toolchain.env`, and apt checks the
  package signatures.
- Checkov installs with `--require-hashes --only-binary=:all:`, so nothing downloaded is built or run at install time.
- Not pinned: the Ubuntu packages (`curl`, `unzip`, `python3` and so on) follow the Ubuntu archive at build time.

## Update a tool

1. Change the version and checksums together in `toolchain.env`. Take the checksums from the publisher's checksum
   file (linked in the comment above each entry).
2. For Checkov, change `checkov-requirements.in` and regenerate the lock with hashes, for example
   `uv pip compile checkov-requirements.in --python-platform linux --python-version 3.12 --generate-hashes
   --no-annotate --no-header -o checkov-requirements.txt`.
3. Update [`docs/versions.md`](../docs/versions.md), build, and run `verify-toolchain.sh`.
