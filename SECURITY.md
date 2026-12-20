# Security policy

## Supported release

Security fixes are applied to the current `0.1.x` release line.

## Reporting a vulnerability

Do not attach private fixtures, policies, logs, or replacement values to a public issue. If GitHub offers private vulnerability reporting for this repository, use that channel. If it is unavailable, open a public issue containing no sensitive data and request a private contact channel.

Include the FixtureMask version, Node.js version, operating system, exact command shape with neutral placeholder paths, exit code, and the smallest synthetic reproduction that contains no real secrets.

## Security boundary

- FixtureMask has no runtime dependencies, network calls, telemetry, field-name heuristics, wildcard matching, deletion, or in-place update.
- Only explicitly configured RFC 6901 pointers are changed. Unlisted values remain exactly as supplied and can still contain secrets.
- Diagnostics omit source and replacement values, but pointer tokens and file paths can themselves disclose sensitive names.
- Inputs are required to be strict UTF-8 JSON. Duplicate object members are rejected.
- `apply` validates all rules before creating output and never overwrites an existing destination.
- Atomic publication requires same-directory hard-link support. The operation fails when that guarantee is unavailable.
- A process or machine failure can leave a hidden temporary file in the output directory. It may be incomplete unless the official output path was published. A normal cleanup failure is reported as `CLEANUP_FAILED` with the exact temporary path. Treat temporary files as sensitive and remove them only after verifying their exact path.

Do not rely on FixtureMask as the sole review step before publishing fixtures. The tool enforces the declared policy; it does not discover omitted sensitive data.
