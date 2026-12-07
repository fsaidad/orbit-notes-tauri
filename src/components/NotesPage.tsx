import { useAtomValue } from 'jotai';
import { memo, useEffect, useMemo, useRef } from 'react';
import { appReadyAtom, controller } from '../state/store.ts';
import {
  closingAtom, creatingNoteAtom, draftAtomFor, loadingNotesAtom, noteAtomFor,
  noteOrderAtom, noteSelectedAtomFor, notesLoadErrorAtom, selectedNoteDeletingAtom, selectedNoteIdAtom,
} from '../state/notes.ts';
import type { Draft } from '../core/types.ts';
import { Icon } from './Icon.tsx';

const dateFormatter = new Intl.DateTimeFormat('ru', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});
const countFormatter = new Intl.NumberFormat('ru');

function displayTitle(title: string): string {
  return title.trim() || 'Без названия';
}

function displayDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : dateFormatter.format(date);
}

function SaveStatus({ draft }: { draft: Draft | undefined }) {
  if (draft?.deleting) return <span className="save-status"><span className="spinner" />Удаление…</span>;
  if (draft?.error) return <span className="save-status is-error">Не сохранено</span>;
  if (draft?.saving) return <span className="save-status"><span className="spinner" />Сохранение…</span>;
  if (draft && draft.revision !== draft.savedRevision) return <span className="save-status">Есть изменения</span>;
  return <span className="save-status"><Icon name="check" size={17} />Сохранено</span>;
}

function NoteEditor({ id }: { id: string }) {
  const entityAtom = useMemo(() => noteAtomFor(id), [id]);
  const editorDraftAtom = useMemo(() => draftAtomFor(id), [id]);
  const note = useAtomValue(entityAtom);
  const draft = useAtomValue(editorDraftAtom);
  const closing = useAtomValue(closingAtom);
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (note && !note.title && !note.body) titleRef.current?.focus();
  }, [id]);
  if (!note) return null;
  const title = draft?.title ?? note.title;
  const body = draft?.body ?? note.body;
  const disabled = closing || Boolean(draft?.deleting);

  return <section className="editor" aria-label="Редактор заметки">
    <div className="editor-heading">
      <label className="sr-only" htmlFor="note-title">Заголовок</label>
      <input ref={titleRef} id="note-title" className="title-input" value={title}
        placeholder="Без названия" disabled={disabled} autoComplete="off"
        onChange={(event) => controller.edit(id, { title: event.target.value, body })} />
      <SaveStatus draft={draft} />
    </div>
    {draft?.error && <div className="inline-error" role="alert">
      <span>{draft.error}</span>
      <button className="text-button" disabled={disabled} onClick={() => { void controller.save(id).catch(() => undefined); }}>
        <Icon name="retry" size={16} />Повторить
      </button>
    </div>}
    <label className="sr-only" htmlFor="note-body">Текст заметки</label>
    <textarea id="note-body" className="body-input" value={body} placeholder="О чём хотите написать?"
      disabled={disabled} onChange={(event) => controller.edit(id, { title, body: event.target.value })} />
    <footer className="editor-footer">
      <span>Изменения сохраняются автоматически</span>
      <span>{countFormatter.format(body.length)} символов</span>
    </footer>
  </section>;
}

const NoteListItem = memo(function NoteListItem({ id }: { id: string }) {
  const entityAtom = useMemo(() => noteAtomFor(id), [id]);
  const itemDraftAtom = useMemo(() => draftAtomFor(id), [id]);
  const selectedAtom = useMemo(() => noteSelectedAtomFor(id), [id]);
  const item = useAtomValue(entityAtom);
  const draft = useAtomValue(itemDraftAtom);
  const selected = useAtomValue(selectedAtom);
  const closing = useAtomValue(closingAtom);
  if (!item) return null;
  const dirty = draft && draft.revision !== draft.savedRevision;
  return <li>
    <button className={'note-item' + (selected ? ' selected' : '')}
      aria-current={selected ? 'true' : undefined}
      disabled={closing || draft?.deleting} onClick={() => controller.select(id)}>
      <span className="note-item-title">{displayTitle(draft?.title ?? item.title)}{draft?.error
        ? <span className="note-error-mark" role="img" aria-label="Ошибка сохранения" title={draft.error}>!</span>
        : dirty && <span className="dirty-dot" aria-label="Есть несохранённые изменения" />}</span>
      <span className="note-item-preview">{(draft?.body ?? item.body).replace(/\s+/g, ' ').trim() || 'Пока без текста'}</span>
      <time dateTime={item.updatedAt}>{displayDate(item.updatedAt)}</time>
    </button>
  </li>;
});

function DeleteNoteButton() {
  const id = useAtomValue(selectedNoteIdAtom);
  const deleting = useAtomValue(selectedNoteDeletingAtom);
  const closing = useAtomValue(closingAtom);
  return <button className="delete-button" disabled={!id || closing || deleting}
    onClick={() => { if (id) void controller.remove(id); }}>
    <Icon name="trash" size={18} />{deleting ? 'Удаление…' : 'Удалить заметку'}
  </button>;
}

function NotesSidebar() {
  const order = useAtomValue(noteOrderAtom);
  const ready = useAtomValue(appReadyAtom);
  const creating = useAtomValue(creatingNoteAtom);
  const closing = useAtomValue(closingAtom);
  const loading = useAtomValue(loadingNotesAtom);
  const loadError = useAtomValue(notesLoadErrorAtom);
  return <aside className="notes-sidebar" aria-label="Список заметок">
    <button className="primary-button create-button" disabled={!ready || creating || closing}
      onClick={() => { void controller.create(); }}>
      {creating ? <span className="spinner" /> : <Icon name="plus" />}
      Новая заметка
    </button>
    <div className="sidebar-label"><span>МОИ ЗАМЕТКИ</span><span>{order.length.toString().padStart(2, '0')}</span></div>
    {loading && <div className="sidebar-loading" role="status"><span className="spinner" />Загружаем заметки…</div>}
    {loadError && <div className="load-error" role="alert">
      <p>{loadError}</p>
      <button className="secondary-button" onClick={() => { void controller.load(); }}><Icon name="retry" size={16} />Повторить</button>
    </div>}
    <ul className="note-list">{order.map((id) => <NoteListItem key={id} id={id} />)}</ul>
    <DeleteNoteButton />
  </aside>;
}

function EmptyEditor() {
  const loading = useAtomValue(loadingNotesAtom);
  const ready = useAtomValue(appReadyAtom);
  const creating = useAtomValue(creatingNoteAtom);
  const closing = useAtomValue(closingAtom);
  return <section className="empty-state" aria-label="Нет выбранной заметки">
    <div className="empty-icon"><Icon name="note" size={32} /></div>
    <span className="eyebrow">МЕСТО ДЛЯ ВАШИХ МЫСЛЕЙ</span>
    <h1>{loading ? 'Скоро всё будет здесь' : 'Начните с чистого листа'}</h1>
    <p>{loading ? 'Заметки загружаются. Пока можно заглянуть на страницу сферы.' : 'Запишите идею, составьте план или просто освободите голову.'}</p>
    {!loading && <button className="primary-button" disabled={!ready || creating || closing}
      onClick={() => { void controller.create(); }}><Icon name="plus" />Создать заметку</button>}
  </section>;
}

function SelectedNote() {
  const id = useAtomValue(selectedNoteIdAtom);
  return id ? <NoteEditor key={id} id={id} /> : <EmptyEditor />;
}

export default function NotesPage() {
  return <div className="notes-layout"><NotesSidebar /><SelectedNote /></div>;
}
