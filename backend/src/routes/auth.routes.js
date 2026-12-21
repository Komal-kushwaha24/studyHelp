
import { Router } from "express";
import {
  deleteAccount,
  forgotPassword,
  getMe,
  login,
  logout,
  refresh,
  register,
  resetPassword,
} from "../controllers/auth.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { createRateLimiter } from "../middleware/rateLimit.js";
import { validateRequest } from "../middleware/validate.js";
import { deleteAccountSchema } from "../validation/deleteAccount.schema.js";
import { loginSchema } from "../validation/login.schema.js";
import {
  forgotPasswordSchema,
  resetPasswordSchema,
} from "../validation/passwordReset.schema.js";
import { registrationSchema } from "../validation/registration.schema.js";

const router = Router();

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

// Limit password-reset requests per IP to prevent inbox flooding and token spam.
const forgotPasswordLimiter = createRateLimiter({
  windowMs: FIFTEEN_MINUTES_MS,
  maxRequests: 5,
  message: "Too many password reset requests. Please try again later.",
});

const resetPasswordLimiter = createRateLimiter({
  windowMs: FIFTEEN_MINUTES_MS,
  maxRequests: 10,
  message: "Too many password reset attempts. Please try again later.",
});

// Public credential endpoints validate and normalize request bodies with Zod.
router.post(
  "/register",
  validateRequest(registrationSchema),
  register,
);

router.post(
  "/login",
  validateRequest(loginSchema),
  login,
);

router.post(
  "/forgot-password",
  forgotPasswordLimiter,
  validateRequest(forgotPasswordSchema),
  forgotPassword,
);

router.post(
  "/reset-password",
  resetPasswordLimiter,
  validateRequest(resetPasswordSchema),
  resetPassword,
);

// Refresh and logout read their credentials from the HttpOnly refreshToken cookie.
router.post("/refresh", refresh);
router.post("/logout", logout);

// Protected endpoint returning the currently authenticated user's public profile.
router.get("/me", authenticate, getMe);

// Permanently delete the authenticated user's account, Storage PDFs, and data.
router.delete(
  "/account",
  authenticate,
  validateRequest(deleteAccountSchema),
  deleteAccount,
);

export default router;
