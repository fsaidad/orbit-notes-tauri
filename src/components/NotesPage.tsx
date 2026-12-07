import { useAtomValue } from 'jotai';
import { useEffect, useRef } from 'react';
import { appReadyAtom, controller, notesAtom } from '../state/store.ts';
import type { Draft, Note } from '../core/types.ts';
import { Icon } from './Icon.tsx';

function displayTitle(title: string): string {
  return title.trim() || 'Без названия';
}

function displayDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(date);
}

function SaveStatus({ draft }: { draft: Draft | undefined }) {
  if (draft?.deleting) return <span className="save-status"><span className="spinner" />Удаление…</span>;
  if (draft?.error) return <span className="save-status is-error">Не сохранено</span>;
  if (draft?.saving) return <span className="save-status"><span className="spinner" />Сохранение…</span>;
  if (draft && draft.revision !== draft.savedRevision) return <span className="save-status">Есть изменения</span>;
  return <span className="save-status"><Icon name="check" size={17} />Сохранено</span>;
}

function NoteEditor({ note, draft, disabled }: { note: Note; draft: Draft | undefined; disabled: boolean }) {
  const title = draft?.title ?? note.title;
  const body = draft?.body ?? note.body;
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!note.title && !note.body) titleRef.current?.focus();
  }, [note.id]);

  return <section className="editor" aria-label="Редактор заметки">
    <div className="editor-heading">
      <label className="sr-only" htmlFor="note-title">Заголовок</label>
      <input ref={titleRef} id="note-title" className="title-input" value={title}
        placeholder="Без названия" disabled={disabled} autoComplete="off"
        onChange={(event) => controller.edit(note.id, { title: event.target.value, body })} />
      <SaveStatus draft={draft} />
    </div>
    {draft?.error && <div className="inline-error" role="alert">
      <span>{draft.error}</span>
      <button className="text-button" disabled={disabled} onClick={() => { void controller.save(note.id).catch(() => undefined); }}>
        <Icon name="retry" size={16} />Повторить
      </button>
    </div>}
    <label className="sr-only" htmlFor="note-body">Текст заметки</label>
    <textarea id="note-body" className="body-input" value={body} placeholder="О чём хотите написать?"
      disabled={disabled} onChange={(event) => controller.edit(note.id, { title, body: event.target.value })} />
    <footer className="editor-footer">
      <span>Изменения сохраняются автоматически</span>
      <span>{new Intl.NumberFormat('ru').format(body.length)} символов</span>
    </footer>
  </section>;
}

export default function NotesPage() {
  const state = useAtomValue(notesAtom);
  const ready = useAtomValue(appReadyAtom);
  const note = state.selectedId ? state.notes[state.selectedId] : undefined;
  const draft = note ? state.drafts[note.id] : undefined;

  return <div className="notes-layout">
    <aside className="notes-sidebar" aria-label="Список заметок">
      <button className="primary-button create-button" disabled={!ready || state.creating || state.closing}
        onClick={() => { void controller.create(); }}>
        {state.creating ? <span className="spinner" /> : <Icon name="plus" />}
        Новая заметка
      </button>
      <div className="sidebar-label"><span>МОИ ЗАМЕТКИ</span><span>{state.order.length.toString().padStart(2, '0')}</span></div>
      {state.loading && <div className="sidebar-loading" role="status"><span className="spinner" />Загружаем заметки…</div>}
      {state.loadError && <div className="load-error" role="alert">
        <p>{state.loadError}</p>
        <button className="secondary-button" onClick={() => { void controller.load(); }}><Icon name="retry" size={16} />Повторить</button>
      </div>}
      <ul className="note-list">
        {state.order.map((id) => {
          const item = state.notes[id];
          if (!item) return null;
          const live = state.drafts[id];
          const dirty = live && live.revision !== live.savedRevision;
          return <li key={id}>
            <button className={`note-item ${id === state.selectedId ? 'selected' : ''}`}
              aria-current={id === state.selectedId ? 'true' : undefined}
              disabled={state.closing || live?.deleting} onClick={() => controller.select(id)}>
              <span className="note-item-title">{displayTitle(live?.title ?? item.title)}{live?.error
                ? <span className="note-error-mark" role="img" aria-label="Ошибка сохранения" title={live.error}>!</span>
                : dirty && <span className="dirty-dot" aria-label="Есть несохранённые изменения" />}</span>
              <span className="note-item-preview">{(live?.body ?? item.body).replace(/\s+/g, ' ').trim() || 'Пока без текста'}</span>
              <time dateTime={item.updatedAt}>{displayDate(item.updatedAt)}</time>
            </button>
          </li>;
        })}
      </ul>
      <button className="delete-button" disabled={!note || state.closing || draft?.deleting}
        onClick={() => { if (note) void controller.remove(note.id); }}>
        <Icon name="trash" size={18} />{draft?.deleting ? 'Удаление…' : 'Удалить заметку'}
      </button>
    </aside>
    {note ? <NoteEditor key={note.id} note={note} draft={draft} disabled={state.closing || Boolean(draft?.deleting)} />
      : <section className="empty-state" aria-label="Нет выбранной заметки">
        <div className="empty-icon"><Icon name="note" size={32} /></div>
        <span className="eyebrow">МЕСТО ДЛЯ ВАШИХ МЫСЛЕЙ</span>
        <h1>{state.loading ? 'Скоро всё будет здесь' : 'Начните с чистого листа'}</h1>
        <p>{state.loading ? 'Заметки загружаются. Пока можно заглянуть на страницу сферы.' : 'Запишите идею, составьте план или просто освободите голову.'}</p>
        {!state.loading && <button className="primary-button" disabled={!ready || state.creating || state.closing}
          onClick={() => { void controller.create(); }}><Icon name="plus" />Создать заметку</button>}
      </section>}
  </div>;
}
