import {
  STUDY_MATERIALS_BUCKET,
  getSupabaseClient,
} from "../config/supabase.js";

/**
 * Typed error thrown when downloading a PDF object from private Supabase
 * Storage fails or returns unusable bytes.
 */
export class StorageDownloadError extends Error {
  constructor(message, { code = "STORAGE_DOWNLOAD_FAILED", statusCode } = {}) {
    super(message);
    this.name = "StorageDownloadError";
    this.code = code;
    if (statusCode !== undefined) {
      this.statusCode = statusCode;
    }
  }
}

/**
 * Convert the payload returned by Supabase Storage `download()` into a Node Buffer.
 * Supports Blob (standard runtime response), ArrayBuffer, Uint8Array, and Buffer.
 *
 * @param {unknown} payload
 * @returns {Promise<Buffer>}
 */
async function toBuffer(payload) {
  if (Buffer.isBuffer(payload)) {
    return payload;
  }
  if (payload instanceof Uint8Array) {
    return Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength);
  }
  if (payload instanceof ArrayBuffer) {
    return Buffer.from(payload);
  }
  if (payload && typeof payload.arrayBuffer === "function") {
    const arrayBuffer = await payload.arrayBuffer();
    return Buffer.from(arrayBuffer);
  }
  throw new StorageDownloadError("Downloaded file payload is invalid.");
}

/**
 * Create a Storage provider adapter wrapping the existing Supabase Storage
 * singleton so RAG ingestion stays decoupled from `@supabase/supabase-js`
 * and easy to mock in unit tests.
 *
 * @param {{
 *   getStorageClient?: typeof getSupabaseClient,
 *   bucketName?: string,
 * }} [deps]
 */
export function createStorageProvider({
  getStorageClient = getSupabaseClient,
  bucketName = STUDY_MATERIALS_BUCKET,
} = {}) {
  return {
    /**
     * Download a PDF object from the private Supabase Storage bucket into a Buffer.
     * Callers must verify PostgreSQL document ownership before calling this method.
     *
     * @param {string} storagePath - Verified object key from `public.documents.storage_path`.
     * @returns {Promise<Buffer>}
     */
    async downloadDocumentBuffer(storagePath) {
      if (typeof storagePath !== "string" || storagePath.trim() === "") {
        throw new StorageDownloadError("Storage path is required.", {
          code: "INVALID_STORAGE_PATH",
        });
      }

      const client = getStorageClient();
      const storageBucket = client.storage.from(bucketName);
      const { data, error } = await storageBucket.download(storagePath.trim());

      if (error || !data) {
        const message = `Failed to download file from storage${error?.message ? `: ${error.message}` : "."}`;
        throw new StorageDownloadError(message, {
          code: "STORAGE_DOWNLOAD_FAILED",
          statusCode: error?.statusCode,
        });
      }

      const buffer = await toBuffer(data);
      if (buffer.length === 0) {
        throw new StorageDownloadError("Downloaded file is empty.", {
          code: "EMPTY_STORAGE_FILE",
        });
      }

      return buffer;
    },
  };
}

export const storageProvider = createStorageProvider();
export const downloadDocumentBuffer = (storagePath) =>
  storageProvider.downloadDocumentBuffer(storagePath);
