# Password Hashing

**Status:** IMPLEMENTED. Login API is NOT IMPLEMENTED.

The reusable password utility is in
[`backend/src/utils/password.js`](../../backend/src/utils/password.js).

## Implementation

The utility exports:

- `hashPassword(password)`
- `verifyPassword(password, passwordHash)`

Both are asynchronous and use the backend's single `bcrypt` dependency.

```mermaid
flowchart LR
    A[Password string] --> B[Type and empty checks]
    B --> C[UTF-8 byte length check]
    C --> D[bcrypt.hash with cost]
    D --> E[Salted hash string]
```

Verification reads the salt and cost embedded in the bcrypt hash, recalculates,
and compares the result.

## Why bcrypt

Hashing is one-way, unlike encryption. bcrypt is intentionally expensive and
contains built-in random-salt and adaptive-cost behavior. The utility does not
use SHA-256 or a custom password algorithm.

## Cost and salts

`BCRYPT_COST` defaults to `12` and is accepted only in the integer range `4` to
`31`. Invalid configuration produces a generic error.

Every hash uses bcrypt-generated random salt, so identical passwords produce
different hashes.

## 72-byte limit

bcrypt accepts at most 72 UTF-8 bytes. The utility uses
`Buffer.byteLength(password, "utf8")` and rejects longer passwords. It does not
truncate or pre-hash passwords.

## Security behavior

- No plaintext password storage in this utility.
- No password or hash logging.
- Invalid stored hashes return `false` from verification.
- Argument and configuration errors do not include submitted passwords or hashes.

## Testing

Tests are in
[`backend/test/password.test.js`](../../backend/test/password.test.js).
They cover generation, matching, mismatching, salts, empty values, invalid
types, 72-byte limits, Unicode bytes, invalid hashes, configurable cost, and
default cost.

The latest full local backend run reported 33 tests passing, including the
password tests. A live database was not used.

## Manual verification

```sh
cd backend
node --input-type=module -e "import { hashPassword, verifyPassword } from './src/utils/password.js'; const h = await hashPassword('test-password'); console.log(await verifyPassword('test-password', h));"
```

This prints `true` for test input. It does not create a user or database row.

## Interview questions

**Why not encryption?** Encryption is reversible; password verification only
needs a one-way comparison.

**Why is cost configurable?** It lets server capacity and latency determine the
work factor without changing hashing code.

**Why not password.length?** Character count does not measure bcrypt's UTF-8
byte limit.

## Troubleshooting

See [Central Troubleshooting Documentation](../troubleshooting.md) for any
documented password-hashing or authentication issues.
