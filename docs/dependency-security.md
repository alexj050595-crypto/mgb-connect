# Dependency security

Last verified: 2026-12-30
Branch: `feature/service-history-and-import-fix`

## Changes

- Updated Next.js and `eslint-config-next` to `16.5.3`.
- Removed the vulnerable legacy npm package `xlsx`.
- Replaced browser-side spreadsheet parsing with `read-excel-file` (`9.3.33`).
- Kept the MGB import layout: date/time in columns B/C and names in D:G.
- Added date/time cell normalization for Excel Date values and fractional-day time values.
- Refreshed the npm lockfile and applied npm's compatible, non-forced dependency security fixes.

## Verification

The dependency remediation workflow completed:

- `npm ci --ignore-scripts --no-audit`: passed.
- `npm run typecheck`: passed.
- `npm audit`: 0 vulnerabilities (0 low, 0 moderate, 0 high, 0 critical).

Do not use `npm audit fix --force` as a routine remediation step. Review any future breaking dependency upgrades separately, then re-run install, typecheck, application build, plan-import regression checks, and npm audit.

## Excel import regression checks still needed

Before production release, test real MGB `.xlsx` files in the Preview:

1. Date/time in columns B/C.
2. Names in columns D:G, including multiple names in cells.
3. Continuation rows with additional names or notes.
4. Excel-native date and time-formatted cells.
5. Empty/invalid workbook handling and the 500-appointment limit.
