
import { Router } from "express";
import { login, register } from "../controllers/auth.controller.js";
import { validateRequest } from "../middleware/validate.js";
import { loginSchema } from "../validation/login.schema.js";
import { registrationSchema } from "../validation/registration.schema.js";

const router = Router();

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

export default router;
