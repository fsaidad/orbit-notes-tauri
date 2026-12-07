import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { UnlistenFn } from '@tauri-apps/api/event';
import { errorMessage } from '../core/types.ts';
import type { AppError, Note, NoteInput, NotesApi } from '../core/types.ts';

/** This is the only module that knows Tauri command names and invokes Rust. */
const commands = {
  getNotes: () => invoke<Note[]>('get_notes'),
  createNote: () => invoke<Note>('create_note'),
  updateNote: (noteId: string, input: NoteInput) =>
    invoke<Note>('update_note', { noteId, title: input.title, body: input.body }),
  deleteNote: (noteId: string) => invoke<void>('delete_note', { noteId }),
};

export const demoMode = import.meta.env.MODE === 'demo';
export const desktopMode = isTauri();

// Desktop calls use Rust; browser previews use an in-memory adapter.
async function createApi(): Promise<NotesApi> {
  if (desktopMode) return commands;
  if (demoMode) {
    const { createDemoApi } = await import('./demo.ts');
    return createDemoApi();
  }
  const unavailable = (): Promise<never> => Promise.reject(new Error(
    'Не удалось подключиться к хранилищу. Откройте настольное приложение.',
  ));
  return { getNotes: unavailable, createNote: unavailable, updateNote: unavailable, deleteNote: unavailable };
}

const apiPromise = createApi();
export const notesApi: NotesApi = {
  getNotes: async () => (await apiPromise).getNotes(),
  createNote: async () => (await apiPromise).createNote(),
  updateNote: async (id, input) => (await apiPromise).updateNote(id, input),
  deleteNote: async (id) => (await apiPromise).deleteNote(id),
};

export interface DesktopHandlers {
  created(note: Note): void;
  error(error: unknown): void;
  close(): void;
}

export async function connectDesktop(handlers: DesktopHandlers): Promise<UnlistenFn> {
  if (!desktopMode) return () => undefined;
  const listeners: UnlistenFn[] = [];
  try {
    // Install listeners before the initial delayed read starts.
    listeners.push(await listen<Note>('notes:created', (event) => handlers.created(event.payload)));
    listeners.push(await listen<AppError>('app:error', (event) => handlers.error(event.payload)));
    listeners.push(await listen('app:close-requested', () => handlers.close()));
    await invoke<void>('frontend_ready');
    return () => { for (const unlisten of listeners) unlisten(); };
  } catch (error) {
    for (const unlisten of listeners) unlisten();
    throw new Error(`Не удалось подключить события приложения: ${errorMessage(error)}`);
  }
}

export async function completeClose(): Promise<void> {
  if (desktopMode) await invoke<void>('complete_close');
}

export async function cancelClose(): Promise<void> {
  if (desktopMode) await invoke<void>('cancel_close');
}
