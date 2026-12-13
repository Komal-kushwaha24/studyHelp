import bcrypt from "bcrypt";

const DEFAULT_BCRYPT_COST = 12;
const MAX_BCRYPT_BYTE_LENGTH = 72;

/**
 * bcrypt hashes passwords rather than encrypting them. A hash is a one-way
 * value; it cannot be decrypted. bcrypt also generates a random salt for each
 * hash, which prevents identical passwords from producing identical hashes.
 */
function validatePassword(password) {
  if (typeof password !== "string") {
    throw new TypeError("Password must be a string.");
  }

  if (password.length === 0) {
    throw new RangeError("Password must not be empty.");
  }

  // bcrypt's limit is measured in UTF-8 bytes, not JavaScript characters.
  // Do not truncate: truncation could make different passwords appear identical.
  const byteLength = Buffer.byteLength(password, "utf8");
  if (byteLength > MAX_BCRYPT_BYTE_LENGTH) {
    throw new RangeError("Password exceeds bcrypt's 72-byte limit.");
  }
}

function getBcryptCost() {
  const configuredCost = process.env.BCRYPT_COST;

  if (configuredCost === undefined || configuredCost.trim() === "") {
    return DEFAULT_BCRYPT_COST;
  }

  if (!/^\d+$/.test(configuredCost)) {
    throw new Error("Invalid bcrypt cost configuration.");
  }

  const cost = Number(configuredCost);
  if (!Number.isInteger(cost) || cost < 4 || cost > 31) {
    throw new Error("Invalid bcrypt cost configuration.");
  }

  return cost;
}

/**
 * Hash a password with bcrypt.
 *
 * The cost factor controls how expensive each hash is to compute. Higher costs
 * provide more resistance to password guessing, but require more CPU time.
 *
 * @param {string} password - Plain password supplied for hashing.
 * @returns {Promise<string>} A salted bcrypt password hash.
 * @throws {TypeError} If password is not a string.
 * @throws {RangeError} If password is empty or exceeds 72 UTF-8 bytes.
 * @throws {Error} If bcrypt cost configuration is invalid or hashing fails.
 */
export async function hashPassword(password) {
  validatePassword(password);

  let cost;
  try {
    cost = getBcryptCost();
  } catch {
    throw new Error("Invalid bcrypt configuration.");
  }

  try {
    return await bcrypt.hash(password, cost);
  } catch {
    throw new Error("Unable to hash password.");
  }
}

/**
 * Verify a password against a bcrypt hash.
 *
 * This operation does not decrypt the stored hash. bcrypt recalculates the
 * password-derived value using the hash's embedded salt and cost.
 *
 * @param {string} password - Password to verify.
 * @param {string} passwordHash - Bcrypt hash stored for the account.
 * @returns {Promise<boolean>} True for a match, false for no match or an invalid hash.
 * @throws {TypeError} If either argument is not a string.
 * @throws {RangeError} If password is empty or exceeds 72 UTF-8 bytes.
 */
export async function verifyPassword(password, passwordHash) {
  validatePassword(password);

  if (typeof passwordHash !== "string") {
    throw new TypeError("Password hash must be a string.");
  }

  if (passwordHash.length === 0) {
    return false;
  }

  try {
    return await bcrypt.compare(password, passwordHash);
  } catch {
    return false;
  }
}
