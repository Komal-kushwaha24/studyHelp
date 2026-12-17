import multer from "multer";
import { fileTypeFromBuffer } from "file-type";

export const MAX_PDF_FILE_SIZE_BYTES = 20 * 1024 * 1024;
export const ALLOWED_PDF_MIME_TYPE = "application/pdf";

class InvalidUploadMimeError extends Error {
  constructor(message) {
    super(message);
    this.name = "InvalidUploadMimeError";
  }
}

/**
 * Normalize and check the client-reported MIME type.
 * Note: MIME headers can be spoofed by clients, so binary magic-byte
 * validation must still run separately via validatePdfBinarySignature().
 */
function isPdfMimeType(mimeType) {
  if (typeof mimeType !== "string") {
    return false;
  }

  return mimeType.split(";")[0].trim().toLowerCase() === ALLOWED_PDF_MIME_TYPE;
}

/**
 * Reusable Multer instance configured for single in-memory PDF uploads up to 20 MB.
 */
export const pdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_PDF_FILE_SIZE_BYTES,
    files: 1,
  },
  fileFilter(req, file, callback) {
    if (!isPdfMimeType(file?.mimetype)) {
      return callback(
        new InvalidUploadMimeError(
          "Only PDF files (application/pdf) are allowed.",
        ),
      );
    }

    return callback(null, true);
  },
});

/**
 * Create Express middleware for accepting one PDF file in memory and translating
 * Multer / MIME errors into clear client responses.
 *
 * @param {string} [fieldName="file"] - Multipart form field name.
 * @returns {import("express").RequestHandler}
 */
export function createPdfUploadMiddleware(fieldName = "file") {
  const singleUpload = pdfUpload.single(fieldName);

  return function uploadPdfMiddleware(req, res, next) {
    singleUpload(req, res, (error) => {
      if (!error) {
        return next();
      }

      if (error instanceof InvalidUploadMimeError) {
        return res.status(400).json({
          success: false,
          message: error.message,
        });
      }

      if (error instanceof multer.MulterError) {
        if (error.code === "LIMIT_FILE_SIZE") {
          return res.status(413).json({
            success: false,
            message: "File size exceeds the 20 MB limit.",
          });
        }

        if (error.code === "LIMIT_FILE_COUNT") {
          return res.status(400).json({
            success: false,
            message: "Only one file can be uploaded per request.",
          });
        }

        if (error.code === "LIMIT_UNEXPECTED_FILE") {
          const message =
            error.field === fieldName
              ? "Only one file can be uploaded per request."
              : `Unexpected file field. Upload the PDF using the '${fieldName}' field.`;
          return res.status(400).json({
            success: false,
            message,
          });
        }

        return res.status(400).json({
          success: false,
          message: "Invalid file upload request.",
        });
      }

      return next(error);
    });
  };
}

export const uploadSinglePdf = createPdfUploadMiddleware();

/**
 * Verify that buffered file bytes actually match a PDF binary signature rather
 * than relying solely on the HTTP Content-Type / Multer MIME header.
 *
 * Runs separately from Multer's fileFilter because Multer executes fileFilter
 * before buffering bytes into memoryStorage.
 *
 * @param {unknown} buffer - Uploaded file bytes from req.file.buffer.
 * @param {(buf: Buffer) => Promise<{mime?: string} | undefined>} [detectFileType]
 * @returns {Promise<{valid: true, mimeType: string} | {valid: false, reason: string}>}
 */
export async function validatePdfBinarySignature(
  buffer,
  detectFileType = fileTypeFromBuffer,
) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return {
      valid: false,
      reason: "Uploaded file is empty.",
    };
  }

  const detected = await detectFileType(buffer);
  if (detected?.mime !== ALLOWED_PDF_MIME_TYPE) {
    return {
      valid: false,
      reason: "File content is not a valid PDF.",
    };
  }

  return {
    valid: true,
    mimeType: detected.mime,
  };
}
