# Authentication Middleware

**Status: NOT IMPLEMENTED**

The repository has reusable Zod validation middleware, but it is not
authentication middleware and is not mounted on an endpoint.

See [Registration Validation](03-registration-validation.md) for the actual
validation middleware implementation.

## Validation middleware versus authentication middleware

The existing `validateRequest()` function:

- Receives a Zod schema.
- Validates and normalizes a request property.
- Returns HTTP 400 for invalid input.
- Passes unexpected exceptions to `next(error)`.

It does not:

- Read authorization headers.
- Verify JWTs.
- Load users or sessions.
- Protect routes.

## Future authentication middleware

```mermaid
flowchart LR
    R[Protected request] --> H[Future read Authorization header]
    H --> V[Future verify access token]
    V --> U[Future attach authenticated identity]
    U --> C[Future protected controller]
```

This is a future design concept. Claims, header format, error responses, and
implementation behavior do not exist and must not be assumed.

## Security considerations

- Verify signatures and expiration before trusting identity claims.
- Keep privileged session/user data server-side.
- Return safe denial responses.
- Do not place signing secrets in the frontend.
- Separate validation middleware from authentication and authorization.

## Testing

There are no authentication-middleware tests. Zod middleware tests exist under
the registration feature.

## Postman

No protected API exists, so no Postman steps are available.

## Interview questions

**What is middleware's responsibility?** It processes an HTTP request before or
after route handling. Authentication middleware would verify identity, not
validate registration fields.

**How is authentication different from authorization?** Authentication
establishes identity; authorization determines permitted actions.

## Troubleshooting

See [Central Troubleshooting Documentation](../troubleshooting.md) for any
documented middleware or authentication issues.
