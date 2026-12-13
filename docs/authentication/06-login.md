# Login

**Status: NOT IMPLEMENTED**

There is no login route, credential lookup, login service, cookie handling, or
session issuance.

## Existing prerequisites

- [Password Hashing](02-password-hashing.md) provides verification.
- [Database Schema](01-database-schema.md) defines future user and session
  entities.
- [Project setup](../setup.md) documents the local PostgreSQL pool.

No login code connects these pieces.

## Intended future architecture

```mermaid
sequenceDiagram
    participant C as Future Client
    participant A as Future Login Route
    participant S as Future Login Service
    participant DB as PostgreSQL
    participant P as bcrypt Utility
    C->>A: Email and password
    A->>S: Validated input
    S->>DB: Find normalized user
    DB-->>S: Stored password hash
    S->>P: verifyPassword
    P-->>S: Match result
    S-->>A: Future success or generic failure
```

This flow is proposed future architecture, not implemented behavior.

## Security considerations

- Return a generic invalid-credential response.
- Do not reveal whether an email exists.
- Apply rate limiting and login abuse monitoring.
- Hash only password comparisons through the existing bcrypt utility.
- Never log passwords or hashes.
- Use future transactions for session and token creation.

## Testing

No login tests or login endpoints exist.

## Postman

No Postman steps are available until a login API exists.

## Interview questions

**How should password verification work?** Future login code would retrieve the
stored hash and call `verifyPassword`, then handle the boolean result.

**Why generic login errors?** They reduce account enumeration.
