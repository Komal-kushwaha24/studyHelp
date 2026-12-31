import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { createFlashcardControllers } from "../src/controllers/flashcard.controller.js";
import { createAuthenticateMiddleware } from "../src/middleware/authenticate.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { validateRequest } from "../src/middleware/validate.js";
import { createFlashcardRepository } from "../src/repositories/flashcard.repository.js";
import { createFlashcardService } from "../src/services/flashcards/flashcard.service.js";
import { FlashcardGenerationError } from "../src/services/flashcards/flashcardGeneration.service.js";
import { signAccessToken, verifyAccessToken } from "../src/utils/tokens.js";
import {
  cardIdParamSchema,
  deckIdParamSchema,
  generateFlashcardsRequestSchema,
  renameDeckSchema,
  updateFlashcardSchema,
} from "../src/validation/flashcard.schema.js";

const JWT_SECRET = "flashcard-api-test-secret";
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const DOC_READY_A = "33333333-3333-4333-8333-333333333333";
const DOC_PROCESSING_A = "44444444-4444-4444-8444-444444444444";
const CHUNK_1 = "55555555-5555-4555-8555-555555555555";
const CHUNK_2 = "66666666-6666-4666-8666-666666666666";

function authHeader(userId = USER_A) {
  const token = signAccessToken(
    { userId, sessionId: "77777777-7777-4777-8777-777777777777" },
    { secret: JWT_SECRET },
  );
  return `Bearer ${token}`;
}

function makeUuid(prefix, index) {
  return `${prefix}-${String(index).padStart(12, "0")}`;
}

/**
 * In-memory transactional PostgreSQL fake implementing the SQL queries issued
 * by `createFlashcardRepository`, including ON DELETE CASCADE and full rollback.
 */
