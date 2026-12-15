# Dev container

The lab toolchain in one container: Node.js, Java 21 with Maven, Terraform, TFLint, Checkov, Azure CLI, Azure
Developer CLI (`azd`) and Azure Functions Core Tools. Versions are pinned in [`toolchain.env`](toolchain.env); the
reasons and the dates they were checked are in [`docs/versions.md`](../docs/versions.md).

Nothing in the build signs in to Azure or needs a credential. The only secret-mounted input is the optional bundle of public corporate CA certificates (see "Corporate CA certificate").

## Use it

- **VS Code:** install the Dev Containers extension, open the repository and run **Dev Containers: Reopen in
  Container**.
- **Command line:** `npx @devcontainers/cli@0.92.0 build --workspace-folder .`, then `npx @devcontainers/cli@0.92.0 up
  --workspace-folder .` and `npx @devcontainers/cli@0.92.0 exec --workspace-folder . bash .devcontainer/verify-toolchain.sh`.

`verify-toolchain.sh` prints every tool's version and fails unless each one equals the pin in `toolchain.env`
exactly (`2.94.10` does not pass for `2.94.1`). It is read-only and never signs in to Azure. It turns off the update
checks that `terraform` and `azd` have a switch for. It was run to completion in a container with the network disabled
(`docker run --network none`), but it makes no promise about what each tool does, so don't rely on it being
network-free.

`bash .devcontainer/test-guards.sh` checks the supply-chain guards described below (feed URL rules, the base image
digest, the extra CA rules, exact version matching). It needs only bash (plus git and openssl for the extra-ca
checks), so it runs without building the image or having Docker.

Architectures: built and verified on `linux/amd64`. `linux/arm64` is expected to work, because every pinned tool
publishes an arm64 build and its checksum is pinned, but it is unverified until CI builds it.

## Feeds

Every download comes from a configurable base URL and defaults to the public source. To use your organization's
feed, set the matching variable on the machine that builds the container, then rebuild with no cache
(`--build-no-cache`, or **Dev Containers: Rebuild Container Without Cache**).

| Variable | What it redirects | Public default |
|---|---|---|
| `LAB_BASE_IMAGE_REPOSITORY` | Repository of the base image, for a mirror that serves the same digest (see below) | `mcr.microsoft.com/devcontainers/base` |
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
- **HTTPS only, except the apt mirror.** Downloads use HTTPS, including redirects, and the build rejects an
  `http://` URL for every feed except `LAB_APT_MIRROR_URL`. apt verifies package signatures itself. The npm registry
  and the pip index are different: npm sends the token you pass in at run time to the registry it is configured with,
  and both install whatever the registry returns, so a plain `http://` feed could leak a token or be tampered with.
- **The base image is always pinned by digest.** The digest is committed in the `Dockerfile` and is always appended.
  `LAB_BASE_IMAGE_REPOSITORY` takes a repository only (for example `registry.example.com/mirror/devcontainers/base`,
  with no tag and no `@sha256:`), and the mirror must serve the same digest, which is what `docker buildx imagetools
  create` and `crane copy` give you. A value that includes a tag or a digest makes the build fail, and a mutable tag
  can never select the image. The base image runs as root before any checksum is checked, so this is what keeps the
  rest of the chain trustworthy. To use a different image, change the digest in the `Dockerfile` in a reviewed commit.
- **URLs only, never credentials.** The build rejects a feed URL with user info, a query string or special
  characters, because build arguments are visible in `docker history`. Use anonymous or network-restricted feeds for
  the build.
- **Feeds that need a login.** At run time, copy [`.npmrc.example`](../.npmrc.example) to `~/.npmrc` and
  [`maven-settings.example.xml`](../maven-settings.example.xml) to `~/.m2/settings.xml` inside the container. The
  container passes `NPM_TOKEN`, `NPM_FEED_USER`, `NPM_FEED_PASSWORD_BASE64`, `NPM_CAFILE`, `MAVEN_FEED_USER` and
  `MAVEN_FEED_TOKEN` through from your machine when you have set them, so either authentication block of
  `.npmrc.example` works. They are never written into the image. `NPM_CAFILE` is a path that must exist inside the
  container (for example a certificate you copy to your home folder there), not a path on your machine.

