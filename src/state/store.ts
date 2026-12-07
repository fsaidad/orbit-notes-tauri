import { atom, createStore } from 'jotai';
import { notesApi } from '../api/desktop.ts';
import { NotesController } from '../core/notes-controller.ts';
import { createNotesPort } from './notes.ts';

export const appStore = createStore();
export const appReadyAtom = atom(false);
export const pageAtom = atom<'notes' | 'sphere'>('notes');
export { sphereColorAtom, sphereSizeAtom, sphereAutoRotateAtom } from './sphere.ts';
export const sphereErrorAtom = atom<string | null>(null);

export const controller = new NotesController(createNotesPort(appStore), notesApi);