function createInMemoryFlashcardDb({ failOnCardInsert = false } = {}) {
  const state = {
    documents: [
      {
        id: DOC_READY_A,
        user_id: USER_A,
        title: "Operating Systems Notes",
        status: "ready",
        active_ingestion_id: "88888888-8888-4888-8888-888888888888",
      },
      {
        id: DOC_PROCESSING_A,
        user_id: USER_A,
        title: "Uploading Draft",
        status: "processing",
        active_ingestion_id: null,
      },
    ],
    decks: [],
    cards: [],
  };

  let deckSeq = 0;
  let cardSeq = 0;
  let clockMs = Date.parse("2026-12-30T10:00:00.000Z");

  const nextIso = () => {
    clockMs += 1000;
    return new Date(clockMs).toISOString();
  };

  function runSql(targetState, sql, params = []) {
    const normalized = sql.replace(/\s+/g, " ").trim();

    if (normalized.startsWith("INSERT INTO public.flashcard_decks")) {
      const [user_id, document_id, study_session_id, source_ingestion_id, title] =
        params.length === 5
          ? params
          : params.length === 4
            ? [params[0], params[1], params[2], null, params[3]]
            : [params[0], params[1], null, null, params[2]];
      const now = nextIso();
      const row = {
        id: makeUuid("aaaaaaaa-aaaa-4aaa-8aaa", ++deckSeq),
        user_id,
        document_id,
        study_session_id,
        source_ingestion_id,
        title,
        created_at: now,
        updated_at: now,
      };
      targetState.decks.push(row);
      return [row];
    }

    if (normalized.startsWith("INSERT INTO public.flashcards")) {
      if (failOnCardInsert) {
        throw new Error("Simulated flashcards DB insert failure");
      }
      const inserted = [];
      for (let i = 0; i < params.length; i += 7) {
        const now = nextIso();
        const row = {
          id: makeUuid("bbbbbbbb-bbbb-4bbb-8bbb", ++cardSeq),
          deck_id: params[i],
          card_index: params[i + 1],
          front: params[i + 2],
          back: params[i + 3],
          source_chunk_id: params[i + 4],
          source_page_start: params[i + 5],
          source_page_end: params[i + 6],
          created_at: now,
          updated_at: now,
        };
        targetState.cards.push(row);
        inserted.push(row);
      }
      return inserted;
    }

    if (normalized.includes("FROM public.flashcard_decks AS d") && normalized.includes("GROUP BY d.id")) {
      const [userId] = params;
      return targetState.decks
        .filter((d) => d.user_id === userId)
        .map((d) => {
          const doc = targetState.documents.find((docItem) => docItem.id === d.document_id);
          const card_count = targetState.cards.filter((c) => c.deck_id === d.id).length;
          return { ...d, document_title: doc?.title ?? null, card_count };
        })
        .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
    }

    if (normalized.includes("FROM public.flashcard_decks AS d") && normalized.includes("WHERE d.id = $1 AND d.user_id = $2")) {
      const [deckId, userId] = params;
      const deck = targetState.decks.find((d) => d.id === deckId && d.user_id === userId);
      if (!deck) return [];
      const doc = targetState.documents.find((docItem) => docItem.id === deck.document_id);
      const card_count = targetState.cards.filter((c) => c.deck_id === deck.id).length;
      return [{ ...deck, document_title: doc?.title ?? null, card_count }];
    }

    if (normalized.includes("FROM public.flashcards WHERE deck_id = $1 ORDER BY card_index ASC")) {
      const [deckId] = params;
      return targetState.cards
        .filter((c) => c.deck_id === deckId)
        .sort((a, b) => a.card_index - b.card_index || a.id.localeCompare(b.id));
    }

    if (normalized.startsWith("UPDATE public.flashcard_decks SET title = $3")) {
      const [deckId, userId, title] = params;
      const deck = targetState.decks.find((d) => d.id === deckId && d.user_id === userId);
      if (!deck) return [];
      deck.title = title;
      deck.updated_at = nextIso();
      return [deck];
    }

    if (normalized.startsWith("SELECT COUNT(*)::int AS card_count FROM public.flashcards WHERE deck_id = $1")) {
      const [deckId] = params;
      return [{ card_count: targetState.cards.filter((c) => c.deck_id === deckId).length }];
    }

    if (normalized.startsWith("UPDATE public.flashcards AS f SET front = $3, back = $4")) {
      const [cardId, userId, front, back] = params;
      const card = targetState.cards.find((c) => c.id === cardId);
      if (!card) return [];
      const deck = targetState.decks.find((d) => d.id === card.deck_id && d.user_id === userId);
      if (!deck) return [];
      card.front = front;
      card.back = back;
      card.updated_at = nextIso();
      return [card];
    }

    if (normalized.startsWith("UPDATE public.flashcard_decks SET updated_at = CURRENT_TIMESTAMP")) {
      const [deckId, userId] = params;
      const deck = targetState.decks.find((d) => d.id === deckId && d.user_id === userId);
      if (deck) deck.updated_at = nextIso();
      return deck ? [deck] : [];
    }

    if (normalized.startsWith("DELETE FROM public.flashcards AS f USING public.flashcard_decks AS d")) {
      const [cardId, userId] = params;
      const idx = targetState.cards.findIndex((c) => {
        if (c.id !== cardId) return false;
        return targetState.decks.some((d) => d.id === c.deck_id && d.user_id === userId);
      });
      if (idx === -1) return [];
      const [removed] = targetState.cards.splice(idx, 1);
      return [{ id: removed.id, deck_id: removed.deck_id }];
    }

    if (normalized.startsWith("DELETE FROM public.flashcard_decks WHERE id = $1 AND user_id = $2")) {
      const [deckId, userId] = params;
      const idx = targetState.decks.findIndex((d) => d.id === deckId && d.user_id === userId);
      if (idx === -1) return [];
      const [removed] = targetState.decks.splice(idx, 1);
      // Simulate ON DELETE CASCADE on flashcards.deck_id
      targetState.cards = targetState.cards.filter((c) => c.deck_id !== removed.id);
      return [{ id: removed.id }];
    }

    throw new Error(`Unhandled SQL in flashcard test fake: ${normalized}`);
  }

  async function executeQuery(sql, params) {
    return runSql(state, sql, params);
  }

  async function runInTransaction(cb) {
    const snapshot = structuredClone(state);
    try {
      const result = await cb(async (sql, params) => runSql(snapshot, sql, params));
      state.decks = snapshot.decks;
      state.cards = snapshot.cards;
      return result;
    } catch (error) {
      throw error;
    }
  }

  return { state, executeQuery, runInTransaction };
}

