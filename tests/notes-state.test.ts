import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStore } from 'jotai/vanilla';
import type { Atom } from 'jotai/vanilla';
import { NotesController } from '../src/core/notes-controller.ts';
import { initialNotesState } from '../src/core/types.ts';
import type { Note, NotesApi, NotesState } from '../src/core/types.ts';
import {
  closingAtom, creatingNoteAtom, createNotesPort, deletedNoteIdsAtom,
  draftAtomFor, draftsAtom, loadingNotesAtom, noteAtomFor, noteOrderAtom,
  notesByIdAtom, notesLoadedAtom, notesLoadErrorAtom, noteSelectedAtomFor,
  noticesAtom, selectedNoteIdAtom,
} from '../src/state/notes.ts';

function note(id: string, body = ''): Note {
  return { id, title: id, body, updatedAt: '2026-12-07T10:00:00.000Z' };
}

function fixture() {
  const store = createStore();
  const port = createNotesPort(store);
  port.set({
    ...initialNotesState(), notes: { a: note('a'), b: note('b'), c: note('c') },
    order: ['a', 'b', 'c'], selectedId: 'a', loaded: true,
  });
  const api: NotesApi = {
    getNotes: async () => Object.values(port.get().notes),
    createNote: async () => note('new'),
    updateNote: async (id, input) => ({ ...note(id), ...input, updatedAt: '2026-12-07T10:01:00.000Z' }),
    deleteNote: async () => undefined,
  };
  const controller = new NotesController(port, api, 100000);
  return { store, port, controller };
}

function observe<Value>(store: ReturnType<typeof createStore>, target: Atom<Value>) {
  const values: Value[] = [];
  const stop = store.sub(target, () => { values.push(store.get(target)); });
  return { values, stop };
}

test('editing A notifies only its draft, without invalidating unrelated notes or UI state', async () => {
  const { store, controller } = fixture();
  const a = observe(store, draftAtomFor('a'));
  const b = observe(store, draftAtomFor('b'));
  const persistedA = observe(store, noteAtomFor('a'));
  const persistedB = observe(store, noteAtomFor('b'));
  const selected = observe(store, selectedNoteIdAtom);
  const order = observe(store, noteOrderAtom);
  const closing = observe(store, closingAtom);
  const notices = observe(store, noticesAtom);
  const loading = observe(store, loadingNotesAtom);
  const loaded = observe(store, notesLoadedAtom);
  const loadError = observe(store, notesLoadErrorAtom);
  const creating = observe(store, creatingNoteAtom);
  const deleted = observe(store, deletedNoteIdsAtom);
  const subscriptions = [a, b, persistedA, persistedB, selected, order, closing, notices, loading, loaded, loadError, creating, deleted];
  try {
    controller.edit('a', { title: 'a', body: 'one new character' });
    assert.equal(a.values.length, 1);
    assert.equal(a.values[0]?.body, 'one new character');
    for (const unrelated of subscriptions.slice(1)) assert.equal(unrelated.values.length, 0);
  } finally {
    subscriptions.forEach((subscription) => subscription.stop());
    await controller.flush();
  }
});

test('a save acknowledgement updates A without notifying B, list order or navigation', async () => {
  const { store, controller } = fixture();
  controller.edit('a', { title: 'A updated', body: 'saved body' });
  const a = observe(store, noteAtomFor('a'));
  const b = observe(store, noteAtomFor('b'));
  const draftB = observe(store, draftAtomFor('b'));
  const order = observe(store, noteOrderAtom);
  const selected = observe(store, selectedNoteIdAtom);
  const closing = observe(store, closingAtom);
  const notices = observe(store, noticesAtom);
  const subscriptions = [a, b, draftB, order, selected, closing, notices];
  try {
    await controller.save('a');
    assert.equal(a.values.length, 1);
    assert.equal(a.values[0]?.body, 'saved body');
    assert.equal(a.values[0]?.updatedAt, '2026-12-07T10:01:00.000Z');
    for (const unrelated of subscriptions.slice(1)) assert.equal(unrelated.values.length, 0);
  } finally {
    subscriptions.forEach((subscription) => subscription.stop());
    await controller.flush();
  }
});

test('selecting B only changes the selected ID and the A/B selection subscriptions', async () => {
  const { store, controller } = fixture();
  const aSelected = observe(store, noteSelectedAtomFor('a'));
  const bSelected = observe(store, noteSelectedAtomFor('b'));
  const cSelected = observe(store, noteSelectedAtomFor('c'));
  const selected = observe(store, selectedNoteIdAtom);
  const order = observe(store, noteOrderAtom);
  const a = observe(store, noteAtomFor('a'));
  const b = observe(store, noteAtomFor('b'));
  const draftA = observe(store, draftAtomFor('a'));
  const draftB = observe(store, draftAtomFor('b'));
  const subscriptions = [aSelected, bSelected, cSelected, selected, order, a, b, draftA, draftB];
  try {
    controller.select('b');
    assert.deepEqual(aSelected.values, [false]);
    assert.deepEqual(bSelected.values, [true]);
    assert.deepEqual(selected.values, ['b']);
    for (const unrelated of [cSelected, order, a, b, draftA, draftB]) assert.equal(unrelated.values.length, 0);
  } finally {
    subscriptions.forEach((subscription) => subscription.stop());
    await controller.flush();
  }
});

test('the controller port commits all primitive fields before any subscriber observes its snapshot', () => {
  const { store, port } = fixture();
  const before = port.get();
  const after: NotesState = {
    ...before,
    notes: { ...before.notes, new: note('new') },
    drafts: { new: { title: 'New', body: 'draft', revision: 1, savedRevision: 0, saving: false, deleting: false, error: null } },
    order: ['new', ...before.order], selectedId: 'new',
    loading: true, loaded: false, loadError: 'load status', creating: true, closing: true,
    notices: [{ id: 1, message: 'notification' }], deletedIds: { retired: true },
  };
  const snapshots: NotesState[] = [];
  const targets = [
    notesByIdAtom, draftsAtom, noteOrderAtom, selectedNoteIdAtom,
    loadingNotesAtom, notesLoadedAtom, notesLoadErrorAtom, creatingNoteAtom,
    closingAtom, noticesAtom, deletedNoteIdsAtom,
  ];
  const stop = targets.map((target) => store.sub(target, () => { snapshots.push(port.get()); }));
  try {
    port.set(after);
    assert.equal(snapshots.length, targets.length);
    for (const snapshot of snapshots) assert.deepEqual(snapshot, after);
    assert.deepEqual(port.get(), after);
  } finally {
    stop.forEach((unsubscribe) => unsubscribe());
  }
});

test('selectors and controller ports remain isolated between independent Jotai stores', async () => {
  const first = fixture();
  const second = fixture();
  const secondDraft = observe(second.store, draftAtomFor('a'));
  const secondSelected = observe(second.store, selectedNoteIdAtom);
  try {
    first.controller.edit('a', { title: 'First store', body: 'private to first' });
    first.controller.select('b');
    await first.controller.flush();
    assert.equal(first.port.get().notes.a?.body, 'private to first');
    assert.equal(first.port.get().selectedId, 'b');
    assert.equal(second.store.get(draftAtomFor('a')), undefined);
    assert.equal(second.port.get().notes.a?.body, '');
    assert.equal(second.port.get().selectedId, 'a');
    assert.equal(secondDraft.values.length, 0);
    assert.equal(secondSelected.values.length, 0);
  } finally {
    secondDraft.stop();
    secondSelected.stop();
    await first.controller.flush();
    await second.controller.flush();
  }
});
