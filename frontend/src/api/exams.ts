import { apiGet, apiPost, apiRequest } from './client'

export interface ExamRule {
  license_class: string
  total_questions: number
  duration_minutes: number
  pass_score: number
  sections: { label: string; count: number }[]
  /** Number of fixed exams ("Đề 1"…) of the class; 0 when it only has random exams. */
  fixed_exams: number
}

/** A fixed exam of a class, with the current user's results on it. */
export interface FixedExam {
  number: number
  total_questions: number
  critical_count: number
  attempts: number
  best_score: number | null
  last_passed: boolean | null
}

export interface ExamOption {
  position: number
  text: string
}

export interface ExamItem {
  order: number
  number: number
  content: string
  image: string | null
  image_type: string
  options: ExamOption[]
  selected_position: number | null
  // Present only once the exam has been submitted
  correct_position?: number
  is_correct?: boolean
  is_critical?: boolean
}

export type ExamStatus = 'in_progress' | 'submitted'

export interface ExamSummary {
  id: string
  license_class: string
  /** Fixed exam number, or null for a random exam. */
  fixed_exam: number | null
  status: ExamStatus
  total_questions: number
  pass_score: number
  duration_seconds: number
  started_at: string
  expires_at: string
  submitted_at: string | null
  score: number | null
  failed_critical: boolean | null
  passed: boolean | null
}

export interface Exam extends ExamSummary {
  remaining_seconds: number
  items: ExamItem[]
}

export interface Page<T> {
  count: number
  next: string | null
  previous: string | null
  results: T[]
}

export type Answers = Record<number, number | null>

/** The user's latest answer to a question across all submitted exams. */
export interface ExamAnswer {
  question: number
  chapter: number
  position: number
  correct: boolean
  answered_at: string
}

export const examsApi = {
  rules: () => apiGet<ExamRule[]>('/exams/rules/'),
  /** The user's history, newest first; optionally only one class and/or one fixed exam. */
  list: (page = 1, filters: { license_class?: string; fixed_exam?: number } = {}, signal?: AbortSignal) => {
    const params = new URLSearchParams({ page: String(page) })
    for (const [name, value] of Object.entries(filters)) if (value !== undefined) params.set(name, String(value))
    return apiGet<Page<ExamSummary>>(`/exams/?${params}`, signal)
  },
  answered: (signal?: AbortSignal) => apiGet<ExamAnswer[]>('/exams/answered/', signal),
  get: (id: string, signal?: AbortSignal) => apiGet<Exam>(`/exams/${encodeURIComponent(id)}/`, signal),
  fixed: (licenseClass: string, signal?: AbortSignal) =>
    apiGet<FixedExam[]>(`/exams/fixed/?license_class=${encodeURIComponent(licenseClass)}`, signal),
  /** A random exam, or fixed exam `fixedExam` of the class. */
  create: (licenseClass: string, fixedExam: number | null = null) =>
    apiPost<Exam>('/exams/', { license_class: licenseClass, fixed_exam: fixedExam }),
  saveAnswer: (id: string, question: number, position: number | null) =>
    apiRequest<void>('PUT', `/exams/${encodeURIComponent(id)}/answers/`, { body: { question, position } }),
  submit: (id: string, answers: Answers) =>
    apiPost<Exam>(`/exams/${encodeURIComponent(id)}/submit/`, {
      answers: Object.entries(answers).map(([question, position]) => ({ question: Number(question), position })),
    }),
}

/** License classes grouped the way learners think about them. */
export const LICENSE_GROUPS: { title: string; description: string; classes: string[] }[] = [
  { title: 'Xe mô tô', description: 'Xe máy, xe mô tô hai và ba bánh', classes: ['A1', 'A', 'B1'] },
  { title: 'Xe ô tô', description: 'Ô tô con, ô tô tải', classes: ['B', 'C1', 'C'] },
  { title: 'Xe chở người', description: 'Ô tô khách các cỡ', classes: ['D1', 'D2', 'D'] },
  { title: 'Kéo rơ moóc', description: 'Các hạng kéo rơ moóc, sơ mi rơ moóc', classes: ['BE', 'C1E', 'CE', 'D1E', 'D2E', 'DE'] },
]

export const LICENSE_DESCRIPTIONS: Record<string, string> = {
  A1: 'Mô tô đến 125 cm³',
  A: 'Mô tô trên 125 cm³',
  B1: 'Mô tô ba bánh',
  B: 'Ô tô đến 8 chỗ, tải đến 3,5 tấn',
  C1: 'Ô tô tải 3,5 – 7,5 tấn',
  C: 'Ô tô tải trên 7,5 tấn',
  D1: 'Ô tô 8 – 16 chỗ',
  D2: 'Ô tô 16 – 29 chỗ',
  D: 'Ô tô trên 29 chỗ',
  BE: 'Hạng B kéo rơ moóc',
  C1E: 'Hạng C1 kéo rơ moóc',
  CE: 'Hạng C kéo rơ moóc',
  D1E: 'Hạng D1 kéo rơ moóc',
  D2E: 'Hạng D2 kéo rơ moóc',
  DE: 'Hạng D kéo rơ moóc',
}
