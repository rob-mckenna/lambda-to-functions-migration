# Extra CA certificates (optional)

Put your organization's CA certificates here as PEM files named `*.crt` when a TLS-inspecting proxy or a private
feed uses a certificate that the base image does not trust. The build installs them into the system trust store
and into the JDK trust store, and points npm and pip at the system store. See the "Corporate CA certificate"
section in [`../README.md`](../README.md).

- **One certificate per `.crt` file.** Only top-level, regular `*.crt` files are used. Other files stay out of the
  build context (`.dockerignore`), and the build rejects them, symbolic links and nested folders if they get through.
- **Public certificates only.** Never put a private key, token or password here: the build rejects a file that
  contains a private key.
- **Local only.** This folder is mounted read-only into one build step and is never copied into an image layer.
  Everything here except this README is gitignored and must stay untracked.

With no `*.crt` file here, the build does nothing extra.
