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

## Current Status for Login, Refresh, and Logout APIs

- No runtime or integration troubleshooting issues were recorded during unit-tested
  Login (`POST /api/auth/login`), Refresh (`POST /api/auth/refresh`), and Logout
  (`POST /api/auth/logout`) API implementation (`77` of `77` backend unit tests
  passing with mocked/fake database dependencies).
- Live PostgreSQL/Supabase execution for `POST /api/auth/logout` remains
  unverified via automated tests until exercised manually with Postman against
  the migrated `users`, `sessions`, and `refresh_tokens` tables.

