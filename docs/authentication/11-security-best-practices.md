# Security Best Practices

This document covers principles grounded in the current repository and future
authentication work.

## Database security

- Keep `DATABASE_URL`, service-role keys, JWT signing keys, and password data
  in backend environment configuration.
- Never expose service-role credentials in React or `VITE_*` variables.
- RLS is enabled on the prepared authentication tables.
- No public RLS policies are created.
- Privileged roles can bypass RLS and must remain trusted and backend-only.

See [Database Schema](01-database-schema.md) and
[Project setup](../setup.md).

## Password security

The bcrypt utility is implemented:

- Uses bcrypt salt and adaptive cost.
- Rejects passwords over 72 UTF-8 bytes.
- Does not truncate or pre-hash.
- Does not log passwords or hashes.

See [Password Hashing](02-password-hashing.md).

## Input security

The registration schema:

- Rejects invalid types.
- Normalizes name and email.
- Rejects unexpected fields.
- Returns structured validation data without submitted password values.

See [Registration Validation](03-registration-validation.md).

## Future credential security

Login is not implemented. Future authentication work must:

- Store only bcrypt password hashes.
- Store only refresh-token hashes.
- Use generic invalid-credential responses.
- Use atomic refresh rotation and reuse detection.
- Protect JWT signing secrets.
- Apply rate limits and abuse monitoring.

## Secrets

The repository `.gitignore` excludes `.env` and `.env.*` except
`.env.example`. Actual secrets must not be committed or printed in logs.

## Interview questions

**Why is RLS insufficient alone?** Privileged roles and future backend policies
require explicit credential and authorization control.

**Why never log passwords?** Logs can persist, be copied, or be exposed without
database controls.

**Why generic login errors?** They reduce account enumeration risk.

## Troubleshooting

See [Central Troubleshooting Documentation](../troubleshooting.md) for any
documented security or authentication issues.