## Feeds that require sign-in

Authenticated build-time feeds are not supported in v1. Build arguments are visible in `docker history`, and a
`devcontainer.json` build passes no BuildKit secret, so credentials must never be passed as build arguments or
put in a feed URL. Two supported routes:

- **Anonymous proxy feed for the build.** Point the `LAB_*` variables at a proxy that needs no sign-in from the build
  machine (for example one restricted by network), and keep credentials for run time as described above.
- **Prebuild the image in your own pipeline.** This `Dockerfile` and `install-toolchain.sh` read no credential
  (the only secret they mount is the public CA bundle, `extra_ca_bundle`; `--secret` on the build command alone
  authenticates nothing). A fork has to adapt both to read the credential
  with `RUN --mount=type=secret,id=…` in the install step and use it only for that command, or use a separately
  maintained prebuilt-image pipeline that already does this. Publish the result to your own registry, and in your fork
  replace the `build` section of `devcontainer.json` with an `image` reference to it. `LAB_BASE_IMAGE_REPOSITORY`
  does not apply to a prebuilt image: it only redirects the base image to a mirror of the same digest.

## Corporate CA certificate

A TLS-inspecting proxy or a private feed can use a certificate the base image does not trust, and the build then
fails with a certificate error. The certificates are opt-in and reach the build in two steps, so that the raw files
in `.devcontainer/extra-ca/` are **never part of the build context or a builder's cache** (not even a rejected file,
such as a private key named `.crt`):

1. Copy the public certificate (PEM) to `.devcontainer/extra-ca/`, with a name ending in `.crt`. Use **one
   certificate per `.crt` file**: a file with a chain or bundle is rejected, because the JDK trust store import takes
   only the first certificate of a file. Put each certificate of a chain in its own file.
2. Validate them on your machine, outside the builder. This needs bash and openssl (Git for Windows includes both;
   use Git Bash, or WSL on Windows) and writes one bundle of re-encoded public certificates to a private temporary
   folder outside the repository, printing its path:

   ```bash
   bundle="$(bash .devcontainer/prepare-extra-ca.sh)"
   ```

3. Build the image with the bundle as a BuildKit secret (Docker Desktop and Docker Engine 23 and later use BuildKit by
   default), and delete the bundle afterwards. Pass the same `--build-arg LAB_…` values you would otherwise map from
   the `LAB_*` variables (`BASE_IMAGE_REPOSITORY`, `NPM_REGISTRY_URL` and so on, see `devcontainer.json`):

   ```bash
   docker build --no-cache --secret id=extra_ca_bundle,src="$bundle" -t lab-devcontainer:extra-ca .devcontainer
   rm -f "$bundle"
   ```

   In PowerShell: `$bundle = bash .devcontainer/prepare-extra-ca.sh`, then `docker build --no-cache --secret
   "id=extra_ca_bundle,src=$bundle" -t lab-devcontainer:extra-ca .devcontainer`, then `Remove-Item $bundle`.

4. Run the dev container from that image instead of building it: save a file such as `.devcontainer/devcontainer.local.json`
   (gitignored, never commit it) with the same `remoteUser`, `containerEnv` and `remoteEnv` as
   `devcontainer.json` and `"image": "lab-devcontainer:extra-ca"` in place of the `build` section, and open it with
   `npx @devcontainers/cli@0.92.0 up --workspace-folder . --config .devcontainer/devcontainer.local.json`.

With no certificates, none of this applies: the default `devcontainer.json` build needs no setup, no secret and no
host command, on any host OS.

Why the secret is not wired into `devcontainer.json`: the spec's `build.options` could pass
`--secret id=extra_ca_bundle,src=…`, but docker fails the build when the `src` file does not exist, so every user
without a corporate CA would have to create a placeholder file first. A host-side `initializeCommand` would have to
create the bundle on Windows, macOS and Linux alike (it runs through `cmd` on Windows, `sh` elsewhere, and bash plus
openssl are not guaranteed on Windows outside Git Bash and WSL), and a failing one would block the default build. The
two-step flow trades a little convenience for a default that always works. Passing the secret through
`build.options` from VS Code or the devcontainer CLI is untested here.

