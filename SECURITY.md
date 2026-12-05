# Security Policy

## Public client identifiers

The `AIza…` values committed in this repository are **public client-side
identifiers**, not credentials:

- YouTube Music / Innertube API keys are shipped with every public YouTube
  web player and are required for unauthenticated metadata requests.
- Firebase Web API keys identify the Firebase project; access is controlled by
  `firestore.rules` and Firebase Authentication, not by the key itself.

They cannot grant private access on their own, so secret-scanning findings for
these values are false positives. Real credentials (OAuth secrets, private
API tokens, service-account keys) are never committed and are supplied through
environment variables or local config files.

## Supported Versions

Use this section to tell people about which versions of your project are
currently being supported with security updates.

| Version | Supported          |
| ------- | ------------------ |
| 5.1.x   | :white_check_mark: |
| 5.0.x   | :x:                |
| 4.0.x   | :white_check_mark: |
| < 4.0   | :x:                |

## Reporting a Vulnerability

Use this section to tell people how to report a vulnerability.

Tell them where to go, how often they can expect to get an update on a
reported vulnerability, what to expect if the vulnerability is accepted or
declined, etc.
