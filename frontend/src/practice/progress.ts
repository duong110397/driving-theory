/**
 * Practice progress, kept per user in localStorage. It is a convenience only: the page works
 * (with empty progress) when storage is unavailable, e.g. in a private window.
 */

export interface AnswerRecord {
  position: number
  correct: boolean
  /** When it was answered (epoch ms); missing on records saved before this was tracked. */
  at?: number
  /** Set on answers that come from a submitted exam rather than from practice (never stored). */
  fromExam?: boolean
}

export interface ChapterProgress {
  /** Keyed by question number. */
  answers: Record<number, AnswerRecord>
  /** Index of the question last viewed in this chapter, to resume there. */
  lastIndex: number
  /** When the chapter was last reset (epoch ms): exam answers from before then are ignored. */
  resetAt: number
}

export interface PracticeProgress {
  chapters: Record<number, ChapterProgress>
  lastChapter: number | null
}

export const EMPTY_PROGRESS: PracticeProgress = { chapters: {}, lastChapter: null }
export const EMPTY_CHAPTER: ChapterProgress = { answers: {}, lastIndex: 0, resetAt: 0 }

const storageKey = (userId: number) => `practice:v1:${userId}`

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseChapter(value: unknown): ChapterProgress | null {
  if (!isRecord(value) || !isRecord(value.answers)) return null
  const answers: Record<number, AnswerRecord> = {}
  for (const [number, record] of Object.entries(value.answers)) {
    if (isRecord(record) && typeof record.position === 'number' && typeof record.correct === 'boolean') {
      answers[Number(number)] = {
        position: record.position,
        correct: record.correct,
        ...(typeof record.at === 'number' ? { at: record.at } : {}),
      }
    }
  }
  const lastIndex = typeof value.lastIndex === 'number' && value.lastIndex >= 0 ? Math.floor(value.lastIndex) : 0
  const resetAt = typeof value.resetAt === 'number' ? value.resetAt : 0
  return { answers, lastIndex, resetAt }
}

/** Reads stored progress, dropping anything malformed instead of failing. */
export function loadProgress(userId: number): PracticeProgress {
  try {
    const raw = localStorage.getItem(storageKey(userId))
    if (!raw) return EMPTY_PROGRESS
    const data: unknown = JSON.parse(raw)
    if (!isRecord(data) || !isRecord(data.chapters)) return EMPTY_PROGRESS
    const chapters: Record<number, ChapterProgress> = {}
    for (const [number, chapter] of Object.entries(data.chapters)) {
      const parsed = parseChapter(chapter)
      if (parsed) chapters[Number(number)] = parsed
    }
    const lastChapter = typeof data.lastChapter === 'number' ? data.lastChapter : null
    return { chapters, lastChapter }
  } catch {
    return EMPTY_PROGRESS
  }
}

export function saveProgress(userId: number, progress: PracticeProgress): void {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(progress))
  } catch {
    // Storage full or blocked: progress just won't survive a reload.
  }
}

/** An exam answer to merge into practice progress, keyed by its chapter. */
export interface ExamAnswerRecord {
  question: number
  chapter: number
  position: number
  correct: boolean
  at: number
}

/**
 * Adds answers given in exams to the practice progress: a question counts as done if it was
 * answered in either place, and the more recent answer is the one shown. Exam answers older than
 * a chapter's reset are dropped, so "Làm lại chủ đề" still starts the chapter from scratch.
 */
export function withExamAnswers(progress: PracticeProgress, examAnswers: readonly ExamAnswerRecord[]): PracticeProgress {
  if (examAnswers.length === 0) return progress
  const chapters = { ...progress.chapters }
  for (const exam of examAnswers) {
    const current = chapters[exam.chapter] ?? EMPTY_CHAPTER
    if (exam.at <= current.resetAt) continue
    const own = current.answers[exam.question]
    if (own && (own.at ?? 0) >= exam.at) continue
    chapters[exam.chapter] = {
      ...current,
      answers: {
        ...current.answers,
        [exam.question]: { position: exam.position, correct: exam.correct, at: exam.at, fromExam: true },
      },
    }
  }
  return { ...progress, chapters }
}
