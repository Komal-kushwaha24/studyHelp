import cors from "cors";
import "./config/env.js";
import express from "express";
import authRoutes from "./routes/auth.routes.js";
import documentRoutes from "./routes/document.routes.js";
import studySessionRoutes from "./routes/studySession.routes.js";
import { errorHandler } from "./middleware/errorHandler.js";

const app = express();
const port = process.env.PORT || 3000;

// Enable credentials with an explicit origin so browsers accept and return HttpOnly auth cookies.
app.use(
  cors({
    origin: process.env.CORS_ORIGIN || "http://localhost:5173",
    credentials: true,
  }),
);

app.use(express.json());
app.use("/api/auth", authRoutes);
app.use("/api/documents", documentRoutes);
app.use("/api/study-sessions", studySessionRoutes);
app.use("/api", (req, res) => {
  res.status(404).json({
    success: false,
    message: "API endpoint not found.",
  });
});
// Centralized error handler must be mounted after all routes.
app.use(errorHandler);

app.listen(port, () => {
  console.log(`StudyHelp backend listening on port ${port}`);
});
