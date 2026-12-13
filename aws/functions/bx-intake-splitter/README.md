# bx-intake-splitter

AWS Lambda function (Java 17, Maven) that splits partner batch files landed in S3 into per-record-type parts. Tests use JUnit 5. The build requires JDK 21 or newer (enforced by `maven-enforcer-plugin`); the code compiles to Java 17 bytecode.

Run the tests with a local JDK 21 and Maven:

```bash
cd aws/functions/bx-intake-splitter
mvn -B verify
```

Or without installing Maven, using Docker (bash):

```bash
cd aws/functions/bx-intake-splitter
docker run --rm -v "$PWD:/src" -w /src maven:3.9-eclipse-temurin-21 mvn -B verify
```

PowerShell:

```powershell
cd aws\functions\bx-intake-splitter
docker run --rm -v "${PWD}:/src" -w /src maven:3.9-eclipse-temurin-21 mvn -B verify
```

Maven has no lockfile: every dependency and plugin version in `pom.xml` is an exact version, never a range.
