import { isFlashcardDue } from './defaults';
export function makeTopicId(courseId, topicName) {
    const slug = topicName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return `${courseId}--${slug || 'topic'}`;
}
function summarizeAttemptCounts(attempt, quizzesById) {
    const questions = quizzesById[attempt.quizId]?.questions ?? [];
    if (questions.length > 0 && attempt.answers) {
        let correct = 0;
        let incorrect = 0;
        let unanswered = 0;
        for (const q of questions) {
            const chosen = attempt.answers[q.id];
            if (chosen === undefined || chosen === null) {
                unanswered += 1;
            }
            else if (chosen === q.answer) {
                correct += 1;
            }
            else {
                incorrect += 1;
            }
        }
        return {
            correctCount: correct,
            incorrectCount: incorrect,
            unansweredCount: unanswered,
            totalQuestions: questions.length,
        };
    }
    return {
        correctCount: attempt.correctCount,
        incorrectCount: attempt.incorrectCount,
        unansweredCount: attempt.unansweredCount,
        totalQuestions: attempt.totalQuestions,
    };
}
export function calculateLearningOverview(state) {
    const courses = state.courses;
    const attempts = state.quizAttempts;
    const quizzesById = Object.fromEntries(state.quizzes.map((q) => [q.id, q]));
    let totalQuestionsEvaluated = 0;
    let totalCorrectAnswers = 0;
    let totalIncorrectAnswers = 0;
    let totalUnansweredQuestions = 0;
    for (const attempt of attempts) {
        const counts = summarizeAttemptCounts(attempt, quizzesById);
        totalQuestionsEvaluated += counts.totalQuestions;
        totalCorrectAnswers += counts.correctCount;
        totalIncorrectAnswers += counts.incorrectCount;
        totalUnansweredQuestions += counts.unansweredCount;
    }
    const averageQuizAccuracy = attempts.length > 0
        ? totalQuestionsEvaluated > 0
            ? Math.round((totalCorrectAnswers / totalQuestionsEvaluated) * 100)
            : Math.round(attempts.reduce((sum, item) => sum + item.score, 0) / attempts.length)
        : null;
    const bestQuizScore = attempts.length > 0 ? Math.max(...attempts.map((a) => a.score)) : null;
    const allCards = state.flashcardDecks.flatMap((deck) => deck.cards);
    const totalFlashcardsCount = allCards.length;
    const totalFlashcardsReviewed = allCards.reduce((sum, card) => sum + (card.reviewCount ?? 0), 0);
    const masteredFlashcardsCount = allCards.filter((card) => card.masteryStatus === 'Mastered').length;
    const needsReviewFlashcardsCount = allCards.filter((card) => card.masteryStatus === 'Needs Review').length;
    const dueFlashcardsCount = allCards.filter((card) => isFlashcardDue(card)).length;
    const flashcardMasteryPercent = totalFlashcardsCount > 0
        ? Math.round((masteredFlashcardsCount / totalFlashcardsCount) * 100)
        : 0;
    const totalDocumentsCount = courses.reduce((sum, c) => sum + (state.courseContents[c.id]?.documents.length ?? c.documents), 0);
    return {
        totalQuizzesAttempted: attempts.length,
        averageQuizAccuracy,
        bestQuizScore,
        totalQuestionsEvaluated,
        totalCorrectAnswers,
        totalIncorrectAnswers,
        totalUnansweredQuestions,
        totalFlashcardsCount,
        totalFlashcardsReviewed,
        masteredFlashcardsCount,
        needsReviewFlashcardsCount,
        dueFlashcardsCount,
        flashcardMasteryPercent,
        totalCoursesCount: courses.length,
        totalDocumentsCount,
        hasAnyActivity: attempts.length > 0 ||
            state.flashcardSessions.length > 0 ||
            totalFlashcardsReviewed > 0,
    };
}
export function calculateQuizPerformance(state) {
    const coursesById = Object.fromEntries(state.courses.map((c) => [c.id, c]));
    const quizzesById = Object.fromEntries(state.quizzes.map((q) => [q.id, q]));
    const chronological = state.quizAttempts.slice().reverse();
    const points = chronological.map((attempt) => {
        const parentQuiz = quizzesById[attempt.quizId];
        const courseId = attempt.courseId || parentQuiz?.courseId || '';
        const courseName = coursesById[courseId]?.name ?? 'Course';
        const counts = summarizeAttemptCounts(attempt, quizzesById);
        const accurateScore = counts.totalQuestions > 0
            ? Math.round((counts.correctCount / counts.totalQuestions) * 100)
            : attempt.score;
        return {
            id: attempt.id,
            quizId: attempt.quizId,
            courseId,
            courseName,
            title: attempt.title,
            date: attempt.date,
            score: accurateScore,
            correctCount: counts.correctCount,
            incorrectCount: counts.incorrectCount,
            unansweredCount: counts.unansweredCount,
            totalQuestions: counts.totalQuestions,
        };
    });
    const courseSummaries = state.courses.map((course) => {
        const coursePoints = points.filter((p) => p.courseId === course.id);
        const courseCards = state.flashcardDecks
            .filter((d) => d.courseId === course.id)
            .flatMap((d) => d.cards);
        const masteredFlashcardCount = courseCards.filter((c) => c.masteryStatus === 'Mastered').length;
        return {
            courseId: course.id,
            courseName: course.name,
            attemptCount: coursePoints.length,
            averageScore: coursePoints.length > 0
                ? Math.round(coursePoints.reduce((sum, item) => sum + item.score, 0) / coursePoints.length)
                : null,
            bestScore: coursePoints.length > 0 ? Math.max(...coursePoints.map((item) => item.score)) : null,
            flashcardCount: courseCards.length,
            masteredFlashcardCount,
        };
    });
    let trendDirection = 'insufficient';
    let trendSummary = 'Complete at least 2 quizzes to compute a score trend.';
    if (points.length >= 2) {
        const first = points[0].score;
        const latest = points[points.length - 1].score;
        const delta = latest - first;
        if (delta > 3) {
            trendDirection = 'improving';
            trendSummary = `Up +${delta}% from earliest (${first}%) to latest (${latest}%).`;
        }
        else if (delta < -3) {
            trendDirection = 'declining';
            trendSummary = `Down ${delta}% from earliest (${first}%) to latest (${latest}%).`;
        }
        else {
            trendDirection = 'steady';
            trendSummary = `Steady around ${latest}% across ${points.length} attempts.`;
        }
    }
    else if (points.length === 1) {
        trendSummary = `1 attempt recorded (${points[0].score}%).`;
    }
    return {
        points,
        courseSummaries,
        trendDirection,
        trendSummary,
    };
}
export function calculateTopicMastery(state) {
    const coursesById = Object.fromEntries(state.courses.map((c) => [c.id, c]));
    const quizzesById = Object.fromEntries(state.quizzes.map((q) => [q.id, q]));
    const accMap = new Map();
    const ensureTopic = (courseId, rawTopic) => {
        const course = coursesById[courseId];
        if (!course)
            return null;
        const topicName = (rawTopic ?? '').trim() || 'General';
        const topicId = makeTopicId(courseId, topicName);
        const existing = accMap.get(topicId);
        if (existing)
            return existing;
        const created = {
            topicId,
            topicName,
            courseId,
            courseName: course.name,
            questionsAnswered: 0,
            unansweredQuestions: 0,
            totalQuestionsInAttempts: 0,
            correctAnswers: 0,
            incorrectAnswers: 0,
            history: [],
            incorrectQuestions: [],
            cards: new Map(),
            decks: new Map(),
            quizzes: new Map(),
            documentIds: new Set(),
            lastStudiedDate: null,
            latestAttemptSummary: null,
        };
        accMap.set(topicId, created);
        return created;
    };
    for (const quiz of state.quizzes) {
        for (const q of quiz.questions) {
            const acc = ensureTopic(quiz.courseId, q.topic ?? quiz.topic);
            if (!acc)
                continue;
            acc.quizzes.set(quiz.id, quiz);
            if (q.documentId)
                acc.documentIds.add(q.documentId);
            if (quiz.documentId)
                acc.documentIds.add(quiz.documentId);
        }
    }
    for (const deck of state.flashcardDecks) {
        for (const card of deck.cards) {
            const acc = ensureTopic(deck.courseId, card.topic ?? deck.topic);
            if (!acc)
                continue;
            acc.cards.set(card.id, card);
            acc.decks.set(deck.id, deck);
            if (card.documentId)
                acc.documentIds.add(card.documentId);
            if (deck.documentId)
                acc.documentIds.add(deck.documentId);
            if (!acc.lastStudiedDate && card.lastReviewedLabel) {
                acc.lastStudiedDate = card.lastReviewedLabel;
            }
        }
    }
    for (const attempt of state.quizAttempts) {
        const parentQuiz = quizzesById[attempt.quizId];
        if (!parentQuiz || !attempt.answers)
            continue;
        const perAttemptTopics = new Map();
        for (const q of parentQuiz.questions) {
            const acc = ensureTopic(parentQuiz.courseId, q.topic ?? parentQuiz.topic);
            if (!acc)
                continue;
            let bucket = perAttemptTopics.get(acc.topicId);
            if (!bucket) {
                bucket = { acc, correct: 0, incorrect: 0, unanswered: 0 };
                perAttemptTopics.set(acc.topicId, bucket);
            }
            const chosen = attempt.answers[q.id];
            if (chosen === undefined || chosen === null) {
                bucket.unanswered += 1;
                acc.unansweredQuestions += 1;
                acc.totalQuestionsInAttempts += 1;
                acc.incorrectQuestions.push({
                    question: q,
                    chosenIndex: undefined,
                    attemptId: attempt.id,
                    attemptDate: attempt.date,
                    quizId: parentQuiz.id,
                    quizTitle: parentQuiz.title,
                });
            }
            else {
                acc.questionsAnswered += 1;
                acc.totalQuestionsInAttempts += 1;
                if (chosen === q.answer) {
                    bucket.correct += 1;
                    acc.correctAnswers += 1;
                }
                else {
                    bucket.incorrect += 1;
                    acc.incorrectAnswers += 1;
                    acc.incorrectQuestions.push({
                        question: q,
                        chosenIndex: chosen,
                        attemptId: attempt.id,
                        attemptDate: attempt.date,
                        quizId: parentQuiz.id,
                        quizTitle: parentQuiz.title,
                    });
                }
            }
        }
        for (const entry of perAttemptTopics.values()) {
            const totalInTopic = entry.correct + entry.incorrect + entry.unanswered;
            if (totalInTopic <= 0)
                continue;
            const accuracyPercent = Math.round((entry.correct / totalInTopic) * 100);
            entry.acc.history.push({
                attemptId: attempt.id,
                quizId: parentQuiz.id,
                quizTitle: parentQuiz.title,
                date: attempt.date,
                correctCount: entry.correct,
                incorrectCount: entry.incorrect,
                unansweredCount: entry.unanswered,
                totalQuestions: totalInTopic,
                accuracyPercent,
            });
            if (!entry.acc.lastStudiedDate || attempt.date === 'Just now') {
                entry.acc.lastStudiedDate = attempt.date;
            }
            if (!entry.acc.latestAttemptSummary) {
                entry.acc.latestAttemptSummary = `${accuracyPercent}% on ${attempt.date}`;
            }
        }
    }
    const records = [];
    for (const acc of accMap.values()) {
        const cards = Array.from(acc.cards.values());
        const relatedDecks = Array.from(acc.decks.values());
        const relatedQuizzes = Array.from(acc.quizzes.values());
        const courseDocs = state.courseContents[acc.courseId]?.documents ?? [];
        const relatedDocuments = Array.from(acc.documentIds)
            .map((docId) => courseDocs.find((d) => d.id === docId))
            .filter((doc) => Boolean(doc));
        const flashcardsTotal = cards.length;
        const flashcardsReviewedCount = cards.reduce((sum, c) => sum + (c.reviewCount ?? 0), 0);
        const flashcardsMasteredCount = cards.filter((c) => c.masteryStatus === 'Mastered').length;
        const flashcardsDueCount = cards.filter((c) => isFlashcardDue(c)).length;
        const flashcardsMasteryPercent = flashcardsTotal > 0 ? Math.round((flashcardsMasteredCount / flashcardsTotal) * 100) : null;
        const accuracyPercent = acc.totalQuestionsInAttempts > 0
            ? Math.round((acc.correctAnswers / acc.totalQuestionsInAttempts) * 100)
            : null;
        let confidenceStatus = 'Insufficient data';
        let classificationReason = '';
        if (acc.totalQuestionsInAttempts < 2) {
            confidenceStatus = 'Insufficient data';
            classificationReason =
                acc.totalQuestionsInAttempts === 0
                    ? 'No quiz questions evaluated for this topic yet.'
                    : 'Only 1 question evaluated. Answer at least 2 quiz questions to classify mastery.';
        }
        else if (accuracyPercent !== null && accuracyPercent >= 80) {
            confidenceStatus = 'Strong';
            classificationReason = `${accuracyPercent}% accuracy across ${acc.totalQuestionsInAttempts} evaluated questions (≥ 80%).`;
        }
        else if (accuracyPercent !== null && accuracyPercent >= 60) {
            confidenceStatus = 'Improving';
            classificationReason = `${accuracyPercent}% accuracy across ${acc.totalQuestionsInAttempts} evaluated questions (60%–79%).`;
        }
        else {
            confidenceStatus = 'Needs Attention';
            classificationReason = `${accuracyPercent ?? 0}% accuracy across ${acc.totalQuestionsInAttempts} evaluated questions (< 60%).`;
        }
        records.push({
            topicId: acc.topicId,
            topicName: acc.topicName,
            courseId: acc.courseId,
            courseName: acc.courseName,
            questionsAnswered: acc.questionsAnswered,
            unansweredQuestions: acc.unansweredQuestions,
            totalQuestionsInAttempts: acc.totalQuestionsInAttempts,
            correctAnswers: acc.correctAnswers,
            incorrectAnswers: acc.incorrectAnswers,
            accuracyPercent,
            flashcardsTotal,
            flashcardsReviewedCount,
            flashcardsMasteredCount,
            flashcardsDueCount,
            flashcardsMasteryPercent,
            latestPerformanceLabel: acc.latestAttemptSummary ?? 'No quiz attempts yet',
            lastStudiedDate: acc.lastStudiedDate,
            confidenceStatus,
            classificationReason,
            history: acc.history,
            incorrectQuestions: acc.incorrectQuestions,
            cards,
            relatedDecks,
            relatedQuizzes,
            relatedDocuments,
        });
    }
    const order = {
        'Needs Attention': 0,
        Improving: 1,
        'Insufficient data': 2,
        Strong: 3,
    };
    return records.sort((a, b) => {
        const diff = order[a.confidenceStatus] - order[b.confidenceStatus];
        if (diff !== 0)
            return diff;
        return (a.accuracyPercent ?? -1) - (b.accuracyPercent ?? -1);
    });
}
export function getTopicDetailById(state, topicId) {
    const decoded = decodeURIComponent(topicId);
    return calculateTopicMastery(state).find((item) => item.topicId === decoded);
}