function buildGeneratedCards(totalCards = 10) {
  return Array.from({ length: totalCards }, (_, i) => ({
    cardIndex: i,
    front: `Term ${i + 1}`,
    back: `Definition of term ${i + 1}.`,
    sourceChunkId: i % 2 === 0 ? CHUNK_1 : CHUNK_2,
    sourcePageStart: i % 2 === 0 ? 1 : 3,
    sourcePageEnd: i % 2 === 0 ? 2 : 4,
  }));
}

async function withFlashcardApp({ db = createInMemoryFlashcardDb() } = {}, fn) {
  const flashcardRepo = createFlashcardRepository({
    executeQuery: db.executeQuery,
    runInTransaction: db.runInTransaction,
  });

  const generationSvc = {
    async generateFlashcardsFromDocument({ userId, documentId, totalCards }) {
      const doc = db.state.documents.find(
        (d) => d.id === documentId && d.user_id === userId,
      );
      if (!doc) {
        throw new FlashcardGenerationError("Document not found.", {
          code: "DOCUMENT_NOT_FOUND",
          statusCode: 404,
        });
      }
      if (doc.status !== "ready" || !doc.active_ingestion_id) {
        throw new FlashcardGenerationError("Document not ready.", {
          code: "DOCUMENT_NOT_READY",
          statusCode: 409,
        });
      }
      return {
        document: { id: doc.id, title: doc.title, pageCount: 8 },
        title: "OS Key Concepts",
        flashcards: buildGeneratedCards(totalCards),
        totalCards,
      };
    },
  };

  const flashcardSvc = createFlashcardService({ flashcardRepo, generationSvc });
  const controllers = createFlashcardControllers({ flashcardSvc });
  const authenticate = createAuthenticateMiddleware({
    verifyToken: (token) => verifyAccessToken(token, { secret: JWT_SECRET }),
  });

  const app = express();
  app.use(express.json());

  const router = express.Router();
  router.use(authenticate);
  router.post("/generate", validateRequest(generateFlashcardsRequestSchema), controllers.generateFlashcards);
  router.get("/", controllers.listDecks);
  router.patch("/cards/:cardId", validateRequest(cardIdParamSchema, "params"), validateRequest(updateFlashcardSchema), controllers.updateCard);
  router.delete("/cards/:cardId", validateRequest(cardIdParamSchema, "params"), controllers.deleteCard);
  router.get("/:deckId", validateRequest(deckIdParamSchema, "params"), controllers.getDeck);
  router.patch("/:deckId", validateRequest(deckIdParamSchema, "params"), validateRequest(renameDeckSchema), controllers.renameDeck);
  router.delete("/:deckId", validateRequest(deckIdParamSchema, "params"), controllers.deleteDeck);

  app.use("/api/flashcards", router);
  app.use(errorHandler);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`, db);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("Flashcard endpoints reject unauthenticated requests with HTTP 401", async () => {
  await withFlashcardApp({}, async (baseUrl) => {
    const sampleId = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001";
    const checks = [
      fetch(`${baseUrl}/api/flashcards/generate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ documentId: DOC_READY_A, totalCards: 10 }) }),
      fetch(`${baseUrl}/api/flashcards`),
      fetch(`${baseUrl}/api/flashcards/${sampleId}`),
      fetch(`${baseUrl}/api/flashcards/${sampleId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "New" }) }),
      fetch(`${baseUrl}/api/flashcards/cards/${sampleId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ front: "F", back: "B" }) }),
      fetch(`${baseUrl}/api/flashcards/cards/${sampleId}`, { method: "DELETE" }),
      fetch(`${baseUrl}/api/flashcards/${sampleId}`, { method: "DELETE" }),
    ];
    const responses = await Promise.all(checks);
    for (const res of responses) {
      assert.equal(res.status, 401);
    }
  });
});

