import { atom } from 'jotai/vanilla';
import type { createStore } from 'jotai/vanilla';
import type { Draft, Note, NotesState, Notice, StatePort } from '../core/types.ts';

export const notesByIdAtom = atom<Record<string, Note>>({});
export const draftsAtom = atom<Record<string, Draft>>({});
export const noteOrderAtom = atom<string[]>([]);
export const selectedNoteIdAtom = atom<string | null>(null);
export const deletedNoteIdsAtom = atom<Record<string, true>>({});
export const loadingNotesAtom = atom(false);
export const notesLoadedAtom = atom(false);
export const notesLoadErrorAtom = atom<string | null>(null);
export const creatingNoteAtom = atom(false);
export const closingAtom = atom(false);
export const noticesAtom = atom<Notice[]>([]);

export const noteAtomFor = (id: string) => atom((get) => get(notesByIdAtom)[id]);
export const draftAtomFor = (id: string) => atom((get) => get(draftsAtom)[id]);
export const noteSelectedAtomFor = (id: string) => atom((get) => get(selectedNoteIdAtom) === id);
export const selectedDraftAtom = atom((get) => {
  const id = get(selectedNoteIdAtom);
  return id ? get(draftsAtom)[id] : undefined;
});
export const selectedNoteDeletingAtom = atom((get) => Boolean(get(selectedDraftAtom)?.deleting));

// One write transaction keeps selection, entities and drafts consistent while
// each view remains subscribed only to the independent atoms it displays.
const replaceStateAtom = atom(null, (_get, set, next: NotesState) => {
  set(notesByIdAtom, next.notes);
  set(draftsAtom, next.drafts);
  set(noteOrderAtom, next.order);
  set(selectedNoteIdAtom, next.selectedId);
  set(deletedNoteIdsAtom, next.deletedIds);
  set(loadingNotesAtom, next.loading);
  set(notesLoadedAtom, next.loaded);
  set(notesLoadErrorAtom, next.loadError);
  set(creatingNoteAtom, next.creating);
  set(closingAtom, next.closing);
  set(noticesAtom, next.notices);
});

export function createNotesPort(store: ReturnType<typeof createStore>): StatePort {
  return {
    get: () => ({
      notes: store.get(notesByIdAtom), drafts: store.get(draftsAtom),
      order: store.get(noteOrderAtom), selectedId: store.get(selectedNoteIdAtom),
      deletedIds: store.get(deletedNoteIdsAtom), loading: store.get(loadingNotesAtom),
      loaded: store.get(notesLoadedAtom), loadError: store.get(notesLoadErrorAtom),
      creating: store.get(creatingNoteAtom), closing: store.get(closingAtom),
      notices: store.get(noticesAtom),
    }),
    set: (next) => store.set(replaceStateAtom, next),
  };
}
