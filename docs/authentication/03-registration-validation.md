# Registration Validation

**Status:** IMPLEMENTED and used by `POST /api/auth/register`.

The Zod schema is in
[`backend/src/validation/registration.schema.js`](../../backend/src/validation/registration.schema.js).
Reusable middleware is in
[`backend/src/middleware/validate.js`](../../backend/src/middleware/validate.js).

## Why server-side validation

Client validation improves UX but cannot enforce trust boundaries. Any HTTP
client can bypass frontend validation or submit unexpected fields.

## Registration schema

| Field | Rules |
| --- | --- |
| `name` | String, trim, 1-100 characters |
| `email` | String, trim, lower-case, valid format, 1-254 characters |
| `password` | String, 12-72 characters, no more than 72 UTF-8 bytes |

The schema uses `.strict()`, rejecting fields such as `id`, `passwordHash`,
`role`, `isAdmin`, and `createdAt`. Trusted server code must assign identity
and privilege values.

## Flow

```mermaid
sequenceDiagram
    participant C as HTTP Client
    participant V as Zod Middleware
    participant R as Registration API
    C->>V: Request body
    V->>V: Validate and normalize
    alt invalid
        V-->>C: HTTP 400 structured errors
    else valid
        V->>R: Normalized request data
    end
```

No current route calls this middleware. The sequence shows its future reusable
role only.

## Middleware behavior

`validateRequest(schema, source)`:

- Validates `req.body` by default.
- Can validate `req.params` or `req.query`.
- Assigns normalized Zod output back to the selected request property.
- Returns HTTP 400 for Zod failures.
- Passes unexpected parsing exceptions to `next(error)`.

Validation failures use:

```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "email",
      "message": "Invalid email address"
    }
  ]
}
```

This is middleware behavior only. No endpoint currently emits it.

## Security

Password values are not copied into validation response objects or test
assertions as successful response content. Zod messages remain generic field
messages. No stack trace or internal implementation detail is returned.

## Testing

Tests are in
[`backend/test/registration-validation.test.js`](../../backend/test/registration-validation.test.js).
The latest full backend run reported 33 tests passing, including schema and
middleware cases.

Postman steps are documented in [User Registration](05-user-registration.md).

## Manual verification

```sh
cd backend
node --input-type=module -e "import { registrationSchema } from './src/validation/registration.schema.js'; console.log(registrationSchema.safeParse({name:' John Doe ',email:' JOHN@Example.COM ',password:'StrongPassword123'}).data)"
```

## Interview questions

**Why validate on the server?** Browser validation is untrusted and can be
bypassed.

**Why strict fields?** It prevents privilege and database identity fields from
being supplied by a client.

**Why separate middleware and business logic?** Validation reusable across
endpoints, while future controllers own database and authentication decisions.

## Troubleshooting

See [Central Troubleshooting Documentation](../troubleshooting.md) for any
documented validation or registration issues.