What the build does with the secret: the `RUN` step that mounts it (`required=false`, so the build also works without
it) validates it again (regular file, only PEM certificate blocks, no private key, each parsed with `openssl`) and
writes only `openssl`'s re-encoded copy of each certificate to the system trust store, which it adds before any
download, and to the JDK trust store (so Maven works); it sets npm's `cafile` and pip's `cert` to the system store.
In the running container, `NODE_EXTRA_CA_CERTS` and `REQUESTS_CA_BUNDLE` (used by Node.js and the Azure CLI) point at
the combined system bundle `/etc/ssl/certs/ca-certificates.crt`. That is harmless without extra certificates, because
the bundle then holds only the base image's roots.

Things to know:

- **A secret does not change the cache key.** BuildKit reuses the cached `RUN` layer when only the secret changed, or
  when it is passed after an image was built without it (and the reverse). Always build with `--no-cache` (or
  **Dev Containers: Rebuild Container Without Cache**) when you add, change or remove certificates.
- **The installed certificates are public** and end up in the image's trust stores by design. The bundle itself is not
  stored in any layer or in the build context. The temporary bundle only holds public certificates, but delete it
  anyway.
- **Never committed.** `.gitignore` ignores everything in `.devcontainer/extra-ca/` except its `README.md`, because a
  trusted CA is trusted by every tool in the container. `check-extra-ca-untracked.sh` fails when git tracks any other
  file there (a forced add); `test-guards.sh` runs it, and CI can call it directly.

No credential is needed or supported at build time: the bundle holds public certificates and is passed as a secret
only to keep it out of the build context and cache. With no certificates, the build does nothing extra.

## How it is put together

| File | Purpose |
|---|---|
| `devcontainer.json` | Maps the `LAB_*` variables to build arguments and passes feed credentials through at run time |
| `Dockerfile` | Digest-pinned Microsoft base image; one install step per tool |
| `install-toolchain.sh` | Downloads from the feed, checks the checksum, installs |
| `feed-guards.sh` | The feed URL rules (HTTPS everywhere except apt, no credentials) |
| `extra-ca/` | Optional corporate CA certificates (`*.crt`, public certificates only, local, untracked, never in the build context) |
| `prepare-extra-ca.sh` | Host-side step: validates `extra-ca/` and writes one canonical bundle outside the repository, for the `extra_ca_bundle` build secret |
| `extra-ca-guards.sh` | Validates and re-encodes the extra CA input (host) and the bundle (build) |
| `check-extra-ca-untracked.sh` | Fails when git tracks anything in `extra-ca/` except its README |
| `.dockerignore` | Sends only the build inputs to the builder; `extra-ca/` is excluded |
| `toolchain.env` | Exact versions and checksums |
| `checkov-requirements.in`, `checkov-requirements.txt` | Checkov and all its dependencies, pinned with hashes |
| `verify-toolchain.sh` | Prints and checks the installed versions (exact match) |
| `test-guards.sh` | Checks the feed rules, the base image digest, the extra-ca rules and exact version matching without a build |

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

1. Change the version and checksums together in `toolchain.env` (for Node.js, also `NPM_VERSION`, the npm that
   ships in that release). Take the checksums from the publisher's checksum file (linked in the comment above each
   entry), and before you commit them verify that file's signature where the publisher signs it: Node.js
   `SHASUMS256.txt.sig`, HashiCorp `SHA256SUMS.sig`, the Maven `.asc` file, and TFLint's signed `checksums.txt`. The
   build checks files against the committed checksums, so the signature check at bump time is what ties those
   checksums to the publisher.
2. For Checkov, change `checkov-requirements.in` and regenerate the lock with hashes, for example
   `uv pip compile checkov-requirements.in --python-platform linux --python-version 3.12 --generate-hashes
   --no-annotate --no-header -o checkov-requirements.txt`.
3. Update [`docs/versions.md`](../docs/versions.md), build, and run `verify-toolchain.sh` and `test-guards.sh`.
