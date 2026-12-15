import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { examsApi, type ExamSummary, type Page } from '../api/exams'
import { formatDateTime } from '../lib/format'

interface Props {
  licenseClass: string
  fixedExam: number
}

type Load = { kind: 'loading' } | { kind: 'ok'; page: Page<ExamSummary> } | { kind: 'error' }

/** Every attempt the user has made at one fixed exam, newest first, each linking to its review. */
export function FixedExamAttempts({ licenseClass, fixedExam }: Props) {
  const key = `${licenseClass}:${fixedExam}`
  const [state, setState] = useState<{ key: string; load: Load } | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    examsApi
      .list(1, { license_class: licenseClass, fixed_exam: fixedExam }, controller.signal)
      .then((page) => setState({ key, load: { kind: 'ok', page } }))
      .catch(() => {
        if (!controller.signal.aborted) setState({ key, load: { kind: 'error' } })
      })
    return () => controller.abort()
  }, [key, licenseClass, fixedExam])

  // Stale results of the previously picked exam are not shown while the new ones load.
  const load: Load = state?.key === key ? state.load : { kind: 'loading' }

  return (
    <section className="attempts" aria-labelledby="attempts-title" aria-busy={load.kind === 'loading'}>
      <h3 id="attempts-title">
        Các lần đã thi đề {fixedExam}
        {load.kind === 'ok' && load.page.count > 0 && <span className="attempts-count">{load.page.count}</span>}
      </h3>
      {load.kind === 'loading' && <p className="attempts-empty">Đang tải…</p>}
      {load.kind === 'error' && <p className="attempts-empty">Không tải được lịch sử của đề này.</p>}
      {load.kind === 'ok' && load.page.count === 0 && <p className="attempts-empty">Bạn chưa thi đề này lần nào.</p>}
      {load.kind === 'ok' && load.page.count > 0 && (
        <ol className="attempts-list">
          {load.page.results.map((e, i) => (
            <li key={e.id}>
              <Link to={`/exams/${e.id}`} className="attempt-row">
                <span className="attempt-no">Lần {load.page.count - i}</span>
                <span className="attempt-date">{formatDateTime(e.started_at)}</span>
                {e.status === 'submitted' ? (
                  <>
                    <span className="attempt-score">
                      {e.score}/{e.total_questions}
                    </span>
                    <span className={`verdict-chip ${e.passed ? 'is-pass' : 'is-fail'}`}>
                      {e.passed ? 'Đạt' : e.failed_critical ? 'Sai điểm liệt' : 'Không đạt'}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="attempt-score">–</span>
                    <span className="verdict-chip">Đang làm</span>
                  </>
                )}
              </Link>
            </li>
          ))}
        </ol>
      )}
      {load.kind === 'ok' && load.page.count > load.page.results.length && (
        <p className="attempts-empty">
          Đang hiện {load.page.results.length} lần gần nhất. Xem đủ trong <Link to="/history">Lịch sử</Link>.
        </p>
      )}
    </section>
  )
}
