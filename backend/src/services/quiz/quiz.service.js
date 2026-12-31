import { createInFlightGuard } from "../ai/helpers.js";
import { documentRepository } from "../../repositories/document.repository.js";
import { quizRepository } from "../../repositories/quiz.repository.js";
import { quizGenerationService } from "./quizGeneration.service.js";

export class QuizServiceError extends Error {
  constructor(message, { code = "QUIZ_ERROR", statusCode = 400 } = {}) {
    super(message);
    this.name = "QuizServiceError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

/**
 * Strip `correctAnswer` and `explanation` so active quiz-attempt payloads
 * never leak solutions before submission.
 */
export function toPublicQuizQuestion(question) {
  return {
    id: question.id,
    questionIndex: question.questionIndex,
    questionText: question.questionText,
    questionType: question.questionType,
    options: question.options,
    sourceChunkId: question.sourceChunkId ?? null,
    sourcePageStart: question.sourcePageStart ?? null,
    sourcePageEnd: question.sourcePageEnd ?? null,
  };
}

/**
 * Deterministic backend quiz scoring:
 * - Correct answer: 1 mark
 * - Incorrect answer: 0 marks
 * - Unanswered / blank answer: 0 marks
 */
export function scoreQuizQuestions(questions, submittedAnswers = {}) {
  const questionById = new Map(questions.map((q) => [q.id, q]));
  const normalizedAnswers = {};

  for (const [questionId, rawValue] of Object.entries(submittedAnswers ?? {})) {
    const question = questionById.get(questionId);
    if (!question) {
      throw new QuizServiceError(
        `Question "${questionId}" does not belong to this quiz.`,
        { code: "INVALID_QUESTION_ID", statusCode: 400 },
      );
    }

    const answer = typeof rawValue === "string" ? rawValue.trim() : "";
    if (!answer) {
      continue;
    }

    if (!question.options.includes(answer)) {
      throw new QuizServiceError(
        `Answer "${answer}" is not a valid option for question "${questionId}".`,
        { code: "INVALID_ANSWER_OPTION", statusCode: 400 },
      );
    }

    normalizedAnswers[questionId] = answer;
  }

  let correctCount = 0;
  let incorrectCount = 0;
  let unansweredCount = 0;

  const reviewQuestions = questions.map((q) => {
    const selectedAnswer = normalizedAnswers[q.id] ?? null;
    const isUnanswered = selectedAnswer === null;
    const isCorrect = !isUnanswered && selectedAnswer === q.correctAnswer;

    if (isUnanswered) {
      unansweredCount += 1;
    } else if (isCorrect) {
      correctCount += 1;
    } else {
      incorrectCount += 1;
    }

    return {
      id: q.id,
      questionIndex: q.questionIndex,
      questionText: q.questionText,
      questionType: q.questionType,
      options: q.options,
      selectedAnswer,
      correctAnswer: q.correctAnswer,
      isCorrect,
      isUnanswered,
      explanation: q.explanation,
      sourceChunkId: q.sourceChunkId ?? null,
      sourcePageStart: q.sourcePageStart ?? null,
      sourcePageEnd: q.sourcePageEnd ?? null,
    };
  });

  const totalQuestions = questions.length;
  const score = correctCount;
  const percentage =
    totalQuestions > 0
      ? Number(((score / totalQuestions) * 100).toFixed(2))
      : 0;

  return {
    normalizedAnswers,
    score,
    totalQuestions,
    correctCount,
    incorrectCount,
    unansweredCount,
    percentage,
    reviewQuestions,
  };
}

/**
 * Create the Quiz application service orchestrating document-grounded generation,
 * transactional storage, solution-safe quiz fetching, backend scoring, and history.
 */
export function createQuizService({
  quizRepo = quizRepository,
  documentRepo = documentRepository,
  generationSvc = quizGenerationService,
  duplicateWindowMs = 5000,
  now = () => Date.now(),
  inFlightGuard = createInFlightGuard(),
} = {}) {
  async function generateAndSaveQuiz({
    userId,
    documentId,
    studySessionId = null,
    totalQuestions,
    questionTypes,
    difficulty,
  }) {
    const guardKey = `${userId}:${documentId}:quiz`;
    if (!inFlightGuard.tryAcquire(guardKey)) {
      throw new QuizServiceError(
        "Quiz generation is already in progress for this document. Please wait.",
        { code: "QUIZ_GENERATION_IN_PROGRESS", statusCode: 409 },
      );
    }

    try {
      if (studySessionId) {
        const session = await quizRepo.findOwnedStudySession({ userId, studySessionId });
        if (!session) {
          throw new QuizServiceError("Study session not found.", {
            code: "STUDY_SESSION_NOT_FOUND",
            statusCode: 404,
          });
        }
        const linked = await quizRepo.isDocumentInStudySession({
          studySessionId,
          documentId,
        });
        if (!linked) {
          throw new QuizServiceError(
            "Selected document is not linked to this study session.",
            { code: "DOCUMENT_NOT_IN_SESSION", statusCode: 400 },
          );
        }
      }

      const generated = await generationSvc.generateQuizFromDocument({
        userId,
        documentId,
        totalQuestions,
        questionTypes,
        difficulty,
      });

      const persisted = await quizRepo.createQuizWithQuestions({
        userId,
        documentId,
        studySessionId: studySessionId ?? null,
        sourceIngestionId: generated.sourceIngestionId ?? null,
        totalQuestions: generated.totalQuestions,
        mcqCount: generated.distribution.mcq,
        trueFalseCount: generated.distribution.true_false,
        difficulty: generated.difficulty,
        generationMetadata: {
          ...generated.telemetry,
          contextSelection: generated.contextSelection,
        },
        questions: generated.questions,
      });

      return {
        quizId: persisted.quiz.id,
        quiz: {
          id: persisted.quiz.id,
          documentId: persisted.quiz.documentId,
          studySessionId: persisted.quiz.studySessionId ?? null,
          sourceIngestionId: persisted.quiz.sourceIngestionId ?? null,
          isStale: Boolean(persisted.quiz.isStale),
          isLegacyUnknownSource: Boolean(persisted.quiz.isLegacyUnknownSource),
          documentTitle: generated.document.title,
          totalQuestions: persisted.quiz.totalQuestions,
          mcqCount: persisted.quiz.mcqCount,
          trueFalseCount: persisted.quiz.trueFalseCount,
          difficulty: persisted.quiz.difficulty,
          status: persisted.quiz.status,
          createdAt: persisted.quiz.createdAt,
          questions: persisted.questions.map(toPublicQuizQuestion),
        },
      };
    } finally {
      inFlightGuard.release(guardKey);
    }
  }

  async function getQuizForUser({ userId, quizId }) {
    const record = await quizRepo.findOwnedQuizWithQuestions({ userId, quizId });
    if (!record) {
      throw new QuizServiceError("Quiz not found.", {
        code: "QUIZ_NOT_FOUND",
        statusCode: 404,
      });
    }

    return {
      id: record.quiz.id,
      documentId: record.quiz.documentId,
      studySessionId: record.quiz.studySessionId ?? null,
      sourceIngestionId: record.quiz.sourceIngestionId ?? null,
      isStale: Boolean(record.quiz.isStale),
      isLegacyUnknownSource: Boolean(record.quiz.isLegacyUnknownSource),
      documentTitle: record.quiz.documentTitle,
      totalQuestions: record.quiz.totalQuestions,
      mcqCount: record.quiz.mcqCount,
      trueFalseCount: record.quiz.trueFalseCount,
      difficulty: record.quiz.difficulty,
      status: record.quiz.status,
      attemptCount: record.quiz.attemptCount ?? 0,
      createdAt: record.quiz.createdAt,
      questions: record.questions.map(toPublicQuizQuestion),
    };
  }

  async function submitQuizAttempt({ userId, quizId, answers }) {
    const record = await quizRepo.findOwnedQuizWithQuestions({ userId, quizId });
    if (!record) {
      throw new QuizServiceError("Quiz not found.", {
        code: "QUIZ_NOT_FOUND",
        statusCode: 404,
      });
    }

    const scored = scoreQuizQuestions(record.questions, answers);

    const saved = await quizRepo.createQuizAttemptAtomic({
      userId,
      quizId,
      answers: scored.normalizedAnswers,
      score: scored.score,
      totalQuestions: scored.totalQuestions,
      correctCount: scored.correctCount,
      incorrectCount: scored.incorrectCount,
      unansweredCount: scored.unansweredCount,
      percentage: scored.percentage,
      duplicateWindowMs,
      now,
    });

    if (!saved) {
      throw new QuizServiceError("Quiz not found.", {
        code: "QUIZ_NOT_FOUND",
        statusCode: 404,
      });
    }

    return {
      duplicate: saved.duplicate,
      quiz: {
        id: record.quiz.id,
        documentId: record.quiz.documentId,
        studySessionId: record.quiz.studySessionId ?? null,
        sourceIngestionId: record.quiz.sourceIngestionId ?? null,
        isStale: Boolean(record.quiz.isStale),
        isLegacyUnknownSource: Boolean(record.quiz.isLegacyUnknownSource),
        documentTitle: record.quiz.documentTitle,
        difficulty: record.quiz.difficulty,
        totalQuestions: record.quiz.totalQuestions,
      },
      attempt: {
        id: saved.attempt.id,
        quizId: saved.attempt.quizId,
        score: saved.attempt.score,
        totalQuestions: saved.attempt.totalQuestions,
        correctCount: saved.attempt.correctCount,
        incorrectCount: saved.attempt.incorrectCount,
        unansweredCount: saved.attempt.unansweredCount,
        percentage: saved.attempt.percentage,
        completedAt: saved.attempt.completedAt,
      },
      questions: scored.reviewQuestions,
    };
  }

  async function getQuizResult({ userId, quizId, attemptId }) {
    const record = await quizRepo.findOwnedQuizWithQuestions({ userId, quizId });
    if (!record) {
      throw new QuizServiceError("Quiz not found.", {
        code: "QUIZ_NOT_FOUND",
        statusCode: 404,
      });
    }

    const attempts = await quizRepo.listAttemptsForQuiz({ userId, quizId });
    const targetAttempt = attemptId
      ? attempts.find((a) => a.id === attemptId) ?? null
      : attempts[0] ?? null;

    if (!targetAttempt || !targetAttempt.completedAt) {
      throw new QuizServiceError("No completed quiz attempt found.", {
        code: "ATTEMPT_NOT_FOUND",
        statusCode: 404,
      });
    }

    const scored = scoreQuizQuestions(record.questions, targetAttempt.answers);

    return {
      quiz: {
        id: record.quiz.id,
        documentId: record.quiz.documentId,
        studySessionId: record.quiz.studySessionId ?? null,
        sourceIngestionId: record.quiz.sourceIngestionId ?? null,
        isStale: Boolean(record.quiz.isStale),
        isLegacyUnknownSource: Boolean(record.quiz.isLegacyUnknownSource),
        documentTitle: record.quiz.documentTitle,
        difficulty: record.quiz.difficulty,
        totalQuestions: record.quiz.totalQuestions,
        createdAt: record.quiz.createdAt,
      },
      attempt: {
        id: targetAttempt.id,
        quizId: targetAttempt.quizId,
        score: targetAttempt.score,
        totalQuestions: targetAttempt.totalQuestions,
        correctCount: targetAttempt.correctCount,
        incorrectCount: targetAttempt.incorrectCount,
        unansweredCount: targetAttempt.unansweredCount,
        percentage: targetAttempt.percentage,
        completedAt: targetAttempt.completedAt,
      },
      questions: scored.reviewQuestions,
      attempts: attempts.map((a) => ({
        id: a.id,
        score: a.score,
        totalQuestions: a.totalQuestions,
        correctCount: a.correctCount,
        incorrectCount: a.incorrectCount,
        unansweredCount: a.unansweredCount,
        percentage: a.percentage,
        completedAt: a.completedAt,
      })),
    };
  }

  async function getDocumentQuizHistory({ userId, documentId, studySessionId = null }) {
    if (studySessionId) {
      const session = await quizRepo.findOwnedStudySession({ userId, studySessionId });
      if (!session) {
        throw new QuizServiceError("Study session not found.", {
          code: "STUDY_SESSION_NOT_FOUND",
          statusCode: 404,
        });
      }
    }

    const doc = await documentRepo.findDocumentStateById({ documentId, userId });
    if (!doc) {
      throw new QuizServiceError("Document not found.", {
        code: "DOCUMENT_NOT_FOUND",
        statusCode: 404,
      });
    }

    const quizzes = await quizRepo.listDocumentQuizHistory({
      userId,
      documentId: doc.id,
      studySessionId: studySessionId ?? null,
    });

    return {
      document: {
        id: doc.id,
        title: doc.title,
        status: doc.status,
      },
      quizzes,
    };
  }

  return {
    generateAndSaveQuiz,
    getQuizForUser,
    submitQuizAttempt,
    getQuizResult,
    getDocumentQuizHistory,
  };
}

export const quizService = createQuizService();
