export interface Note {
  id: string;
  title: string;
  body: string;
  updatedAt: string;
}

export type NoteInput = Pick<Note, 'title' | 'body'>;

export interface AppError {
  code: string;
  message: string;
}

export interface NotesApi {
  getNotes(): Promise<Note[]>;
  createNote(): Promise<Note>;
  updateNote(noteId: string, input: NoteInput): Promise<Note>;
  deleteNote(noteId: string): Promise<void>;
}

export interface Draft {
  title: string;
  body: string;
  revision: number;
  savedRevision: number;
  saving: boolean;
  deleting: boolean;
  error: string | null;
}

export interface Notice {
  id: number;
  message: string;
}

export interface NotesState {
  notes: Record<string, Note>;
  order: string[];
  drafts: Record<string, Draft>;
  deletedIds: Record<string, true>;
  selectedId: string | null;
  loading: boolean;
  loaded: boolean;
  loadError: string | null;
  creating: boolean;
  closing: boolean;
  notices: Notice[];
}

export interface StatePort {
  get(): NotesState;
  set(next: NotesState): void;
}

export function initialNotesState(): NotesState {
  return {
    notes: {}, order: [], drafts: {}, deletedIds: {}, selectedId: null,
    loading: false, loaded: false, loadError: null,
    creating: false, closing: false, notices: [],
  };
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return 'Не удалось выполнить операцию. Попробуйте ещё раз.';
}
