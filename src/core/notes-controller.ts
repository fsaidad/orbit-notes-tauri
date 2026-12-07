import { errorMessage } from './types.ts';
import type { Draft, Note, NoteInput, NotesApi, NotesState, StatePort } from './types.ts';

/** All state belongs to the supplied store. Only timers and task handles live here. */
export class NotesController {
  private readonly port: StatePort;
  private readonly api: NotesApi;
  private readonly delay: number;
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private saves = new Map<string, Promise<void>>();
  private deletions = new Map<string, Promise<void>>();
  private pendingCreate: Promise<void> | null = null;
  private closeTask: Promise<void> | null = null;
  private loadGeneration = 0;
  private noticeSequence = 0;

  constructor(port: StatePort, api: NotesApi, debounceMs = 400) {
    this.port = port;
    this.api = api;
    this.delay = debounceMs;
  }

  private patch(update: (state: NotesState) => NotesState): void {
    this.port.set(update(this.port.get()));
  }

  reportError(error: unknown): void {
    const notice = { id: ++this.noticeSequence, message: errorMessage(error) };
    this.patch((s) => ({ ...s, notices: [...s.notices.slice(-3), notice] }));
  }

  dismissNotice(id: number): void {
    this.patch((s) => ({ ...s, notices: s.notices.filter((n) => n.id !== id) }));
  }

  async load(): Promise<void> {
    const request = ++this.loadGeneration;
    const before = this.port.get().notes;
    this.patch((s) => ({ ...s, loading: true, loadError: null }));
    try {
      const notes = await this.api.getNotes();
      if (request !== this.loadGeneration) return;
      this.patch((s) => {
        // Merge a read with commits/events accepted after it started. Drafts
        // remain independent, so typing never invalidates an entire response.
        const merged = new Map<string, Note>();
        const incomingIds: string[] = [];
        for (const note of notes) {
          if (s.deletedIds[note.id] === true) continue;
          const current = s.notes[note.id];
          merged.set(note.id, current && current !== before[note.id] ? current : note);
          incomingIds.push(note.id);
        }
        const localOnly = s.order.filter((id) => s.deletedIds[id] !== true && !merged.has(id)
          && s.notes[id] !== before[id]);
        for (const id of localOnly) {
          const current = s.notes[id];
          if (current) merged.set(id, current);
        }
        const byId = Object.fromEntries(merged);
        const order = [...localOnly, ...incomingIds];
        const selectedId = s.selectedId && byId[s.selectedId] ? s.selectedId : order[0] ?? null;
        return { ...s, notes: byId, order, selectedId,
          loaded: true, loading: false, loadError: null };
      });
    } catch (error) {
      if (request !== this.loadGeneration) return;
      this.patch((s) => ({ ...s, loading: false, loadError: errorMessage(error) }));
      this.reportError(new Error(`Не удалось загрузить заметки: ${errorMessage(error)}`));
    }
  }

  receiveCreated(note: Note): void {
    const state = this.port.get();
    // Rust IDs are never reused. Late/duplicate creation events must not
    // resurrect a deleted note or replace a newer acknowledged update.
    if (state.deletedIds[note.id] === true || Object.hasOwn(state.notes, note.id)) return;
    this.patch((s) => ({
      ...s, notes: { ...s.notes, [note.id]: note },
      order: [note.id, ...s.order.filter((id) => id !== note.id)],
      selectedId: s.selectedId ?? note.id,
    }));
  }

  create(): Promise<void> {
    if (this.port.get().closing) return Promise.resolve();
    if (this.pendingCreate) return this.pendingCreate;
    this.patch((s) => ({ ...s, creating: true }));
    const task = this.performCreate().finally(() => {
      this.pendingCreate = null;
      this.patch((s) => ({ ...s, creating: false }));
    });
    this.pendingCreate = task;
    return task;
  }

  private async performCreate(): Promise<void> {
    try {
      const note = await this.api.createNote();
      this.receiveCreated(note);
      this.select(note.id);
    } catch (error) {
      this.reportError(error);
    }
  }

  select(id: string): void {
    if (this.port.get().closing || !this.port.get().notes[id]) return;
    const previous = this.port.get().selectedId;
    this.patch((s) => ({ ...s, selectedId: id }));
    if (previous && previous !== id) this.saveInBackground(previous);
  }

  edit(id: string, input: NoteInput): void {
    const state = this.port.get();
    const note = state.notes[id];
    const existing = state.drafts[id];
    if (!note || state.closing || existing?.deleting) return;
    const draft: Draft = {
      title: input.title, body: input.body,
      revision: (existing?.revision ?? 0) + 1,
      savedRevision: existing?.savedRevision ?? 0,
      saving: existing?.saving ?? false, deleting: false, error: null,
    };
    this.patch((s) => ({ ...s, drafts: { ...s.drafts, [id]: draft } }));
    this.cancelTimer(id);
    this.timers.set(id, setTimeout(() => this.saveInBackground(id), this.delay));
  }

