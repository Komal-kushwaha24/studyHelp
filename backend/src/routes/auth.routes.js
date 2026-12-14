
import { Router } from "express";
import { login, logout, refresh, register } from "../controllers/auth.controller.js";
import { validateRequest } from "../middleware/validate.js";
import { loginSchema } from "../validation/login.schema.js";
import { registrationSchema } from "../validation/registration.schema.js";

const router = Router();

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

// Refresh and logout read their credentials from the HttpOnly refreshToken cookie.
router.post("/refresh", refresh);
router.post("/logout", logout);

export default router;
