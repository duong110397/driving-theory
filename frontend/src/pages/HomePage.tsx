import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { ApiError } from '../api/client'
import { examsApi, LICENSE_DESCRIPTIONS, LICENSE_GROUPS, type ExamRule, type ExamSummary, type FixedExam } from '../api/exams'
import { ExamHistoryList } from '../components/ExamHistoryList'
import { FixedExamAttempts } from '../components/FixedExamAttempts'

type Load<T> = { kind: 'loading' } | { kind: 'ok'; data: T } | { kind: 'error'; message: string }
type Mode = 'random' | 'fixed'

/** Navigation state that reopens the fixed-exam list of a class with an exam picked (from a result page). */
export interface FixedExamReturn {
  licenseClass: string
  fixedExam: number
}

function isFixedExamReturn(state: unknown): state is FixedExamReturn {
  if (typeof state !== 'object' || state === null) return false
  const { licenseClass, fixedExam } = state as Record<string, unknown>
  return typeof licenseClass === 'string' && licenseClass in LICENSE_DESCRIPTIONS && Number.isInteger(fixedExam)
}

function fixedStatus(e: FixedExam): { className: string; label: string } {
  if (e.attempts === 0) return { className: '', label: 'chưa làm' }
  const summary = `đã thi ${e.attempts} lần, cao nhất ${e.best_score}/${e.total_questions}`
  return e.last_passed
    ? { className: 'is-pass', label: `lần gần nhất đạt, ${summary}` }
    : { className: 'is-fail', label: `lần gần nhất chưa đạt, ${summary}` }
}

