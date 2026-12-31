import test from "node:test";
import assert from "node:assert/strict";

import {
  generateQuizRequestSchema,
  validateGeneratedQuizPayload,
} from "../src/validation/quiz.schema.js";
import {
  QuizGenerationError,
  createQuizGenerationService,
} from "../src/services/quiz/quizGeneration.service.js";

function makeChunkMap() {
  return new Map([
    [
      "C1",
      {
        refId: "C1",
        chunkId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
        pageStart: 1,
        pageEnd: 2,
        sectionHeading: "Intro",
      },
    ],
    [
      "C2",
      {
        refId: "C2",
        chunkId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
        pageStart: 3,
        pageEnd: 4,
        sectionHeading: "Protocol",
      },
    ],
  ]);
}

function makeValidPayload(totalQuestions = 10, mcqCount = 7, tfCount = 3) {
  const questions = [];
  for (let i = 0; i < mcqCount; i += 1) {
    questions.push({
      questionText: `MCQ Question ${i + 1}: How does mechanism ${i + 1} work?`,
      questionType: "mcq",
      options: [
        `Correct option ${i + 1}`,
        `Distractor A ${i + 1}`,
        `Distractor B ${i + 1}`,
        `Distractor C ${i + 1}`,
      ],
      correctAnswer: `Correct option ${i + 1}`,
      explanation: `Supported by chunk context for item ${i + 1}.`,
      sourceChunkId: i % 2 === 0 ? "C1" : "C2",
    });
  }
  for (let j = 0; j < tfCount; j += 1) {
    questions.push({
      questionText: `True/False Statement ${j + 1}: Statement ${j + 1} holds.`,
      questionType: "true_false",
      options: ["true", "false"],
      correctAnswer: j % 2 === 0 ? "true" : "False",
      explanation: `Explained clearly in source chunk ${j + 1}.`,
      sourceChunkId: "C2",
    });
  }
  assert.equal(questions.length, totalQuestions);
  return { questions };
}

test("generateQuizRequestSchema validates supported counts, defaults difficulty to medium, and rejects extra fields", () => {
  const parsedDefault = generateQuizRequestSchema.parse({
    documentId: "11111111-1111-4111-8111-111111111111",
    totalQuestions: 20,
  });
  assert.equal(parsedDefault.difficulty, "medium");
  assert.deepEqual(parsedDefault.questionTypes, ["mcq", "true_false"]);

  assert.throws(() =>
    generateQuizRequestSchema.parse({
      documentId: "11111111-1111-4111-8111-111111111111",
      totalQuestions: 12,
    }),
  );
  assert.throws(() =>
    generateQuizRequestSchema.parse({
      documentId: "11111111-1111-4111-8111-111111111111",
      totalQuestions: 10,
      difficulty: "expert",
    }),
  );
  assert.throws(() =>
    generateQuizRequestSchema.parse({
      documentId: "11111111-1111-4111-8111-111111111111",
      totalQuestions: 10,
      userId: "99999999-9999-4999-8999-999999999999",
    }),
  );
});

