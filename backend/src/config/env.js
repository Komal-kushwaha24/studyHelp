import dotenv from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const configDirectory = dirname(fileURLToPath(import.meta.url));
export const backendEnvPath = resolve(configDirectory, "../../.env");

dotenv.config({ path: backendEnvPath });
