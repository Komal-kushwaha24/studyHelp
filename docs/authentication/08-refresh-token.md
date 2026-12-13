# Refresh Token

**Status: NOT IMPLEMENTED**

No refresh-token generation, storage service, endpoint, or rotation logic exists.
The PostgreSQL migration prepared a supporting schema.

## Database foundation

The prepared `public.refresh_tokens` table contains:

- `token_hash`
- `session_id`
- `expires_at`
- `used_at`
- `revoked_at`
- `replaced_by_token_id`

See [Database Schema](01-database-schema.md).

## Required future behavior

Future implementation must:

1. Generate a high-entropy raw refresh token.
2. Store only its cryptographic hash.
3. Associate it with one session.
4. Mark an old token used during rotation.
5. Insert a successor token.
6. Set `replaced_by_token_id`.
7. Reject already-used or revoked token reuse.
8. Revoke the affected session/family when reuse is detected.

Exact algorithms and API responses are not implemented.

## Rotation concept

```mermaid
flowchart LR
    A[Current refresh token] --> B[Future rotate transaction]
    B --> C[Old token: used_at set]
    B --> D[New token hash stored]
    C --> E[replaced_by_token_id]
    E --> D
```

This describes the prepared schema state, not a running implementation.

## Security

- Never store raw refresh tokens.
- Never log raw or hashed token values unnecessarily.
- Use atomic database operations for old/new token state.
- Detect reuse and revoke the session chain.
- Honor expiration and revocation timestamps.

## Testing

No refresh-token implementation tests exist.

## Postman

No Postman steps are available.

## Interview questions

**Why is refresh-token storage separate from sessions?** Each token needs
independent lifecycle and replacement history.

**How does reuse detection work?** A future implementation would detect a
previously consumed or revoked token and revoke affected state.

## Troubleshooting

See [Central Troubleshooting Documentation](../troubleshooting.md) for any
documented token or authentication issues.