export function HomePage() {
  const navigate = useNavigate()
  const location = useLocation()
  const [back] = useState(() => (isFixedExamReturn(location.state) ? location.state : null))
  const [rules, setRules] = useState<Load<Record<string, ExamRule>>>({ kind: 'loading' })
  const [recent, setRecent] = useState<ExamSummary[]>([])
  const [inProgress, setInProgress] = useState<ExamSummary | null>(null)
  const [selected, setSelected] = useState<string>(back?.licenseClass ?? 'B')
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const [mode, setMode] = useState<Mode>(back ? 'fixed' : 'random')
  const [fixed, setFixed] = useState<{ licenseClass: string; exams: Load<FixedExam[]> } | null>(null)
  const [fixedNumber, setFixedNumber] = useState(back?.fixedExam ?? 1)

  const hasFixed = rules.kind === 'ok' && (rules.data[selected]?.fixed_exams ?? 0) > 0
  // Classes without fixed exams always start a random one.
  const effectiveMode: Mode = hasFixed ? mode : 'random'

  useEffect(() => {
    if (effectiveMode !== 'fixed') return
    const controller = new AbortController()
    examsApi
      .fixed(selected, controller.signal)
      .then((exams) => setFixed({ licenseClass: selected, exams: { kind: 'ok', data: exams } }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        setFixed({
          licenseClass: selected,
          exams: { kind: 'error', message: err instanceof Error ? err.message : String(err) },
        })
      })
    return () => controller.abort()
  }, [effectiveMode, selected])

  useEffect(() => {
    examsApi
      .rules()
      .then((list) => setRules({ kind: 'ok', data: Object.fromEntries(list.map((r) => [r.license_class, r])) }))
      .catch((err: unknown) =>
        setRules({ kind: 'error', message: err instanceof Error ? err.message : String(err) }),
      )
    examsApi
      .list()
      .then((page) => {
        setRecent(page.results.slice(0, 3))
        const now = Date.now()
        setInProgress(page.results.find((e) => e.status === 'in_progress' && Date.parse(e.expires_at) > now) ?? null)
      })
      .catch(() => setRecent([])) // history is secondary; the page still works without it
  }, [])

  async function start() {
    setStarting(true)
    setStartError(null)
    try {
      const exam = await examsApi.create(selected, effectiveMode === 'fixed' ? fixedNumber : null)
      navigate(`/exams/${exam.id}`)
    } catch (err) {
      setStartError(
        err instanceof ApiError && err.status === 429
          ? 'Bạn đã tạo quá nhiều đề trong một giờ. Hãy thử lại sau.'
          : 'Không tạo được đề thi. Kiểm tra kết nối rồi thử lại.',
      )
      setStarting(false)
    }
  }

  if (rules.kind === 'loading') return <p className="page center muted">Đang tải…</p>
  if (rules.kind === 'error') {
    return (
      <p className="page center error" role="alert">
        Không tải được danh sách hạng thi: {rules.message}
      </p>
    )
  }
  const rule = rules.data[selected]
  const fixedExams: Load<FixedExam[]> =
    fixed && fixed.licenseClass === selected ? fixed.exams : { kind: 'loading' }
  const pickedFixed = fixedExams.kind === 'ok' ? fixedExams.data.find((e) => e.number === fixedNumber) : undefined
  const startLabel =
    effectiveMode === 'fixed' ? `Bắt đầu đề ${fixedNumber} hạng ${selected}` : `Bắt đầu thi hạng ${selected}`

  return (
    <main className="page home">
      <div className="home-intro">
        <h1>Thi thử lý thuyết</h1>
        <p className="lede">
          Đề được bốc ngẫu nhiên từ bộ 600 câu hỏi theo đúng cấu trúc của Cục Cảnh sát giao thông, chấm điểm như ở
          phòng thi. Hạng C1 có thêm bộ 20 đề cố định phủ đủ 600 câu, để bạn ôn lần lượt từng đề.
        </p>
      </div>

      {inProgress && (
        <Link to={`/exams/${inProgress.id}`} className="resume">
          <span>
            Bạn đang làm dở bài thi hạng <strong>{inProgress.license_class}</strong>
          </span>
          <span className="resume-action">Làm tiếp</span>
        </Link>
      )}

      <div className="home-grid">
        <section aria-labelledby="pick-class">
          <h2 id="pick-class" className="section-title">
            Chọn hạng giấy phép
          </h2>
          {LICENSE_GROUPS.map((group) => (
            <fieldset key={group.title} className="class-group">
              <legend>
                {group.title}
                <span className="muted">{group.description}</span>
              </legend>
              <div className="class-list">
                {group.classes.map((cls) => (
                  <label key={cls} className="class-tile">
                    <input
                      type="radio"
                      name="license_class"
                      value={cls}
                      checked={selected === cls}
                      onChange={() => {
                        setSelected(cls)
                        setFixedNumber(1)
                      }}
                    />
                    <span className="class-code">{cls}</span>
                    <span className="class-desc">{LICENSE_DESCRIPTIONS[cls]}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          {/* Small screens: the start panel sits below all classes, so keep a start bar in reach */}
          <div className="mobile-start">
            <button type="button" className="btn btn-primary btn-block" onClick={start} disabled={starting}>
              {starting ? 'Đang tạo đề…' : `${startLabel} (${rule.total_questions} câu, ${rule.duration_minutes} phút)`}
            </button>
          </div>
        </section>

        <aside className="start-panel" aria-labelledby="start-title">
          <h2 id="start-title">
            Hạng <span className="class-code">{selected}</span>
          </h2>
          <dl className="facts">
            <div>
              <dt>Số câu</dt>
              <dd>{rule.total_questions}</dd>
            </div>
            <div>
              <dt>Thời gian</dt>
              <dd>{rule.duration_minutes} phút</dd>
            </div>
            <div>
              <dt>Cần đúng</dt>
              <dd>
                {rule.pass_score}/{rule.total_questions}
              </dd>
            </div>
          </dl>
          {hasFixed && (
            <div className="mode-switch" role="radiogroup" aria-label="Loại đề">
              {(
                [
                  ['random', 'Đề ngẫu nhiên'],
                  ['fixed', `Bộ ${rule.fixed_exams} đề cố định`],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className="mode-option">
                  <input
                    type="radio"
                    name="exam_mode"
                    value={value}
                    checked={effectiveMode === value}
                    onChange={() => setMode(value)}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          )}
          {effectiveMode === 'random' ? (
            <>
              <ul className="structure">
                {rule.sections.map((s) => (
                  <li key={s.label}>
                    <span>{s.label}</span>
                    <span className="structure-count">{s.count}</span>
                  </li>
                ))}
              </ul>
              <p className="note">
                Đề có 1 câu điểm liệt. Trả lời sai câu này là không đạt, dù đủ số câu đúng. Hết giờ, bài được tự động
                nộp.
              </p>
            </>
          ) : (
            <>
              {fixedExams.kind === 'loading' && <p className="note">Đang tải bộ đề…</p>}
              {fixedExams.kind === 'error' && (
                <p className="error" role="alert">
                  Không tải được bộ đề: {fixedExams.message}
                </p>
              )}
              {fixedExams.kind === 'ok' && (
                <div className="fixed-grid" role="radiogroup" aria-label="Chọn đề">
                  {fixedExams.data.map((e) => {
                    const status = fixedStatus(e)
                    return (
                      <label key={e.number} className={`fixed-tile ${status.className}`} title={`Đề ${e.number}: ${status.label}`}>
                        <input
                          type="radio"
                          name="fixed_exam"
                          value={e.number}
                          checked={fixedNumber === e.number}
                          onChange={() => setFixedNumber(e.number)}
                          aria-label={`Đề ${e.number}, ${status.label}`}
                        />
                        {e.number}
                        {e.attempts > 0 && (
                          <span className="fixed-tile-count" aria-hidden="true">
                            {e.attempts}
                          </span>
                        )}
                      </label>
                    )
                  })}
                </div>
              )}
              <p className="note">
                {pickedFixed
                  ? `Đề ${pickedFixed.number}: ${fixedStatus(pickedFixed).label}. `
                  : ''}
                {rule.fixed_exams} đề cộng lại phủ đủ bộ câu hỏi; mỗi đề có {pickedFixed?.critical_count ?? 3} câu điểm liệt (nhiều hơn đề thật
                để phủ hết bộ), sai một câu là không đạt.
              </p>
            </>
          )}
          {startError && (
            <p className="error" role="alert">
              {startError}
            </p>
          )}
          <button type="button" className="btn btn-primary btn-block" onClick={start} disabled={starting}>
            {starting ? 'Đang tạo đề…' : startLabel}
          </button>
          {effectiveMode === 'fixed' && <FixedExamAttempts licenseClass={selected} fixedExam={fixedNumber} />}
        </aside>
      </div>

      {recent.length > 0 && (
        <section className="recent" aria-labelledby="recent-title">
          <div className="section-head">
            <h2 id="recent-title" className="section-title">
              Bài thi gần đây
            </h2>
            <Link to="/history">Xem tất cả</Link>
          </div>
          <ExamHistoryList exams={recent} />
        </section>
      )}
    </main>
  )
}
