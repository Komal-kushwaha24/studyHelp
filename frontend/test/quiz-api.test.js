import test from 'node:test'
import assert from 'node:assert/strict'

import { ApiError } from '../src/lib/auth-api.js'
import {
  DEFAULT_QUIZ_DIFFICULTY,
  DEFAULT_QUIZ_QUESTION_COUNT,
  QUIZ_DIFFICULTY_OPTIONS,
  QUIZ_QUESTION_COUNTS,
  QUIZ_QUESTION_TYPES,
  formatDifficultyLabel,
  formatQuizApiError,
  generateQuiz,
  getDocumentQuizHistory,
  getQuiz,
  getQuizResult,
  submitQuiz,
} from '../src/lib/quiz-api.js'

test('quiz-api configuration constants enforce 10-30 counts, default medium difficulty, and mandatory MCQ + True/False', () => {
  assert.deepEqual(QUIZ_QUESTION_COUNTS, [10, 15, 20, 25, 30])
  assert.equal(QUIZ_QUESTION_COUNTS.includes(5), false)
  assert.equal(DEFAULT_QUIZ_QUESTION_COUNT, 10)
  assert.equal(DEFAULT_QUIZ_DIFFICULTY, 'medium')
  assert.deepEqual(QUIZ_QUESTION_TYPES, ['mcq', 'true_false'])
  assert.deepEqual(
    QUIZ_DIFFICULTY_OPTIONS.map((o) => o.value),
    ['easy', 'medium', 'hard'],
  )
  assert.equal(formatDifficultyLabel('easy'), 'Easy')
  assert.equal(formatDifficultyLabel('medium'), 'Medium')
  assert.equal(formatDifficultyLabel('hard'), 'Hard')
})

test('formatQuizApiError maps 401, 404, 409, 422, 429, and 503 status codes cleanly', () => {
  assert.match(formatQuizApiError(new ApiError('Unauthorized', { status: 401 })), /session expired/i)
  assert.match(formatQuizApiError(new ApiError('', { status: 404 })), /not found/i)
  assert.match(formatQuizApiError(new ApiError('', { status: 409 })), /still processing/i)
  assert.match(formatQuizApiError(new ApiError('', { status: 422 })), /enough readable text/i)
  assert.match(formatQuizApiError(new ApiError('', { status: 429 })), /too many requests/i)
  assert.match(formatQuizApiError(new ApiError('', { status: 503 })), /temporarily unavailable/i)
})

test('quiz-api client calls exact Phase 6 backend endpoints via authFetch', async () => {
  const calls = []
  const mockAuthFetch = async (url, options) => {
    calls.push({ url, options })
    if (url.endsWith('/generate')) return { success: true, quizId: 'quiz-1', quiz: { id: 'quiz-1' } }
    if (url.endsWith('/submit')) return { success: true, attempt: { id: 'att-1' } }
    if (url.includes('/result')) return { success: true, quiz: { id: 'quiz-1' }, attempt: { id: 'att-1' }, questions: [] }
    if (url.includes('/quiz-history')) return { success: true, quizzes: [] }
    return { success: true, quiz: { id: 'quiz-1', questions: [] } }
  }

  await generateQuiz(mockAuthFetch, {
    documentId: 'doc-123',
    totalQuestions: 20,
    questionTypes: ['mcq', 'true_false'],
    difficulty: 'hard',
  })
  assert.equal(calls[0].url, '/api/quizzes/generate')
  assert.equal(calls[0].options.method, 'POST')
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    documentId: 'doc-123',
    totalQuestions: 20,
    questionTypes: ['mcq', 'true_false'],
    difficulty: 'hard',
  })

  await generateQuiz(mockAuthFetch, {
    documentId: 'doc-123',
    totalQuestions: 10,
    questionTypes: ['mcq'],
    difficulty: 'easy',
  })
  assert.deepEqual(JSON.parse(calls[1].options.body).questionTypes, ['mcq'])

  await generateQuiz(mockAuthFetch, {
    documentId: 'doc-123',
    totalQuestions: 15,
    questionTypes: ['true_false'],
    difficulty: 'medium',
  })
  assert.deepEqual(JSON.parse(calls[2].options.body).questionTypes, ['true_false'])

  const fetchedQuiz = await getQuiz(mockAuthFetch, 'quiz/1')
  assert.equal(calls[3].url, '/api/quizzes/quiz%2F1')
  assert.equal(calls[3].options.method, 'GET')
  assert.equal(fetchedQuiz.id, 'quiz-1')

  await submitQuiz(mockAuthFetch, 'quiz-1', { q1: 'True' })
  assert.equal(calls[4].url, '/api/quizzes/quiz-1/submit')
  assert.equal(calls[4].options.method, 'POST')
  assert.deepEqual(JSON.parse(calls[4].options.body), { answers: { q1: 'True' } })

  await getQuizResult(mockAuthFetch, 'quiz-1', 'att-9')
  assert.equal(calls[5].url, '/api/quizzes/quiz-1/result?attemptId=att-9')
  assert.equal(calls[5].options.method, 'GET')

  await getDocumentQuizHistory(mockAuthFetch, 'doc-123')
  assert.equal(calls[6].url, '/api/documents/doc-123/quiz-history')
  assert.equal(calls[6].options.method, 'GET')
})
