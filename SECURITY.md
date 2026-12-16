# Security policy

## Supported versions

| Version | Supported |
| --- | --- |
| 2.x | Yes |
| 1.x | No |
| 0.x | No |

Security fixes are released for the latest 2.x version. If you use 1.x,
follow the [2.x migration guide](docs/migration.md). Check whether the
latest release already fixes the issue before reporting it.

## Reporting a vulnerability

Do not disclose vulnerabilities in public issues, discussions, pull requests,
or logs.

Use GitHub's **Report a vulnerability** action on the repository Security page
when private vulnerability reporting is available. Include:

- Affected versions and runtime.
- A minimal reproduction.
- Expected and observed impact.
- Any known workaround.
- Whether the issue has been disclosed elsewhere.

If private reporting is unavailable, open a public issue asking maintainers for
a private security contact without including vulnerability details.

Reports will be evaluated privately. Maintainers will coordinate validation,
fixes, release timing, and disclosure with the reporter when practical.

## Scope

Examples of in-scope reports include:

- Credential or sensitive-data disclosure caused by the library.
- Request smuggling or header injection caused by request construction.
- Cross-user cache disclosure under default behavior.
- Prototype pollution or unsafe configuration merging.
- Authentication refresh behavior that exposes or misroutes credentials.
- Published package or release-pipeline integrity issues.

Application-level SSRF policy, server CORS/TLS configuration, malicious custom
plugins/adapters, and vulnerabilities in unsupported versions are normally out
of scope unless the library violates its documented security boundary.
