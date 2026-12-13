# User Registration

**Status: NOT IMPLEMENTED**

No registration route, controller, service, database insert, or password
storage workflow exists.

## Implemented prerequisites

The following pieces exist and can be reused later:

- [Database Schema](01-database-schema.md) migration prepared.
- [Password Hashing](02-password-hashing.md) bcrypt utility implemented.
- [Registration Validation](03-registration-validation.md) Zod schema and
  middleware implemented.
- [Project setup](../setup.md) contains the PostgreSQL connection setup.

No flow between these modules is implemented.

## Intended future flow

```mermaid
sequenceDiagram
    participant C as Client
    participant API as Future Express route
    participant V as Registration Zod middleware
    participant S as Future registration service
    participant P as bcrypt utility
    participant DB as PostgreSQL
    C->>API: Registration request
    API->>V: Validate body
    V-->>C: 400 if invalid
    V->>S: Normalized input
    S->>P: Hash password
    P-->>S: password hash
    S->>DB: Insert future user
    DB-->>S: Result
    S-->>API: Future response
```

This diagram is a design expectation only. It must not be mistaken for existing
code or API behavior.

## Future security requirements

- Normalize and validate email again on the server.
- Use `hashPassword()`, never a plaintext password column.
- Generate database identity server-side.
- Handle duplicate email safely.
- Use transactions and parameterized SQL.
- Do not expose password hashes or database errors.
- Apply rate limiting and abuse controls after API implementation.

## Testing

No registration API tests exist. Only registration input schema tests exist.

## Postman

No Postman steps are available because no registration API exists.

## Interview questions

**Which step belongs where?** Zod middleware validates input, a future service
coordinates business rules, bcrypt creates the password hash, and PostgreSQL
stores the hash and account.

**Why never trust a client role or ID?** The server must control identity and
privilege fields.
