
import { Router } from "express";
import { register } from "../controllers/auth.controller.js";
import { validateRequest } from "../middleware/validate.js";
import { registrationSchema } from "../validation/registration.schema.js";

const router = Router();

router.post(
  "/register",
  validateRequest(registrationSchema),
  register,
);

export default router;
