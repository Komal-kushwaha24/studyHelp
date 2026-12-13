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

## Current Status for Login API (`POST /api/auth/login`)

- No runtime or integration troubleshooting issues were recorded during unit-tested
  Login API implementation (`61` of `61` backend unit tests passing with mocked
  database dependencies).
- Live PostgreSQL/Supabase execution for `POST /api/auth/login` remains
  unverified locally until `JWT_SECRET` and `DATABASE_URL` are configured and
  tested against the migrated `users`, `sessions`, and `refresh_tokens` tables.

