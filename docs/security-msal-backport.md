# MSAL authorization-code regression tests

The original fix for [GHSA-xcx6-jx8p-x3h5](https://github.com/advisories/GHSA-xcx6-jx8p-x3h5)
used a patch for MSAL Node 6.0.1 while Azure Identity required version 6.
Azure Identity 4.14.1 accepts the fixed upstream major. The lockfile now resolves
MSAL Node 7.2.4. The local patch and the audit exception have been removed.

## Verification

Run `pnpm run check:dependency-security` to exercise the authentication code
used by the VS Code publisher. The tests load the CommonJS and ES module exports
through the installed Azure Identity dependency. They check confidential-client
configuration, the trusted authorization request, response routing metadata,
state validation and a mocked token exchange. They need no live credentials.

Run `pnpm run check:audit` to verify the complete dependency graph. The check
fails on moderate, high or critical advisories, including the former MSAL
finding. It also rejects incomplete reports and inconsistent severity counts.
Run `pnpm audit --prod` separately to inspect production dependency paths.
