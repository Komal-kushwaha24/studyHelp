import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, } from 'react';
import { createEmptyCourseContent, createEmptyDocumentSession, defaultPreferences, defaultProfile, emptyWorkspaceState, getLocalIsoDate, } from '@/lib/defaults';
import { useAuth } from './auth-context';
const STORAGE_KEY_PREFIX = 'studyhelp-workspace-v2';
const LEGACY_STORAGE_KEY = 'studyhelp-workspace-v2';
const AppStateContext = createContext(null);
function getStorageKey(scopeId) {
    return `${STORAGE_KEY_PREFIX}:${scopeId || 'guest'}`;
}
/**
 * Remove a deleted user's locally persisted workspace cache so no notes,
 * study-session caches, or tutor messages remain in the browser.
 */
export function clearWorkspaceStorageForUser(scopeId) {
    if (!scopeId)
        return;
    scopeCache.delete(scopeId);
    if (typeof window === 'undefined')
        return;
    try {
        window.localStorage.removeItem(getStorageKey(scopeId));
    }
    catch {
        // Ignore storage access errors
    }
}
/**
 * Evict only the in-memory workspace cache entry on sign-out so the previous
 * user's cached state cannot remain in memory after logout.
 */
export function clearInMemoryWorkspaceCache(scopeId) {
    if (!scopeId)
        return;
    scopeCache.delete(scopeId);
}
function mergeSavedState(raw) {
    if (!raw || typeof raw !== 'object')
        return emptyWorkspaceState;
    const parsed = raw;
    const courses = Array.isArray(parsed.courses) ? parsed.courses : [];
    const rawContents = parsed.courseContents && typeof parsed.courseContents === 'object'
        ? parsed.courseContents
        : {};
    const courseContents = {};
    for (const course of courses) {
        const existing = rawContents[course.id];
        courseContents[course.id] = existing
            ? {
                documents: Array.isArray(existing.documents) ? existing.documents : [],
                lessons: Array.isArray(existing.lessons) ? existing.lessons : [],
                completedLessonIndices: Array.isArray(existing.completedLessonIndices)
                    ? existing.completedLessonIndices
                    : [],
                tutorConversations: Array.isArray(existing.tutorConversations)
                    ? existing.tutorConversations
                    : [],
                activeConversationId: typeof existing.activeConversationId === 'string'
                    ? existing.activeConversationId
                    : '',
            }
            : createEmptyCourseContent();
    }
    const rawSessions = parsed.documentSessions && typeof parsed.documentSessions === 'object'
        ? parsed.documentSessions
        : {};
    const documentSessions = {};
    for (const [docKey, rawSession] of Object.entries(rawSessions)) {
        if (!rawSession || typeof rawSession !== 'object')
            continue;
        documentSessions[docKey] = {
            activeTab: rawSession.activeTab === 'notes' ? 'notes' : 'original',
            notesStatus: rawSession.notesStatus === 'generated' ? 'generated' : 'idle',
            messages: Array.isArray(rawSession.messages) ? rawSession.messages : [],
            lastActivity: typeof rawSession.lastActivity === 'string' ? rawSession.lastActivity : '',
        };
    }
    return {
        courses,
        courseContents,
        documentSessions,
        activeDocumentId: typeof parsed.activeDocumentId === 'string' ? parsed.activeDocumentId : '',
        quizzes: Array.isArray(parsed.quizzes) ? parsed.quizzes : [],
        quizAttempts: Array.isArray(parsed.quizAttempts) ? parsed.quizAttempts : [],
        flashcardDecks: Array.isArray(parsed.flashcardDecks) ? parsed.flashcardDecks : [],
        flashcardSessions: Array.isArray(parsed.flashcardSessions) ? parsed.flashcardSessions : [],
        generalConversations: Array.isArray(parsed.generalConversations)
            ? parsed.generalConversations
            : [],
        activeGeneralConversationId: typeof parsed.activeGeneralConversationId === 'string'
            ? parsed.activeGeneralConversationId
            : '',
        profile: parsed.profile && typeof parsed.profile === 'object'
            ? { ...defaultProfile, ...parsed.profile }
            : defaultProfile,
        preferences: parsed.preferences && typeof parsed.preferences === 'object'
            ? {
                ...defaultPreferences,
                ...parsed.preferences,
                notifications: {
                    ...defaultPreferences.notifications,
                    ...(parsed.preferences.notifications ?? {}),
                },
            }
            : defaultPreferences,
        theme: parsed.theme === 'dark' ? 'dark' : 'light',
        focusedReading: Boolean(parsed.focusedReading),
        notesFontSize: typeof parsed.notesFontSize === 'number'
            ? Math.min(20, Math.max(12, parsed.notesFontSize))
            : 14,
    };
}
const scopeCache = new Map();
const scopeListeners = new Map();
let legacyCleared = false;
let themeTransitionTimer;
function getListenersForScope(scopeId) {
    let listeners = scopeListeners.get(scopeId);
    if (!listeners) {
        listeners = new Set();
        scopeListeners.set(scopeId, listeners);
    }
    return listeners;
}
function clearLegacySharedStorageOnce() {
    if (legacyCleared || typeof window === 'undefined')
        return;
    legacyCleared = true;
    try {
        window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    }
    catch {
        // Ignore storage access errors
    }
}
function triggerSmoothThemeTransition() {
    if (typeof window === 'undefined')
        return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches)
        return;
    const root = document.documentElement;
    root.classList.add('theme-transitioning');
    if (themeTransitionTimer !== undefined) {
        window.clearTimeout(themeTransitionTimer);
    }
    themeTransitionTimer = window.setTimeout(() => {
        root.classList.remove('theme-transitioning');
        themeTransitionTimer = undefined;
    }, 360);
}
function getSnapshotForScope(scopeId) {
    if (typeof window === 'undefined')
        return emptyWorkspaceState;
    clearLegacySharedStorageOnce();
    if (!scopeCache.has(scopeId)) {
        let loaded = emptyWorkspaceState;
        try {
            const saved = window.localStorage.getItem(getStorageKey(scopeId));
            if (saved) {
                loaded = mergeSavedState(JSON.parse(saved));
            }
        }
        catch {
            loaded = emptyWorkspaceState;
        }
        scopeCache.set(scopeId, loaded);
    }
    return scopeCache.get(scopeId);
}
function getServerSnapshot() {
    return emptyWorkspaceState;
}
function writeStoreForScope(scopeId, updater) {
    const prev = getSnapshotForScope(scopeId);
    const next = updater(prev);
    if (next === prev)
        return;
    scopeCache.set(scopeId, next);
    try {
        window.localStorage.setItem(getStorageKey(scopeId), JSON.stringify(next));
    }
    catch {
        // Ignore storage quota / privacy mode failures
    }
    for (const listener of getListenersForScope(scopeId)) {
        listener();
    }
}
function subscribeToScope(scopeId, listener) {
    const listeners = getListenersForScope(scopeId);
    listeners.add(listener);
    if (typeof window === 'undefined') {
        return () => {
            listeners.delete(listener);
        };
    }
    const targetKey = getStorageKey(scopeId);
    function onStorage(event) {
        if (event.key !== targetKey)
            return;
        try {
            const parsed = event.newValue ? mergeSavedState(JSON.parse(event.newValue)) : emptyWorkspaceState;
            scopeCache.set(scopeId, parsed);
        }
        catch {
            scopeCache.set(scopeId, emptyWorkspaceState);
        }
        listener();
    }
    window.addEventListener('storage', onStorage);
    return () => {
        listeners.delete(listener);
        window.removeEventListener('storage', onStorage);
    };
}
function subscribeHydrated() {
    return () => { };
}
function makeUniqueSlug(name, existingIds) {
    const base = name
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'course';
    let slug = base;
    let counter = 2;
    while (existingIds.has(slug)) {
        slug = `${base}-${counter}`;
        counter += 1;
    }
    return slug;
}
function ScopedAppStateProvider({ scopeId, children }) {
    const subscribe = useCallback((listener) => subscribeToScope(scopeId, listener), [scopeId]);
    const getSnapshot = useCallback(() => getSnapshotForScope(scopeId), [scopeId]);
    const writeStore = useCallback((updater) => writeStoreForScope(scopeId, updater), [scopeId]);
    const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
    const hydrated = useSyncExternalStore(subscribeHydrated, () => true, () => false);
    const [searchSyncSeq, setSearchSyncSeq] = useState(0);
    const bumpSearchSync = useCallback(() => setSearchSyncSeq((prev) => prev + 1), []);
    useEffect(() => {
        document.documentElement.dataset.theme = state.theme;
        document.documentElement.classList.toggle('dark', state.theme === 'dark');
        document.documentElement.style.colorScheme = state.theme;
    }, [state.theme]);
    const getCourseContent = useCallback((courseId) => {
        if (!state.courses.some((course) => course.id === courseId))
            return undefined;
        return state.courseContents[courseId];
    }, [state.courses, state.courseContents]);
    const createCourse = useCallback((input) => {
        const name = input.name.trim();
        const description = input.description.trim() || 'Course study workspace.';
        const existingIds = new Set(getSnapshot().courses.map((course) => course.id));
        const id = makeUniqueSlug(name, existingIds);
        const newCourse = {
            id,
            name,
            description,
            documents: 0,
            last: 'Just now',
            category: 'General',
            icon: 'layers',
        };
        writeStore((prev) => ({
            ...prev,
            courses: [...prev.courses, newCourse],
            courseContents: {
                ...prev.courseContents,
                [id]: createEmptyCourseContent(),
            },
        }));
        return newCourse;
    }, [getSnapshot, writeStore]);
    const addDocument = useCallback((courseId, doc) => {
        const docId = doc.id ?? `${courseId}-doc-${Date.now()}`;
        writeStore((prev) => {
            const content = prev.courseContents[courseId];
            if (!content)
                return prev;
            const nextDocs = [
                {
                    ...doc,
                    lastOpened: doc.lastOpened ?? 'Not opened yet',
                    id: docId,
                },
                ...content.documents,
            ];
            return {
                ...prev,
                courses: prev.courses.map((course) => course.id === courseId
                    ? { ...course, documents: nextDocs.length, last: 'Just now' }
                    : course),
                courseContents: {
                    ...prev.courseContents,
                    [courseId]: {
                        ...content,
                        documents: nextDocs,
                    },
                },
            };
        });
    }, [writeStore]);
    const setFocusedReading = useCallback((nextVal) => {
        writeStore((prev) => ({
            ...prev,
            focusedReading: typeof nextVal === 'function' ? nextVal(prev.focusedReading) : Boolean(nextVal),
        }));
    }, [writeStore]);
    const setNotesFontSize = useCallback((size) => {
        const clamped = Math.min(20, Math.max(12, Number(size) || 14));
        writeStore((prev) => ({ ...prev, notesFontSize: clamped }));
    }, [writeStore]);
    const renameDocument = useCallback((courseId, docId, newName) => {
        const trimmed = newName.trim();
        if (!trimmed)
            return;
        writeStore((prev) => {
            const content = prev.courseContents[courseId];
            if (!content)
                return prev;
            return {
                ...prev,
                courseContents: {
                    ...prev.courseContents,
                    [courseId]: {
                        ...content,
                        documents: content.documents.map((doc) => doc.id === docId ? { ...doc, name: trimmed } : doc),
                    },
                },
            };
        });
    }, [writeStore]);
    const syncBackendDocumentTitle = useCallback((backendDocId, newTitle) => {
        const trimmed = typeof newTitle === 'string' ? newTitle.trim() : '';
        if (!trimmed || !backendDocId)
            return;
        writeStore((prev) => {
            const nextContents = {};
            for (const [cId, content] of Object.entries(prev.courseContents)) {
                nextContents[cId] = {
                    ...content,
                    documents: (content.documents ?? []).map((doc) => doc.id === backendDocId || doc.backendDocumentId === backendDocId
                        ? { ...doc, name: trimmed }
                        : doc),
                };
            }
            return { ...prev, courseContents: nextContents };
        });
    }, [writeStore]);
    const removeBackendDocumentLinks = useCallback((backendDocId) => {
        if (!backendDocId)
            return;
        writeStore((prev) => {
            const nextContents = {};
            const docCountByCourse = {};
            for (const [cId, content] of Object.entries(prev.courseContents)) {
                const filtered = (content.documents ?? []).filter((doc) => doc.id !== backendDocId && doc.backendDocumentId !== backendDocId);
                docCountByCourse[cId] = filtered.length;
                nextContents[cId] = {
                    ...content,
                    documents: filtered,
                };
            }
            const restSessions = { ...(prev.documentSessions ?? {}) };
            delete restSessions[backendDocId];
            return {
                ...prev,
                courses: prev.courses.map((course) => docCountByCourse[course.id] !== undefined
                    ? { ...course, documents: docCountByCourse[course.id] }
                    : course),
                courseContents: nextContents,
                documentSessions: restSessions,
                activeDocumentId: prev.activeDocumentId === backendDocId ? '' : prev.activeDocumentId,
            };
        });
    }, [writeStore]);
    const markDocumentOpened = useCallback((courseId, docId) => {
        writeStore((prev) => {
            const content = prev.courseContents[courseId];
            if (!content)
                return prev;
            const target = content.documents.find((doc) => doc.id === docId);
            if (!target || target.lastOpened === 'Just now')
                return prev;
            return {
                ...prev,
                courseContents: {
                    ...prev.courseContents,
                    [courseId]: {
                        ...content,
                        documents: content.documents.map((doc) => doc.id === docId ? { ...doc, lastOpened: 'Just now' } : doc),
                    },
                },
            };
        });
    }, [writeStore]);
    const removeDocument = useCallback((courseId, docId) => {
        writeStore((prev) => {
            const content = prev.courseContents[courseId];
            if (!content)
                return prev;
            const nextDocs = content.documents.filter((doc) => doc.id !== docId);
            return {
                ...prev,
                courses: prev.courses.map((course) => course.id === courseId ? { ...course, documents: nextDocs.length } : course),
                flashcardDecks: prev.flashcardDecks.map((deck) => deck.documentId === docId || deck.cards.some((card) => card.documentId === docId)
                    ? {
                        ...deck,
                        documentId: deck.documentId === docId ? undefined : deck.documentId,
                        cards: deck.cards.map((card) => card.documentId === docId ? { ...card, documentId: undefined } : card),
                    }
                    : deck),
                quizzes: prev.quizzes.map((quiz) => quiz.documentId === docId || quiz.questions.some((q) => q.documentId === docId)
                    ? {
                        ...quiz,
                        documentId: quiz.documentId === docId ? undefined : quiz.documentId,
                        questions: quiz.questions.map((q) => q.documentId === docId ? { ...q, documentId: undefined } : q),
                    }
                    : quiz),
                courseContents: {
                    ...prev.courseContents,
                    [courseId]: {
                        ...content,
                        documents: nextDocs,
                        tutorConversations: content.tutorConversations.map((conv) => conv.documentId === docId ? { ...conv, documentId: undefined } : conv),
                    },
                },
            };
        });
    }, [writeStore]);
    const markLessonComplete = useCallback((courseId, lessonIndex) => {
        writeStore((prev) => {
            const content = prev.courseContents[courseId];
            if (!content || lessonIndex < 0 || lessonIndex >= content.lessons.length)
                return prev;
            const completed = content.completedLessonIndices.includes(lessonIndex)
                ? content.completedLessonIndices
                : [...content.completedLessonIndices, lessonIndex];
            const lessons = content.lessons.map((lesson, idx) => idx === lessonIndex ? { ...lesson, status: 'Completed' } : lesson);
            return {
                ...prev,
                courses: prev.courses.map((course) => course.id === courseId ? { ...course, last: 'Just now' } : course),
                courseContents: {
                    ...prev.courseContents,
                    [courseId]: {
                        ...content,
                        lessons,
                        completedLessonIndices: completed,
                    },
                },
            };
        });
    }, [writeStore]);
    const createQuiz = useCallback((input) => {
        const nextQuiz = {
            ...input,
            id: `quiz-${input.courseId}-${Date.now()}`,
            createdAt: getLocalIsoDate(),
        };
        writeStore((prev) => ({
            ...prev,
            quizzes: [nextQuiz, ...prev.quizzes],
        }));
        return nextQuiz;
    }, [writeStore]);
    const submitQuizAttempt = useCallback((input) => {
        const total = input.questions.length;
        let correctCount = 0;
        let incorrectCount = 0;
        let unansweredCount = 0;
        for (const question of input.questions) {
            const chosen = input.answers[question.id];
            if (chosen === undefined || chosen === null) {
                unansweredCount += 1;
            }
            else if (chosen === question.answer) {
                correctCount += 1;
            }
            else {
                incorrectCount += 1;
            }
        }
        const score = total > 0 ? Math.round((correctCount / total) * 100) : 0;
        const previousForQuiz = getSnapshot().quizAttempts.filter((a) => a.quizId === input.quizId).length;
        const nextAttempt = {
            id: `${input.quizId}-attempt-${Date.now()}`,
            quizId: input.quizId,
            courseId: input.courseId,
            title: input.title,
            date: getLocalIsoDate(),
            score,
            correctCount,
            incorrectCount,
            unansweredCount,
            totalQuestions: total,
            timeTakenSeconds: Math.max(1, input.timeTakenSeconds),
            attemptNumber: previousForQuiz + 1,
            answers: input.answers,
        };
        writeStore((prev) => ({
            ...prev,
            quizAttempts: [nextAttempt, ...prev.quizAttempts],
        }));
        return nextAttempt;
    }, [getSnapshot, writeStore]);
    const createFlashcardDeck = useCallback((input) => {
        const ts = Date.now();
        const nextDeck = {
            ...input,
            id: `deck-${input.courseId}-${ts}`,
            createdAt: getLocalIsoDate(ts),
        };
        writeStore((prev) => ({
            ...prev,
            flashcardDecks: [nextDeck, ...prev.flashcardDecks],
        }));
        return nextDeck;
    }, [writeStore]);
    const updateFlashcardDeck = useCallback((deckId, patch) => {
        writeStore((prev) => ({
            ...prev,
            flashcardDecks: prev.flashcardDecks.map((deck) => deck.id === deckId
                ? {
                    ...deck,
                    title: patch.title !== undefined ? patch.title.trim() || deck.title : deck.title,
                    description: patch.description !== undefined ? patch.description.trim() : deck.description,
                    topic: patch.topic !== undefined ? patch.topic.trim() || deck.topic : deck.topic,
                    documentId: 'documentId' in patch ? patch.documentId || undefined : deck.documentId,
                }
                : deck),
        }));
    }, [writeStore]);
    const deleteFlashcardDeck = useCallback((deckId) => {
        writeStore((prev) => ({
            ...prev,
            flashcardDecks: prev.flashcardDecks.filter((deck) => deck.id !== deckId),
            flashcardSessions: prev.flashcardSessions.filter((session) => session.deckId !== deckId),
        }));
    }, [writeStore]);
    const addFlashcardCard = useCallback((deckId, card) => {
        const q = card.q.trim();
        const a = card.a.trim();
        if (!q || !a)
            return;
        writeStore((prev) => ({
            ...prev,
            flashcardDecks: prev.flashcardDecks.map((deck) => {
                if (deck.id !== deckId)
                    return deck;
                const nextCard = {
                    id: `${deckId}-c-${Date.now()}`,
                    q,
                    a,
                    explanation: card.explanation?.trim() || undefined,
                    topic: card.topic?.trim() || deck.topic,
                    documentId: card.documentId ?? deck.documentId,
                    reviewCount: 0,
                    masteryStatus: 'New',
                };
                return {
                    ...deck,
                    cards: [...deck.cards, nextCard],
                };
            }),
        }));
    }, [writeStore]);
    const updateFlashcardCard = useCallback((deckId, cardId, patch) => {
        writeStore((prev) => ({
            ...prev,
            flashcardDecks: prev.flashcardDecks.map((deck) => deck.id === deckId
                ? {
                    ...deck,
                    cards: deck.cards.map((card) => card.id === cardId
                        ? {
                            ...card,
                            q: patch.q !== undefined ? patch.q.trim() || card.q : card.q,
                            a: patch.a !== undefined ? patch.a.trim() || card.a : card.a,
                            explanation: patch.explanation !== undefined
                                ? patch.explanation.trim() || undefined
                                : card.explanation,
                            topic: patch.topic !== undefined
                                ? patch.topic.trim() || card.topic
                                : card.topic,
                        }
                        : card),
                }
                : deck),
        }));
    }, [writeStore]);
    const deleteFlashcardCard = useCallback((deckId, cardId) => {
        writeStore((prev) => ({
            ...prev,
            flashcardDecks: prev.flashcardDecks.map((deck) => deck.id === deckId
                ? { ...deck, cards: deck.cards.filter((card) => card.id !== cardId) }
                : deck),
        }));
    }, [writeStore]);
    const rateFlashcardCard = useCallback((deckId, cardId, rating) => {
        let updatedCard;
        const todayLabel = getLocalIsoDate();
        writeStore((prev) => ({
            ...prev,
            flashcardDecks: prev.flashcardDecks.map((deck) => {
                if (deck.id !== deckId)
                    return deck;
                return {
                    ...deck,
                    lastStudiedAt: todayLabel,
                    cards: deck.cards.map((card) => {
                        if (card.id !== cardId)
                            return card;
                        updatedCard = {
                            ...card,
                            lastReviewedLabel: todayLabel,
                            reviewCount: (card.reviewCount ?? 0) + 1,
                            lastRating: rating,
                            masteryStatus: rating === 'mastered' ? 'Mastered' : 'Needs Review',
                        };
                        return updatedCard;
                    }),
                };
            }),
        }));
        return updatedCard;
    }, [writeStore]);
    const recordFlashcardSession = useCallback((summary) => {
        const todayLabel = getLocalIsoDate();
        const nextSession = {
            ...summary,
            id: `fsess-${summary.deckId}-${Date.now()}`,
            studiedAt: todayLabel,
        };
        writeStore((prev) => ({
            ...prev,
            flashcardDecks: prev.flashcardDecks.map((deck) => deck.id === summary.deckId ? { ...deck, lastStudiedAt: todayLabel } : deck),
            flashcardSessions: [nextSession, ...prev.flashcardSessions],
        }));
        return nextSession;
    }, [writeStore]);
    const selectTutorConversation = useCallback((scopeCourseId, conversationId) => {
        writeStore((prev) => {
            if (scopeCourseId === 'general') {
                return {
                    ...prev,
                    activeGeneralConversationId: conversationId,
                };
            }
            const content = prev.courseContents[scopeCourseId];
            if (!content)
                return prev;
            return {
                ...prev,
                courseContents: {
                    ...prev.courseContents,
                    [scopeCourseId]: {
                        ...content,
                        activeConversationId: conversationId,
                    },
                },
            };
        });
    }, [writeStore]);
    const createTutorConversation = useCallback((scopeCourseId, options) => {
        const newId = `${scopeCourseId}-conv-${Date.now()}`;
        writeStore((prev) => {
            if (scopeCourseId === 'general') {
                const newConv = {
                    id: newId,
                    title: options?.title?.trim() || `Study conversation (${prev.generalConversations.length + 1})`,
                    lastActivity: getLocalIsoDate(),
                    messages: [],
                };
                return {
                    ...prev,
                    generalConversations: [newConv, ...prev.generalConversations],
                    activeGeneralConversationId: newId,
                };
            }
            const content = prev.courseContents[scopeCourseId];
            if (!content)
                return prev;
            const courseName = prev.courses.find((course) => course.id === scopeCourseId)?.name ?? 'Course';
            const targetDoc = options?.documentId
                ? content.documents.find((doc) => doc.id === options.documentId)
                : undefined;
            const defaultTitle = targetDoc
                ? targetDoc.name.replace(/\.[^.]+$/, '')
                : `${courseName} chat (${content.tutorConversations.length + 1})`;
            const newConv = {
                id: newId,
                title: options?.title?.trim() || defaultTitle,
                courseId: scopeCourseId,
                documentId: targetDoc?.id,
                lastActivity: getLocalIsoDate(),
                messages: [],
            };
            return {
                ...prev,
                courseContents: {
                    ...prev.courseContents,
                    [scopeCourseId]: {
                        ...content,
                        activeConversationId: newId,
                        tutorConversations: [newConv, ...content.tutorConversations],
                    },
                },
            };
        });
        return newId;
    }, [writeStore]);
    const renameTutorConversation = useCallback((scopeCourseId, conversationId, newTitle) => {
        const trimmed = newTitle.trim();
        if (!trimmed)
            return;
        writeStore((prev) => {
            if (scopeCourseId === 'general') {
                return {
                    ...prev,
                    generalConversations: prev.generalConversations.map((conv) => conv.id === conversationId ? { ...conv, title: trimmed } : conv),
                };
            }
            const content = prev.courseContents[scopeCourseId];
            if (!content)
                return prev;
            return {
                ...prev,
                courseContents: {
                    ...prev.courseContents,
                    [scopeCourseId]: {
                        ...content,
                        tutorConversations: content.tutorConversations.map((conv) => conv.id === conversationId ? { ...conv, title: trimmed } : conv),
                    },
                },
            };
        });
    }, [writeStore]);
    const deleteTutorConversation = useCallback((scopeCourseId, conversationId) => {
        writeStore((prev) => {
            if (scopeCourseId === 'general') {
                const nextList = prev.generalConversations.filter((conv) => conv.id !== conversationId);
                return {
                    ...prev,
                    generalConversations: nextList,
                    activeGeneralConversationId: prev.activeGeneralConversationId === conversationId
                        ? nextList[0]?.id ?? ''
                        : prev.activeGeneralConversationId,
                };
            }
            const content = prev.courseContents[scopeCourseId];
            if (!content)
                return prev;
            const nextList = content.tutorConversations.filter((conv) => conv.id !== conversationId);
            return {
                ...prev,
                courseContents: {
                    ...prev.courseContents,
                    [scopeCourseId]: {
                        ...content,
                        tutorConversations: nextList,
                        activeConversationId: content.activeConversationId === conversationId
                            ? nextList[0]?.id ?? ''
                            : content.activeConversationId,
                    },
                },
            };
        });
    }, [writeStore]);
    const setTutorConversationContext = useCallback((scopeCourseId, conversationId, documentId) => {
        writeStore((prev) => {
            if (scopeCourseId === 'general')
                return prev;
            const content = prev.courseContents[scopeCourseId];
            if (!content)
                return prev;
            return {
                ...prev,
                courseContents: {
                    ...prev.courseContents,
                    [scopeCourseId]: {
                        ...content,
                        tutorConversations: content.tutorConversations.map((conv) => conv.id === conversationId
                            ? {
                                ...conv,
                                documentId,
                            }
                            : conv),
                    },
                },
            };
        });
    }, [writeStore]);
    const appendTutorMessage = useCallback((scopeCourseId, conversationId, message) => {
        const msgId = `${conversationId}-msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const fullMessage = { ...message, id: msgId };
        writeStore((prev) => {
            const todayLabel = getLocalIsoDate();
            const updateTitleIfFresh = (conv) => {
                const hadUserMsg = conv.messages.some((m) => m.role === 'user');
                const shouldRetitle = !hadUserMsg &&
                    message.role === 'user' &&
                    /^(Study conversation|.* chat \(\d+\))/i.test(conv.title);
                const nextTitle = shouldRetitle
                    ? message.text.slice(0, 42) + (message.text.length > 42 ? '…' : '')
                    : conv.title;
                return {
                    ...conv,
                    title: nextTitle,
                    lastActivity: todayLabel,
                    messages: [...conv.messages, fullMessage],
                };
            };
            if (scopeCourseId === 'general') {
                return {
                    ...prev,
                    generalConversations: prev.generalConversations.map((conv) => conv.id === conversationId ? updateTitleIfFresh(conv) : conv),
                };
            }
            const content = prev.courseContents[scopeCourseId];
            if (!content)
                return prev;
            return {
                ...prev,
                courseContents: {
                    ...prev.courseContents,
                    [scopeCourseId]: {
                        ...content,
                        tutorConversations: content.tutorConversations.map((conv) => conv.id === conversationId ? updateTitleIfFresh(conv) : conv),
                    },
                },
            };
        });
    }, [writeStore]);
    const appendDocumentSessionMessage = useCallback((sessionKey, message) => {
        if (!sessionKey || !message)
            return;
        writeStore((prev) => {
            const current = prev.documentSessions?.[sessionKey] ?? createEmptyDocumentSession();
            const nextId = message.id ?? `${sessionKey}-msg-${current.messages.length + 1}-${Date.now()}`;
            return {
                ...prev,
                documentSessions: {
                    ...(prev.documentSessions ?? {}),
                    [sessionKey]: {
                        ...current,
                        lastActivity: getLocalIsoDate(),
                        messages: [...current.messages, { ...message, id: nextId }],
                    },
                },
            };
        });
    }, [writeStore]);
    const clearDocumentSessionMessages = useCallback((sessionKey) => {
        if (!sessionKey)
            return;
        writeStore((prev) => {
            const current = prev.documentSessions?.[sessionKey] ?? createEmptyDocumentSession();
            return {
                ...prev,
                documentSessions: {
                    ...(prev.documentSessions ?? {}),
                    [sessionKey]: {
                        ...current,
                        messages: [],
                    },
                },
            };
        });
    }, [writeStore]);
    const setDocumentSessionTab = useCallback((sessionKey, tab) => {
        if (!sessionKey)
            return;
        const normalizedTab = tab === 'notes' ? 'notes' : 'original';
        writeStore((prev) => {
            const current = prev.documentSessions?.[sessionKey] ?? createEmptyDocumentSession();
            if (current.activeTab === normalizedTab)
                return prev;
            return {
                ...prev,
                documentSessions: {
                    ...(prev.documentSessions ?? {}),
                    [sessionKey]: {
                        ...current,
                        activeTab: normalizedTab,
                        lastActivity: getLocalIsoDate(),
                    },
                },
            };
        });
    }, [writeStore]);
    const setDocumentSessionNotesStatus = useCallback((sessionKey, nextStatus) => {
        if (!sessionKey)
            return;
        const normalized = nextStatus === 'generated' ? 'generated' : 'idle';
        writeStore((prev) => {
            const current = prev.documentSessions?.[sessionKey] ?? createEmptyDocumentSession();
            return {
                ...prev,
                documentSessions: {
                    ...(prev.documentSessions ?? {}),
                    [sessionKey]: {
                        ...current,
                        notesStatus: normalized,
                        lastActivity: getLocalIsoDate(),
                    },
                },
            };
        });
    }, [writeStore]);
    const setActiveDocumentId = useCallback((docId) => {
        const nextId = typeof docId === 'string' ? docId : '';
        writeStore((prev) => {
            if (prev.activeDocumentId === nextId)
                return prev;
            return { ...prev, activeDocumentId: nextId };
        });
    }, [writeStore]);
    const updateProfile = useCallback((input) => {
        writeStore((prev) => ({
            ...prev,
            profile: {
                ...prev.profile,
                name: input.name.trim(),
                email: input.email.trim(),
            },
        }));
    }, [writeStore]);
    const updatePreferences = useCallback((input) => {
        writeStore((prev) => ({
            ...prev,
            preferences: {
                ...prev.preferences,
                ...input,
                notifications: input.notifications
                    ? { ...prev.preferences.notifications, ...input.notifications }
                    : prev.preferences.notifications,
            },
        }));
    }, [writeStore]);
    const setTheme = useCallback((theme) => {
        triggerSmoothThemeTransition();
        writeStore((prev) => ({ ...prev, theme }));
    }, [writeStore]);
    const toggleTheme = useCallback(() => {
        triggerSmoothThemeTransition();
        writeStore((prev) => ({
            ...prev,
            theme: prev.theme === 'dark' ? 'light' : 'dark',
        }));
    }, [writeStore]);
    const value = useMemo(() => ({
        ...state,
        hydrated,
        searchSyncSeq,
        bumpSearchSync,
        getCourseContent,
        createCourse,
        addDocument,
        renameDocument,
        syncBackendDocumentTitle,
        removeBackendDocumentLinks,
        markDocumentOpened,
        removeDocument,
        setFocusedReading,
        setNotesFontSize,
        markLessonComplete,
        createQuiz,
        submitQuizAttempt,
        createFlashcardDeck,
        updateFlashcardDeck,
        deleteFlashcardDeck,
        addFlashcardCard,
        updateFlashcardCard,
        deleteFlashcardCard,
        rateFlashcardCard,
        recordFlashcardSession,
        selectTutorConversation,
        createTutorConversation,
        renameTutorConversation,
        deleteTutorConversation,
        setTutorConversationContext,
        appendTutorMessage,
        appendDocumentSessionMessage,
        clearDocumentSessionMessages,
        setDocumentSessionTab,
        setDocumentSessionNotesStatus,
        setActiveDocumentId,
        updateProfile,
        updatePreferences,
        setTheme,
        toggleTheme,
    }), [
        state,
        hydrated,
        searchSyncSeq,
        bumpSearchSync,
        getCourseContent,
        createCourse,
        addDocument,
        renameDocument,
        syncBackendDocumentTitle,
        removeBackendDocumentLinks,
        markDocumentOpened,
        removeDocument,
        setFocusedReading,
        setNotesFontSize,
        markLessonComplete,
        createQuiz,
        submitQuizAttempt,
        createFlashcardDeck,
        updateFlashcardDeck,
        deleteFlashcardDeck,
        addFlashcardCard,
        updateFlashcardCard,
        deleteFlashcardCard,
        rateFlashcardCard,
        recordFlashcardSession,
        selectTutorConversation,
        createTutorConversation,
        renameTutorConversation,
        deleteTutorConversation,
        setTutorConversationContext,
        appendTutorMessage,
        appendDocumentSessionMessage,
        clearDocumentSessionMessages,
        setDocumentSessionTab,
        setDocumentSessionNotesStatus,
        setActiveDocumentId,
        updateProfile,
        updatePreferences,
        setTheme,
        toggleTheme,
    ]);
    return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}
/**
 * Scope workspace persistence by authenticated user ID (`user.id`) so multiple
 * users sharing one PC or browser never see another user's sessions, notes,
 * or MissT Tutor chat history.
 */
export function AppStateProvider({ children }) {
    const { user, status } = useAuth();
    const scopeId = status === 'authenticated' && user?.id ? user.id : 'guest';
    return (
        <ScopedAppStateProvider key={scopeId} scopeId={scopeId}>
            {children}
        </ScopedAppStateProvider>
    );
}
export function useAppState() {
    const ctx = useContext(AppStateContext);
    if (!ctx) {
        throw new Error('useAppState must be used within AppStateProvider');
    }
    return ctx;
}
