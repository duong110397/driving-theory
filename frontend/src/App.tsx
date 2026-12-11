import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router'
import { RequireAuth } from './auth/RequireAuth'
import { RequireStaff } from './auth/RequireStaff'
import { AppLayout } from './components/AppLayout'
import { AdminUserDetailPage } from './pages/AdminUserDetailPage'
import { AdminUsersPage } from './pages/AdminUsersPage'
import { ExamPage } from './pages/ExamPage'
import { HistoryPage } from './pages/HistoryPage'
import { HomePage } from './pages/HomePage'
import { LoginPage } from './pages/LoginPage'
import { PracticePage } from './pages/PracticePage'
import { RegisterPage } from './pages/RegisterPage'
import { SimulatorPage } from './pages/SimulatorPage'
import { TipsPage } from './pages/TipsPage'

// three.js is large: load the 3D course only when it is opened.
const CoursePage = lazy(() => import('./pages/CoursePage').then((m) => ({ default: m.CoursePage })))

function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route element={<RequireAuth />}>
        <Route element={<AppLayout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/practice/:chapter?" element={<PracticePage />} />
          <Route path="/tips" element={<TipsPage />} />
          <Route path="/mo-phong" element={<SimulatorPage />} />
          <Route
            path="/sa-hinh"
            element={
              <Suspense fallback={<p className="sim muted">Đang tải sa hình 3D…</p>}>
                <CoursePage />
              </Suspense>
            }
          />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/exams/:id" element={<ExamPage />} />
          <Route element={<RequireStaff />}>
            <Route path="/quan-tri" element={<AdminUsersPage />} />
            <Route path="/quan-tri/users/:id" element={<AdminUserDetailPage />} />
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

export default App
