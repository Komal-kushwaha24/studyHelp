import cors from "cors";
import "./config/env.js";
import express from "express";
import {
  checkDatabaseHealth,
  closePostgresPool,
} from "./config/database.js";
import { ragConfig } from "./config/rag.js";
import authRoutes from "./routes/auth.routes.js";
import documentRoutes from "./routes/document.routes.js";
import flashcardRoutes from "./routes/flashcard.routes.js";
import quizRoutes from "./routes/quiz.routes.js";
import studySessionRoutes from "./routes/studySession.routes.js";
import tutorRoutes from "./routes/tutor.routes.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { ingestionService } from "./services/rag/ingestion.service.js";
import {
  createGracefulShutdown,
  createHealthController,
} from "./utils/gracefulShutdown.js";

const app = express();
const port = process.env.PORT || 3000;

// Trust the configured number of reverse-proxy hops (default 1 on Render) so
// req.ip resolves the real client IP for rate limiting rather than the proxy IP.
const trustProxyHops = Number.parseInt(process.env.TRUST_PROXY_HOPS ?? "1", 10);
if (Number.isInteger(trustProxyHops) && trustProxyHops > 0) {
  app.set("trust proxy", trustProxyHops);
}

// Enable credentials with an explicit origin so browsers accept and return HttpOnly auth cookies.
app.use(
  cors({
    origin: process.env.CORS_ORIGIN || "http://localhost:5173",
    credentials: true,
  }),
);

app.use(express.json());
app.get(
  "/api/health",
  createHealthController({ verifyDatabaseHealth: checkDatabaseHealth }),
);
app.use("/api/auth", authRoutes);
app.use("/api/documents", documentRoutes);
app.use("/api/study-sessions", studySessionRoutes);
app.use("/api/tutor", tutorRoutes);
app.use("/api/quizzes", quizRoutes);
app.use("/api/flashcards", flashcardRoutes);
app.use("/api", (req, res) => {
  res.status(404).json({
    success: false,
    message: "API endpoint not found.",
  });
});
// Centralized error handler must be mounted after all routes.
app.use(errorHandler);

async function runSafeStaleRecovery() {
  try {
    const summary = await ingestionService.recoverStaleProcessingJobs();
    if (
      summary.scanned > 0 ||
      summary.orphanedChunksDeleted > 0
    ) {
      console.log("RAG stale-job recovery summary:", summary);
    }
  } catch (error) {
    // Do not crash unrelated auth/document routes if PostgreSQL is briefly unavailable.
    console.warn("RAG stale-job recovery skipped:", {
      code: error?.code,
      message: error?.message || "Unknown error",
    });
  }
}

const server = app.listen(port, () => {
  console.log(`StudyHelp backend listening on port ${port}`);
  // Explicit startup recovery for interrupted in-process ingestion leases.
  runSafeStaleRecovery();
});

// Optional periodic sweep for expired leases (unref'd so tests/exits aren't blocked).
const recoveryTimer = setInterval(
  runSafeStaleRecovery,
  ragConfig.ingestion.recoveryIntervalMs,
);
if (typeof recoveryTimer.unref === "function") {
  recoveryTimer.unref();
}

const shutdown = createGracefulShutdown({
  server,
  closePool: closePostgresPool,
  stopTimers: () => clearInterval(recoveryTimer),
});

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

export { app, server, shutdown };
