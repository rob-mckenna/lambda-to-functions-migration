# Extra CA certificates (optional)

Put your organization's CA certificates here as PEM files named `*.crt` when a TLS-inspecting proxy or a private
feed uses a certificate that the base image does not trust. See the "Corporate CA certificate" section in
[`../README.md`](../README.md) for the steps.

- **Nothing in this folder is ever sent to the builder.** `.dockerignore` excludes it from the build context. Run
  `bash .devcontainer/prepare-extra-ca.sh` on your machine instead: it validates these files and writes one bundle of
  public certificates outside the repository, which you pass to the build as the `extra_ca_bundle` BuildKit secret.
- **One certificate per `.crt` file.** Only top-level, regular `*.crt` files are accepted. The script rejects other
  files, symbolic links and nested folders.
- **Public certificates only.** Never put a private key, token or password here: the script rejects a file that
  contains a private key.
- **Local only.** Everything here except this README is gitignored and must stay untracked.

With no `*.crt` file here, the build does nothing extra and needs no setup.