test("validateGeneratedQuizPayload accepts valid MCQ + True/False payload and normalizes True/False case", () => {
  const payload = makeValidPayload(10, 7, 3);
  const res = validateGeneratedQuizPayload(payload, {
    distribution: { mcq: 7, true_false: 3 },
    chunkMap: makeChunkMap(),
  });

  assert.equal(res.ok, true);
  assert.equal(res.questions.length, 10);
  assert.deepEqual(res.questions[7].options, ["True", "False"]);
  assert.equal(res.questions[7].correctAnswer, "True");
  assert.equal(res.questions[0].sourceChunkId, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1");
});

test("validateGeneratedQuizPayload rejects bad counts, distribution mismatches, missing/duplicate options, invalid answers, blank explanations, bad chunk refs, and duplicate questions", () => {
  const chunkMap = makeChunkMap();
  const distribution = { mcq: 7, true_false: 3 };

  // Wrong total count
  const shortPayload = makeValidPayload(9, 6, 3);
  assert.equal(
    validateGeneratedQuizPayload(shortPayload, { distribution, chunkMap }).ok,
    false,
  );

  // Wrong distribution (8 MCQ + 2 T/F instead of 7 + 3)
  const wrongDist = makeValidPayload(10, 8, 2);
  assert.equal(
    validateGeneratedQuizPayload(wrongDist, { distribution, chunkMap }).ok,
    false,
  );

  // Missing MCQ option (only 3 options)
  const missingOpt = makeValidPayload(10, 7, 3);
  missingOpt.questions[0].options.pop();
  assert.equal(
    validateGeneratedQuizPayload(missingOpt, { distribution, chunkMap }).ok,
    false,
  );

  // Duplicate MCQ options
  const dupOpt = makeValidPayload(10, 7, 3);
  dupOpt.questions[0].options[1] = dupOpt.questions[0].options[0];
  assert.equal(
    validateGeneratedQuizPayload(dupOpt, { distribution, chunkMap }).ok,
    false,
  );

  // Correct answer not in MCQ options
  const badMcqAns = makeValidPayload(10, 7, 3);
  badMcqAns.questions[0].correctAnswer = "Non-existent answer";
  assert.equal(
    validateGeneratedQuizPayload(badMcqAns, { distribution, chunkMap }).ok,
    false,
  );

  // Invalid True/False answer
  const badTfAns = makeValidPayload(10, 7, 3);
  badTfAns.questions[8].correctAnswer = "Maybe";
  assert.equal(
    validateGeneratedQuizPayload(badTfAns, { distribution, chunkMap }).ok,
    false,
  );

  // Missing / blank explanation
  const blankExp = makeValidPayload(10, 7, 3);
  blankExp.questions[2].explanation = "   ";
  assert.equal(
    validateGeneratedQuizPayload(blankExp, { distribution, chunkMap }).ok,
    false,
  );

  // Unknown sourceChunkId ("C99")
  const badRef = makeValidPayload(10, 7, 3);
  badRef.questions[0].sourceChunkId = "C99";
  assert.equal(
    validateGeneratedQuizPayload(badRef, { distribution, chunkMap }).ok,
    false,
  );

  // Duplicate questionText inside the same quiz
  const dupStem = makeValidPayload(10, 7, 3);
  dupStem.questions[1].questionText = dupStem.questions[0].questionText;
  assert.equal(
    validateGeneratedQuizPayload(dupStem, { distribution, chunkMap }).ok,
    false,
  );
});

test("quizGenerationService retries once on invalid LLM output, accumulates real token counts, and stops after maxValidationRetries", async () => {
  const chunks = [
    { id: "chunk-1", pageStart: 1, pageEnd: 2, content: "TCP uses ACKs and sequence numbers." },
    { id: "chunk-2", pageStart: 3, pageEnd: 4, content: "RTO triggers retransmission." },
  ];

  // Attempt 1 invalid (bad distribution), Attempt 2 valid
  let calls = 0;
  let tick = 1000;
  const recoveringService = createQuizGenerationService({
    maxValidationRetries: 1,
    now: () => {
      tick += 50;
      return tick;
    },
    gemini: {
      async generateStructuredJson() {
        calls += 1;
        if (calls === 1) {
          return {
            model: "gemini-3-flash-preview",
            usageMetadata: { inputTokens: 200, outputTokens: 100, totalTokens: 300 },
            text: JSON.stringify(makeValidPayload(10, 8, 2)),
          };
        }
        return {
          model: "gemini-3-flash-preview",
          usageMetadata: { inputTokens: 240, outputTokens: 400, totalTokens: 640 },
          text: JSON.stringify(makeValidPayload(10, 7, 3)),
        };
      },
    },
  });

  const recovered = await recoveringService.generateQuizQuestions({
    chunks,
    totalQuestions: 10,
    difficulty: "hard",
  });

  assert.equal(calls, 2);
  assert.equal(recovered.questions.length, 10);
  assert.equal(recovered.telemetry.retries, 1);
  assert.equal(recovered.telemetry.inputTokens, 440);
  assert.equal(recovered.telemetry.outputTokens, 500);
  assert.equal(recovered.telemetry.totalTokens, 940);

  // Stops strictly after 1 + maxValidationRetries (never unlimited loops)
  let failCalls = 0;
  const failingService = createQuizGenerationService({
    maxValidationRetries: 1,
    gemini: {
      async generateStructuredJson() {
        failCalls += 1;
        return {
          model: "gemini-3-flash-preview",
          usageMetadata: null,
          text: JSON.stringify(makeValidPayload(10, 5, 5)),
        };
      },
    },
  });

  await assert.rejects(
    failingService.generateQuizQuestions({ chunks, totalQuestions: 10 }),
    (err) => err instanceof QuizGenerationError && err.code === "INVALID_QUIZ_OUTPUT",
  );
  assert.equal(failCalls, 2);
});
