import { atom, createStore } from 'jotai';
import { notesApi } from '../api/desktop.ts';
import { NotesController } from '../core/notes-controller.ts';
import { createNotesPort } from './notes.ts';

export const appStore = createStore();
export const appReadyAtom = atom(false);
export const pageAtom = atom<'notes' | 'sphere'>('notes');
export const sphereColorAtom = atom('#3565f4');
export const sphereSizeAtom = atom(1);
export const sphereAutoRotateAtom = atom(true);
export const sphereErrorAtom = atom<string | null>(null);

export const controller = new NotesController(createNotesPort(appStore), notesApi);
