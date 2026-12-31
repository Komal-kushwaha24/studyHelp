export const STORAGE_REMOVE_BATCH_SIZE = 100;

/**
 * Remove a user's PDF objects from Supabase Storage in bounded batches and
 * prune each successfully deleted batch's metadata rows immediately so retries
 * after a later batch failure never leave dangling references.
 *
 * Enforces a strict `<userId>/` storage-path prefix check before calling the
 * Storage API so one user can never delete another user's objects.
 */
export async function removeUserStorageFilesInBatches({
  docs,
  userId,
  storageBucket,
  executeDeleteQuery,
  batchSize = STORAGE_REMOVE_BATCH_SIZE,
  errorPrefix = "Failed to delete files from storage",
}) {
  if (!Array.isArray(docs) || docs.length === 0) {
    return;
  }

  const expectedPrefix = `${userId}/`;
  for (const doc of docs) {
    if (
      typeof doc?.storage_path !== "string" ||
      !doc.storage_path.startsWith(expectedPrefix)
    ) {
      throw new Error("Refused to delete storage path outside user prefix.");
    }
  }

  for (let start = 0; start < docs.length; start += batchSize) {
    const batch = docs.slice(start, start + batchSize);
    const batchPaths = batch.map((item) => item.storage_path);
    const batchIds = batch.map((item) => item.id);

    const { error: removeError } = await storageBucket.remove(batchPaths);
    if (removeError) {
      const storageError = new Error(
        `${errorPrefix}${removeError.message ? `: ${removeError.message}` : "."}`,
      );
      storageError.statusCode = removeError.statusCode;
      throw storageError;
    }

    await executeDeleteQuery(
      `DELETE FROM documents
       WHERE user_id = $1
         AND id = ANY($2::uuid[])`,
      [userId, batchIds],
    );
  }
}
