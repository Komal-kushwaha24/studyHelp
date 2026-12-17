# Authentication Troubleshooting

All StudyHelp troubleshooting records are maintained centrally in
[Central Troubleshooting Documentation](../troubleshooting.md) to keep one
project-wide source of truth and avoid duplicating entries.

## Quick Links

- [Authentication Section](../troubleshooting.md#authentication)
- [Registration Issues](../troubleshooting.md#registration) (`AUTH-REG-001`)
- [Login Issues](../troubleshooting.md#login)
- [Session Issues](../troubleshooting.md#sessions)
- [Token Issues](../troubleshooting.md#tokens)

## Current Status for Authentication APIs and Middleware

- No runtime or integration troubleshooting issues were recorded during unit-tested
  implementation of the authentication APIs, middleware, or forgot/reset
  password endpoints (automated backend tests use mocked/fake database and
  mailer dependencies).
- Live PostgreSQL/Supabase execution for `POST /api/auth/logout`,
  `GET /api/auth/me`, `POST /api/auth/forgot-password`, and
  `POST /api/auth/reset-password` (including applying the `password_reset_tokens`
  migration) remains unverified until exercised in live testing.