test("Full Flashcards CRUD, ownership isolation, ordering, empty deck, and cascade delete", async () => {
  await withFlashcardApp({}, async (baseUrl, db) => {
    // 1. Strict validation & ownership/status checks on POST /generate
    const badCount = await fetch(`${baseUrl}/api/flashcards/generate`, {
      method: "POST",
      headers: { Authorization: authHeader(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: DOC_READY_A, totalCards: 5 }),
    });
    assert.equal(badCount.status, 400);

    const extraDifficulty = await fetch(`${baseUrl}/api/flashcards/generate`, {
      method: "POST",
      headers: { Authorization: authHeader(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: DOC_READY_A, totalCards: 10, difficulty: "hard" }),
    });
    assert.equal(extraDifficulty.status, 400);

    const unownedDoc = await fetch(`${baseUrl}/api/flashcards/generate`, {
      method: "POST",
      headers: { Authorization: authHeader(USER_B), "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: DOC_READY_A, totalCards: 10 }),
    });
    assert.equal(unownedDoc.status, 404);

    const processingDoc = await fetch(`${baseUrl}/api/flashcards/generate`, {
      method: "POST",
      headers: { Authorization: authHeader(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: DOC_PROCESSING_A, totalCards: 10 }),
    });
    assert.equal(processingDoc.status, 409);

    // 2. Generate and persist deck for User A
    const genRes = await fetch(`${baseUrl}/api/flashcards/generate`, {
      method: "POST",
      headers: { Authorization: authHeader(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: DOC_READY_A, totalCards: 10 }),
    });
    assert.equal(genRes.status, 201);
    const genBody = await genRes.json();
    assert.equal(genBody.success, true);
    assert.equal(genBody.deck.title, "OS Key Concepts");
    assert.equal(genBody.deck.documentTitle, "Operating Systems Notes");
    assert.equal(genBody.deck.cardCount, 10);
    assert.equal(genBody.flashcards.length, 10);
    assert.equal(genBody.flashcards[0].sourceChunkId, CHUNK_1);
    assert.equal(genBody.flashcards[0].sourcePageStart, 1);

    const deckId = genBody.deckId;
    const firstCardId = genBody.flashcards[0].id;
    const secondCardId = genBody.flashcards[1].id;

    // 3. List decks (User A sees deck with cardCount 10; User B sees empty list)
    const listARes = await fetch(`${baseUrl}/api/flashcards`, {
      headers: { Authorization: authHeader(USER_A) },
    });
    assert.equal(listARes.status, 200);
    const listABody = await listARes.json();
    assert.equal(listABody.decks.length, 1);
    assert.equal(listABody.decks[0].cardCount, 10);

    const listBRes = await fetch(`${baseUrl}/api/flashcards`, {
      headers: { Authorization: authHeader(USER_B) },
    });
    assert.equal(listBRes.status, 200);
    assert.equal((await listBRes.json()).decks.length, 0);

    // 4. Get deck ownership + card_index ordering
    const getB = await fetch(`${baseUrl}/api/flashcards/${deckId}`, {
      headers: { Authorization: authHeader(USER_B) },
    });
    assert.equal(getB.status, 404);

    const getA = await fetch(`${baseUrl}/api/flashcards/${deckId}`, {
      headers: { Authorization: authHeader(USER_A) },
    });
    assert.equal(getA.status, 200);
    const getABody = await getA.json();
    assert.equal(getABody.flashcards[0].cardIndex, 0);
    assert.equal(getABody.flashcards[9].cardIndex, 9);

    // 5. Rename deck (owner succeeds, User B gets 404, blank title gets 400)
    assert.equal(
      (
        await fetch(`${baseUrl}/api/flashcards/${deckId}`, {
          method: "PATCH",
          headers: { Authorization: authHeader(USER_B), "Content-Type": "application/json" },
          body: JSON.stringify({ title: "Hijacked" }),
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/flashcards/${deckId}`, {
          method: "PATCH",
          headers: { Authorization: authHeader(USER_A), "Content-Type": "application/json" },
          body: JSON.stringify({ title: "   " }),
        })
      ).status,
      400,
    );
    const renameRes = await fetch(`${baseUrl}/api/flashcards/${deckId}`, {
      method: "PATCH",
      headers: { Authorization: authHeader(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Updated OS Deck" }),
    });
    assert.equal(renameRes.status, 200);
    assert.equal((await renameRes.json()).deck.title, "Updated OS Deck");

    // 6. Edit card (owner succeeds, User B gets 404)
    assert.equal(
      (
        await fetch(`${baseUrl}/api/flashcards/cards/${firstCardId}`, {
          method: "PATCH",
          headers: { Authorization: authHeader(USER_B), "Content-Type": "application/json" },
          body: JSON.stringify({ front: "X", back: "Y" }),
        })
      ).status,
      404,
    );
    const editCardRes = await fetch(`${baseUrl}/api/flashcards/cards/${firstCardId}`, {
      method: "PATCH",
      headers: { Authorization: authHeader(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({ front: "Updated Term 1", back: "Updated Definition 1." }),
    });
    assert.equal(editCardRes.status, 200);
    const editCardBody = await editCardRes.json();
    assert.equal(editCardBody.card.front, "Updated Term 1");
    assert.equal(editCardBody.card.back, "Updated Definition 1.");

    // 7. Delete single card (User B gets 404, User A deletes & ordering stays consistent)
    assert.equal(
      (
        await fetch(`${baseUrl}/api/flashcards/cards/${firstCardId}`, {
          method: "DELETE",
          headers: { Authorization: authHeader(USER_B) },
        })
      ).status,
      404,
    );
    const delCardRes = await fetch(`${baseUrl}/api/flashcards/cards/${firstCardId}`, {
      method: "DELETE",
      headers: { Authorization: authHeader(USER_A) },
    });
    assert.equal(delCardRes.status, 200);
    const delCardBody = await delCardRes.json();
    assert.equal(delCardBody.deletedCardId, firstCardId);
    assert.equal(delCardBody.cardCount, 9);

    const afterDelGet = await (
      await fetch(`${baseUrl}/api/flashcards/${deckId}`, {
        headers: { Authorization: authHeader(USER_A) },
      })
    ).json();
    assert.equal(afterDelGet.deck.cardCount, 9);
    assert.equal(afterDelGet.flashcards[0].id, secondCardId);

    // 8. Delete deck cascades remaining cards (User B gets 404)
    assert.equal(
      (
        await fetch(`${baseUrl}/api/flashcards/${deckId}`, {
          method: "DELETE",
          headers: { Authorization: authHeader(USER_B) },
        })
      ).status,
      404,
    );
    const delDeckRes = await fetch(`${baseUrl}/api/flashcards/${deckId}`, {
      method: "DELETE",
      headers: { Authorization: authHeader(USER_A) },
    });
    assert.equal(delDeckRes.status, 200);
    assert.equal(db.state.decks.length, 0);
    assert.equal(db.state.cards.length, 0);
  });
});

test("Empty deck returns cardCount 0 and flashcards [] cleanly", async () => {
  const db = createInMemoryFlashcardDb();
  const [deck] = await db.executeQuery(
    "INSERT INTO public.flashcard_decks (user_id, document_id, title) VALUES ($1, $2, $3)",
    [USER_A, DOC_READY_A, "Empty Deck"],
  );

  await withFlashcardApp({ db }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/flashcards/${deck.id}`, {
      headers: { Authorization: authHeader(USER_A) },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.deck.cardCount, 0);
    assert.deepEqual(body.flashcards, []);
  });
});

test("Flashcard generation rolls back deck insert when card insertion fails", async () => {
  const failingDb = createInMemoryFlashcardDb({ failOnCardInsert: true });

  await withFlashcardApp({ db: failingDb }, async (baseUrl, db) => {
    const res = await fetch(`${baseUrl}/api/flashcards/generate`, {
      method: "POST",
      headers: { Authorization: authHeader(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: DOC_READY_A, totalCards: 10 }),
    });
    assert.equal(res.status, 500);
    assert.equal(db.state.decks.length, 0);
    assert.equal(db.state.cards.length, 0);
  });
});
