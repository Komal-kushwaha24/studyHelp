import { query, withTransaction } from "../config/database.js";

function normalizeQuizRow(row) {
  if (!row) return null;
  const sourceIngestionId = row.source_ingestion_id ?? null;
  const activeIngestionId = row.active_ingestion_id ?? null;
  const isStale = Boolean(
    sourceIngestionId && activeIngestionId && sourceIngestionId !== activeIngestionId,
  );
  return {
    id: row.id,
    userId: row.user_id,
    documentId: row.document_id,
    studySessionId: row.study_session_id ?? null,
    sourceIngestionId,
    isStale,
    isLegacyUnknownSource: sourceIngestionId === null,
    documentTitle: row.document_title ?? null,
    totalQuestions: row.total_questions,
    mcqCount: row.mcq_count,
    trueFalseCount: row.true_false_count,
    difficulty: row.difficulty,
    status: row.status,
    generationMetadata:
      row.generation_metadata && typeof row.generation_metadata === "object"
        ? row.generation_metadata
        : {},
    attemptCount:
      typeof row.attempt_count === "number" ? row.attempt_count : undefined,
    createdAt: row.created_at,
  };
}

function normalizeQuestionRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    quizId: row.quiz_id,
    questionIndex: row.question_index,
    questionText: row.question_text,
    questionType: row.question_type,
    options: Array.isArray(row.options) ? row.options : [],
    correctAnswer: row.correct_answer,
    explanation: row.explanation,
    sourceChunkId: row.source_chunk_id ?? null,
    sourcePageStart: row.source_page_start ?? null,
    sourcePageEnd: row.source_page_end ?? null,
    createdAt: row.created_at,
  };
}

function normalizeAttemptRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    quizId: row.quiz_id,
    userId: row.user_id,
    answers:
      row.answers && typeof row.answers === "object" && !Array.isArray(row.answers)
        ? row.answers
        : {},
    score: row.score,
    totalQuestions: row.total_questions,
    correctCount: row.correct_count,
    incorrectCount: row.incorrect_count,
    unansweredCount: row.unanswered_count,
    percentage: Number(row.percentage),
    completedAt: row.completed_at,
  };
}

function stableAnswersString(answers) {
  const entries = Object.entries(answers ?? {})
    .filter(([, val]) => typeof val === "string" && val !== "")
    .sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(entries);
}

/**
 * Create the Quiz PostgreSQL repository handling active RAG chunk loading,
 * atomic quiz + question creation, ownership-scoped retrieval, atomic
 * duplicate-safe attempt persistence, and document quiz history.
 */
