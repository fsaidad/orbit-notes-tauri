import { lazy, Suspense } from 'react';
import { useAtom, useAtomValue } from 'jotai';
import { demoMode } from './api/desktop.ts';
import { controller, notesAtom, pageAtom } from './state/store.ts';
import NotesPage from './components/NotesPage.tsx';
import { Icon, OrbitMark } from './components/Icon.tsx';

const SpherePage = lazy(() => import('./components/SpherePage.tsx'));

export default function App() {
  const [page, setPage] = useAtom(pageAtom);
  const state = useAtomValue(notesAtom);
  return <div className="app-shell">
    <header className="app-header">
      <div className="brand"><OrbitMark /><span>Orbit <strong>Notes</strong></span></div>
      <span className="brand-caption">МЫСЛИ НА СВОИХ МЕСТАХ</span>
      <div className="header-status"><span className="status-dot" />{demoMode ? 'Демо · без записи на диск' : 'Личное пространство'}</div>
    </header>
    <nav className="app-nav" aria-label="Страницы">
      <button className={`nav-tab ${page === 'notes' ? 'active' : ''}`} aria-current={page === 'notes' ? 'page' : undefined}
        disabled={state.closing} onClick={() => setPage('notes')}><Icon name="note" />Заметки</button>
      <button className={`nav-tab ${page === 'sphere' ? 'active' : ''}`} aria-current={page === 'sphere' ? 'page' : undefined}
        disabled={state.closing} onClick={() => setPage('sphere')}><Icon name="sphere" />3D-сфера</button>
      <span className="nav-caption">{page === 'notes' ? 'Сохраните то, что важно.' : 'Сделайте небольшую паузу.'}</span>
    </nav>
    <main className="app-main">
      <Suspense fallback={<div className="page-loading"><span className="spinner" />Загрузка…</div>}>
        {page === 'notes' ? <NotesPage /> : <SpherePage />}
      </Suspense>
    </main>
    {state.notices.length > 0 && <div className="notice-stack" aria-live="assertive">{state.notices.map((notice) =>
      <div className="notice" role="alert" key={notice.id}><span>{notice.message}</span><button aria-label="Закрыть сообщение" onClick={() => controller.dismissNotice(notice.id)}><Icon name="close" size={17} /></button></div>)}</div>}
    {state.closing && <div className="closing-overlay" role="status"><div><span className="spinner" /><strong>Сохраняем изменения…</strong><p>Окно закроется, когда всё будет готово.</p></div></div>}
  </div>;
}