  private cancelTimer(id: string): void {
    const timer = this.timers.get(id);
    if (timer !== undefined) clearTimeout(timer);
    this.timers.delete(id);
  }

  private saveInBackground(id: string): void {
    void this.save(id).catch(() => {
      // saveLoop keeps the error alongside the unsaved draft for retry.
    });
  }

  save(id: string): Promise<void> {
    this.cancelTimer(id);
    const running = this.saves.get(id);
    if (running) return running;
    const task = this.saveLoop(id).finally(() => this.saves.delete(id));
    this.saves.set(id, task);
    return task;
  }

  private async saveLoop(id: string): Promise<void> {
    for (;;) {
      const draft = this.port.get().drafts[id];
      if (!draft || draft.deleting || draft.savedRevision === draft.revision) return;
      const revision = draft.revision;
      const input = { title: draft.title, body: draft.body };
      this.patch((s) => {
        const current = s.drafts[id];
        return current ? { ...s, drafts: { ...s.drafts, [id]: { ...current, saving: true, error: null } } } : s;
      });
      try {
        const saved = await this.api.updateNote(id, input);
        this.patch((s) => {
          const current = s.drafts[id];
          if (!s.notes[id] || !current) return s;
          // Keep the live editor's text and revision, including edits made in flight.
          return { ...s, notes: { ...s.notes, [id]: saved }, drafts: {
            ...s.drafts, [id]: { ...current, savedRevision: revision, saving: false, error: null },
          } };
        });
      } catch (error) {
        const failed = this.port.get().drafts[id];
        const title = failed?.title.trim() || this.port.get().notes[id]?.title.trim() || 'Без названия';
        this.patch((s) => {
          const current = s.drafts[id];
          return current ? { ...s, drafts: { ...s.drafts,
            [id]: { ...current, saving: false, error: errorMessage(error) },
          } } : s;
        });
        this.reportError(new Error(`Не удалось сохранить заметку «${title}»: ${errorMessage(error)}`));
        throw error;
      }
    }
  }

  remove(id: string): Promise<void> {
    if (this.port.get().closing || !this.port.get().notes[id]) return Promise.resolve();
    const running = this.deletions.get(id);
    if (running) return running;
    this.cancelTimer(id);
    this.patch((s) => {
      const note = s.notes[id];
      if (!note) return s;
      const draft = s.drafts[id] ?? {
        title: note.title, body: note.body, revision: 0, savedRevision: 0,
        saving: false, deleting: false, error: null,
      };
      return { ...s, drafts: { ...s.drafts, [id]: { ...draft, deleting: true } } };
    });
    const task = this.performRemove(id).finally(() => this.deletions.delete(id));
    this.deletions.set(id, task);
    return task;
  }

  private async performRemove(id: string): Promise<void> {
    try {
      // Wait out any already issued update; no later update can resurrect this note.
      await this.saves.get(id)?.catch(() => undefined);
      await this.api.deleteNote(id);
      this.patch((s) => {
        const notes = { ...s.notes };
        const drafts = { ...s.drafts };
        delete notes[id];
        delete drafts[id];
        const position = s.order.indexOf(id);
        const order = s.order.filter((key) => key !== id);
        return { ...s, notes, drafts, order, deletedIds: { ...s.deletedIds, [id]: true },
          selectedId: s.selectedId === id ? order[Math.min(position, order.length - 1)] ?? null : s.selectedId };
      });
    } catch (error) {
      this.patch((s) => {
        const draft = s.drafts[id];
        return draft ? { ...s, drafts: { ...s.drafts, [id]: { ...draft, deleting: false } } } : s;
      });
      this.reportError(error);
      // Preserve and retry edits even when deletion failed before a debounce fired.
      this.saveInBackground(id);
    }
  }

  async flush(): Promise<void> {
    for (const id of this.timers.keys()) this.cancelTimer(id);
    await this.pendingCreate;
    await Promise.all(this.deletions.values());
    const ids = new Set([...Object.keys(this.port.get().drafts), ...this.saves.keys()]);
    const results = await Promise.allSettled([...ids].map((id) => this.save(id)));
    const failed = results.find((result) => result.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.reason;
  }

  close(finish: () => Promise<void>, cancel?: () => Promise<void>): Promise<void> {
    if (this.closeTask) return this.closeTask;
    this.patch((s) => ({ ...s, closing: true }));
    const task = (async () => {
      try {
        await this.flush();
        await finish();
      } catch (error) {
        this.reportError(new Error(`Окно осталось открытым: ${errorMessage(error)}`));
        try { await cancel?.(); }
        catch (cancelError) {
          this.reportError(new Error(`Не удалось восстановить нативное меню: ${errorMessage(cancelError)}`));
        }
        this.patch((s) => ({ ...s, closing: false }));
      }
    })().finally(() => { this.closeTask = null; });
    this.closeTask = task;
    return task;
  }
}
