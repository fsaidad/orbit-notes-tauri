import { lazy, Suspense } from 'react';
import { useAtom, useAtomValue } from 'jotai';
import { demoMode } from './api/desktop.ts';
import { pageAtom } from './state/store.ts';
import { closingAtom } from './state/notes.ts';
import AppNotices from './components/AppNotices.tsx';
import NotesPage from './components/NotesPage.tsx';
import { Icon, OrbitMark } from './components/Icon.tsx';

const SpherePage = lazy(() => import('./components/SpherePage.tsx'));

export default function App() {
  const [page, setPage] = useAtom(pageAtom);
  const closing = useAtomValue(closingAtom);
  return <div className="app-shell">
    <header className="app-header">
      <div className="brand"><OrbitMark /><span>Orbit <strong>Notes</strong></span></div>
      <span className="brand-caption">МЫСЛИ НА СВОИХ МЕСТАХ</span>
      <div className="header-status"><span className="status-dot" />{demoMode ? 'Демо · без записи на диск' : 'Личное пространство'}</div>
    </header>
    <nav className="app-nav" aria-label="Страницы">
      <button className={`nav-tab ${page === 'notes' ? 'active' : ''}`} aria-current={page === 'notes' ? 'page' : undefined}
        disabled={closing} onClick={() => setPage('notes')}><Icon name="note" />Заметки</button>
      <button className={`nav-tab ${page === 'sphere' ? 'active' : ''}`} aria-current={page === 'sphere' ? 'page' : undefined}
        disabled={closing} onClick={() => setPage('sphere')}><Icon name="sphere" />3D-сфера</button>
      <span className="nav-caption">{page === 'notes' ? 'Сохраните то, что важно.' : 'Сделайте небольшую паузу.'}</span>
    </nav>
    <main className="app-main">
      <Suspense fallback={<div className="page-loading"><span className="spinner" />Загрузка…</div>}>
        {page === 'notes' ? <NotesPage /> : <SpherePage />}
      </Suspense>
    </main>
    <AppNotices />
    {closing && <div className="closing-overlay" role="status"><div><span className="spinner" /><strong>Сохраняем изменения…</strong><p>Окно закроется, когда всё будет готово.</p></div></div>}
  </div>;
}