export function createQuizRepository({
  executeQuery = query,
  runInTransaction = withTransaction,
} = {}) {
  /**
   * Fetch all ordered active chunks for an owned `ready` PDF matching the
   * document's live `active_ingestion_id`. Never reads staged or orphaned
   * reprocessing chunks.
   *
   * @param {{ userId: string, documentId: string }} params
   */
  async function listActiveChunksForQuiz({ userId, documentId }) {
    if (typeof userId !== "string" || userId.trim() === "") {
      throw new TypeError("userId is required.");
    }
    if (typeof documentId !== "string" || documentId.trim() === "") {
      throw new TypeError("documentId is required.");
    }

    const rows = await executeQuery(
      `SELECT
         c.id,
         c.document_id,
         c.ingestion_id,
         c.chunk_index,
         c.page_start,
         c.page_end,
         c.section_heading,
         c.token_count,
         c.char_count,
         c.content
       FROM public.document_chunks AS c
       INNER JOIN public.documents AS d
         ON d.user_id = c.user_id
        AND d.id = c.document_id
       WHERE c.user_id = $1
         AND c.document_id = $2
         AND d.status = 'ready'
         AND d.active_ingestion_id IS NOT NULL
         AND c.ingestion_id = d.active_ingestion_id
       ORDER BY c.chunk_index ASC`,
      [userId, documentId],
    );

    return rows.map((row) => ({
      id: row.id,
      chunkId: row.id,
      documentId: row.document_id,
      ingestionId: row.ingestion_id,
      chunkIndex: row.chunk_index,
      pageStart: row.page_start,
      pageEnd: row.page_end,
      sectionHeading: row.section_heading ?? null,
      tokenCount:
        typeof row.token_count === "number" && Number.isFinite(row.token_count)
          ? row.token_count
          : null,
      charCount:
        typeof row.char_count === "number" && Number.isFinite(row.char_count)
          ? row.char_count
          : null,
      content: row.content,
    }));
  }

  /**
   * Atomically persist a generated quiz and all of its validated questions
   * inside one PostgreSQL transaction.
   */
  async function findOwnedStudySession({ userId, studySessionId }) {
    const rows = await executeQuery(
      `SELECT id, user_id, title
       FROM public.study_sessions
       WHERE id = $1
         AND user_id = $2`,
      [studySessionId, userId],
    );
    return rows[0] ?? null;
  }

  async function isDocumentInStudySession({ studySessionId, documentId }) {
    const rows = await executeQuery(
      `SELECT 1
       FROM public.study_session_documents
       WHERE study_session_id = $1
         AND document_id = $2`,
      [studySessionId, documentId],
    );
    return rows.length > 0;
  }

  async function createQuizWithQuestions({
    userId,
    documentId,
    studySessionId = null,
    sourceIngestionId = null,
    totalQuestions,
    mcqCount,
    trueFalseCount,
    difficulty,
    generationMetadata = {},
    questions,
  }) {
    return runInTransaction(async (txQuery) => {
      const quizRows = await txQuery(
        `INSERT INTO public.quizzes (
           user_id,
           document_id,
           study_session_id,
           source_ingestion_id,
           total_questions,
           mcq_count,
           true_false_count,
           difficulty,
           status,
           generation_metadata
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ready', $9::jsonb)
         RETURNING
           id,
           user_id,
           document_id,
           study_session_id,
           source_ingestion_id,
           total_questions,
           mcq_count,
           true_false_count,
           difficulty,
           status,
           generation_metadata,
           created_at`,
        [
          userId,
          documentId,
          studySessionId ?? null,
          sourceIngestionId ?? null,
          totalQuestions,
          mcqCount,
          trueFalseCount,
          difficulty,
          JSON.stringify(generationMetadata ?? {}),
        ],
      );

      const quizRow = quizRows[0];
      if (!quizRow?.id) {
        throw new Error("Failed to create quiz record.");
      }

      const params = [];
      const placeholders = questions.map((q, idx) => {
        const base = params.length;
        params.push(
          quizRow.id,
          typeof q.questionIndex === "number" ? q.questionIndex : idx,
          q.questionText,
          q.questionType,
          JSON.stringify(q.options),
          q.correctAnswer,
          q.explanation,
          q.sourceChunkId ?? null,
          q.sourcePageStart ?? null,
          q.sourcePageEnd ?? null,
        );
        return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}::jsonb, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10})`;
      });

      const insertedQuestions = await txQuery(
        `INSERT INTO public.quiz_questions (
           quiz_id,
           question_index,
           question_text,
           question_type,
           options,
           correct_answer,
           explanation,
           source_chunk_id,
           source_page_start,
           source_page_end
         )
         VALUES ${placeholders.join(", ")}
         RETURNING
           id,
           quiz_id,
           question_index,
           question_text,
           question_type,
           options,
           correct_answer,
           explanation,
           source_chunk_id,
           source_page_start,
           source_page_end,
           created_at`,
        params,
      );

      return {
        quiz: normalizeQuizRow({ ...quizRow, attempt_count: 0 }),
        questions: insertedQuestions
          .map(normalizeQuestionRow)
          .sort((a, b) => a.questionIndex - b.questionIndex),
      };
    });
  }

  /**
   * Fetch an owned quiz along with its ordered questions.
   */
  async function findOwnedQuizWithQuestions({ userId, quizId }) {
    const quizRows = await executeQuery(
      `SELECT
         q.id,
         q.user_id,
         q.document_id,
         q.study_session_id,
         q.source_ingestion_id,
         q.total_questions,
         q.mcq_count,
         q.true_false_count,
         q.difficulty,
         q.status,
         q.generation_metadata,
         q.created_at,
         d.title AS document_title,
         d.active_ingestion_id,
         (
           SELECT COUNT(*)::int
           FROM public.quiz_attempts AS a
           WHERE a.quiz_id = q.id
             AND a.user_id = q.user_id
         ) AS attempt_count
       FROM public.quizzes AS q
       INNER JOIN public.documents AS d
         ON d.user_id = q.user_id
        AND d.id = q.document_id
       WHERE q.id = $1
         AND q.user_id = $2`,
      [quizId, userId],
    );

    const quiz = normalizeQuizRow(quizRows[0]);
    if (!quiz) return null;

    const questionRows = await executeQuery(
      `SELECT
         id,
         quiz_id,
         question_index,
         question_text,
         question_type,
         options,
         correct_answer,
         explanation,
         source_chunk_id,
         source_page_start,
         source_page_end,
         created_at
       FROM public.quiz_questions
       WHERE quiz_id = $1
       ORDER BY question_index ASC`,
      [quiz.id],
    );

    return {
      quiz,
      questions: questionRows.map(normalizeQuestionRow),
    };
  }

  /**
   * Save an independent completed quiz attempt inside a transaction, locking the
   * parent quiz row to serialize concurrent double-click submissions cleanly.
   */
  async function createQuizAttemptAtomic({
    userId,
    quizId,
    answers,
    score,
    totalQuestions,
    correctCount,
    incorrectCount,
    unansweredCount,
    percentage,
    duplicateWindowMs = 5000,
    now = () => Date.now(),
  }) {
    return runInTransaction(async (txQuery) => {
      const lockedQuizzes = await txQuery(
        `SELECT id
         FROM public.quizzes
         WHERE id = $1
           AND user_id = $2
         FOR UPDATE`,
        [quizId, userId],
      );

      if (lockedQuizzes.length === 0) {
        return null;
      }

      if (duplicateWindowMs > 0) {
        const latestRows = await txQuery(
          `SELECT
             id,
             quiz_id,
             user_id,
             answers,
             score,
             total_questions,
             correct_count,
             incorrect_count,
             unanswered_count,
             percentage,
             completed_at
           FROM public.quiz_attempts
           WHERE quiz_id = $1
             AND user_id = $2
           ORDER BY completed_at DESC, id DESC
           LIMIT 1`,
          [quizId, userId],
        );

        const latest = normalizeAttemptRow(latestRows[0]);
        if (latest && latest.completedAt) {
          const elapsedMs = now() - new Date(latest.completedAt).getTime();
          if (
            Number.isFinite(elapsedMs) &&
            elapsedMs >= 0 &&
            elapsedMs <= duplicateWindowMs &&
            stableAnswersString(latest.answers) === stableAnswersString(answers)
          ) {
            return { attempt: latest, duplicate: true };
          }
        }
      }

      const inserted = await txQuery(
        `INSERT INTO public.quiz_attempts (
           quiz_id,
           user_id,
           answers,
           score,
           total_questions,
           correct_count,
           incorrect_count,
           unanswered_count,
           percentage
         )
         VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9)
         RETURNING
           id,
           quiz_id,
           user_id,
           answers,
           score,
           total_questions,
           correct_count,
           incorrect_count,
           unanswered_count,
           percentage,
           completed_at`,
        [
          quizId,
          userId,
          JSON.stringify(answers),
          score,
          totalQuestions,
          correctCount,
          incorrectCount,
          unansweredCount,
          percentage,
        ],
      );

      return { attempt: normalizeAttemptRow(inserted[0]), duplicate: false };
    });
  }

  /**
   * Fetch all completed attempts for an owned quiz, newest first.
   */
  async function listAttemptsForQuiz({ userId, quizId }) {
    const rows = await executeQuery(
      `SELECT
         id,
         quiz_id,
         user_id,
         answers,
         score,
         total_questions,
         correct_count,
         incorrect_count,
         unanswered_count,
         percentage,
         completed_at
       FROM public.quiz_attempts
       WHERE quiz_id = $1
         AND user_id = $2
       ORDER BY completed_at DESC, id DESC`,
      [quizId, userId],
    );
    return rows.map(normalizeAttemptRow);
  }

  /**
   * Fetch one specific completed attempt scoped strictly to `(user_id, quiz_id)`.
   */
  async function findAttemptById({ userId, quizId, attemptId }) {
    const rows = await executeQuery(
      `SELECT
         id,
         quiz_id,
         user_id,
         answers,
         score,
         total_questions,
         correct_count,
         incorrect_count,
         unanswered_count,
         percentage,
         completed_at
       FROM public.quiz_attempts
       WHERE id = $1
         AND quiz_id = $2
         AND user_id = $3`,
      [attemptId, quizId, userId],
    );
    return normalizeAttemptRow(rows[0]);
  }

  /**
   * Fetch quiz generation and completed attempt history for an owned document.
   */
  async function listDocumentQuizHistory({ userId, documentId, studySessionId = null }) {
    const hasSessionFilter =
      typeof studySessionId === "string" && studySessionId.trim() !== "";
    const quizRows = await executeQuery(
      `SELECT
         q.id,
         q.user_id,
         q.document_id,
         q.study_session_id,
         q.source_ingestion_id,
         q.total_questions,
         q.mcq_count,
         q.true_false_count,
         q.difficulty,
         q.status,
         q.generation_metadata,
         q.created_at,
         d.title AS document_title,
         d.active_ingestion_id
       FROM public.quizzes AS q
       INNER JOIN public.documents AS d
         ON d.user_id = q.user_id
        AND d.id = q.document_id
       WHERE q.user_id = $1
         AND q.document_id = $2${hasSessionFilter ? "\n         AND q.study_session_id = $3" : ""}
       ORDER BY q.created_at DESC, q.id DESC`,
      hasSessionFilter ? [userId, documentId, studySessionId] : [userId, documentId],
    );

    if (quizRows.length === 0) {
      return [];
    }

    const attemptRows = await executeQuery(
      `SELECT
         a.id,
         a.quiz_id,
         a.user_id,
         a.answers,
         a.score,
         a.total_questions,
         a.correct_count,
         a.incorrect_count,
         a.unanswered_count,
         a.percentage,
         a.completed_at
       FROM public.quiz_attempts AS a
       INNER JOIN public.quizzes AS q
         ON q.user_id = a.user_id
        AND q.id = a.quiz_id
       WHERE a.user_id = $1
         AND q.document_id = $2${hasSessionFilter ? "\n         AND q.study_session_id = $3" : ""}
       ORDER BY a.completed_at DESC, a.id DESC`,
      hasSessionFilter ? [userId, documentId, studySessionId] : [userId, documentId],
    );

    const attemptsByQuizId = new Map();
    for (const row of attemptRows) {
      const attempt = normalizeAttemptRow(row);
      const list = attemptsByQuizId.get(attempt.quizId) ?? [];
      list.push(attempt);
      attemptsByQuizId.set(attempt.quizId, list);
    }

    return quizRows.map((row) => {
      const quiz = normalizeQuizRow(row);
      const attempts = (attemptsByQuizId.get(quiz.id) ?? []).map((a) => ({
        id: a.id,
        score: a.score,
        totalQuestions: a.totalQuestions,
        correctCount: a.correctCount,
        incorrectCount: a.incorrectCount,
        unansweredCount: a.unansweredCount,
        percentage: a.percentage,
        completedAt: a.completedAt,
      }));
      const latestAttempt = attempts[0] ?? null;

      return {
        quizId: quiz.id,
        documentId: quiz.documentId,
        studySessionId: quiz.studySessionId ?? null,
        sourceIngestionId: quiz.sourceIngestionId,
        isStale: quiz.isStale,
        isLegacyUnknownSource: quiz.isLegacyUnknownSource,
        documentTitle: quiz.documentTitle,
        totalQuestions: quiz.totalQuestions,
        mcqCount: quiz.mcqCount,
        trueFalseCount: quiz.trueFalseCount,
        difficulty: quiz.difficulty,
        status: quiz.status,
        createdAt: quiz.createdAt,
        attemptCount: attempts.length,
        latestAttempt,
        attempts,
      };
    });
  }

  return {
    listActiveChunksForQuiz,
    findOwnedStudySession,
    isDocumentInStudySession,
    createQuizWithQuestions,
    findOwnedQuizWithQuestions,
    createQuizAttemptAtomic,
    listAttemptsForQuiz,
    findAttemptById,
    listDocumentQuizHistory,
    runInTransaction,
  };
}

export const quizRepository = createQuizRepository();
