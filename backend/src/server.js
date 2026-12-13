import cors from "cors";
import "./config/env.js";
import express from "express";

const app = express();
const port = process.env.PORT || 3000;

app.use(cors({ origin: process.env.CORS_ORIGIN || "http://localhost:5173" }));
app.use(express.json());

app.listen(port, () => {
  console.log(`StudyHelp backend listening on port ${port}`);
});
