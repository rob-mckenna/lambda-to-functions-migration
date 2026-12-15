# Extra CA certificates (optional)

Put your organization's CA certificates here as PEM files named `*.crt` when a TLS-inspecting proxy or a private
feed uses a certificate that the base image does not trust. The build installs them into the system trust store
and into the JDK trust store, and points npm and pip at the system store. See the "Corporate CA certificate"
section in [`../README.md`](../README.md).

Public certificates only. Never put a private key, token or password here: the build rejects a file that contains a
private key, and everything in this folder is copied into an image layer.

With no `*.crt` file here, the build does nothing extra.
