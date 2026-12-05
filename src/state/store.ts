import { atom, createStore } from 'jotai';
import { notesApi } from '../api/desktop.ts';
import { NotesController } from '../core/notes-controller.ts';
import { initialNotesState } from '../core/types.ts';

export const appStore = createStore();
export const notesAtom = atom(initialNotesState());
export const appReadyAtom = atom(false);
export const pageAtom = atom<'notes' | 'sphere'>('notes');
export const sphereColorAtom = atom('#3565f4');
export const sphereSizeAtom = atom(1);
export const sphereAutoRotateAtom = atom(true);
export const sphereErrorAtom = atom<string | null>(null);

export const controller = new NotesController({
  get: () => appStore.get(notesAtom),
  set: (next) => appStore.set(notesAtom, next),
}, notesApi);
