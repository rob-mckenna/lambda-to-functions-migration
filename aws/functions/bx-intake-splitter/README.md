# bx-intake-splitter

Java 17 (Maven) AWS Lambda source function. This folder is a test stub that seeds the M1 layout; the function code, events and characterization tests arrive in M1. Tests use JUnit 5; the build JDK is 21 (see `docs/versions.md`).

Run the tests:

```bash
cd aws/functions/bx-intake-splitter
mvn test
```

Maven has no lockfile: every dependency and plugin version in `pom.xml` is an exact version, never a range.
