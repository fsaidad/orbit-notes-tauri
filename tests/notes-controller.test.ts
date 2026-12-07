import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NotesController } from '../src/core/notes-controller.ts';
import { initialNotesState } from '../src/core/types.ts';
import type { Note, NoteInput, NotesApi, NotesState } from '../src/core/types.ts';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function note(id: string, body = ''): Note {
  return { id, title: id, body, updatedAt: '2026-12-05T10:00:00.000Z' };
}

function harness(overrides: Partial<NotesApi> = {}, debounceMs = 400, initial: Partial<NotesState> = {}) {
  let state: NotesState = {
    ...initialNotesState(), notes: { a: note('a'), b: note('b') },
    order: ['a', 'b'], selectedId: 'a', loaded: true, ...initial,
  };
  const writes: { id: string; input: NoteInput }[] = [];
  const api: NotesApi = {
    getNotes: async () => [note('a'), note('b')],
    createNote: async () => note('c'),
    updateNote: async (id, input) => { writes.push({ id, input }); return { ...note(id), ...input }; },
    deleteNote: async () => undefined,
    ...overrides,
  };
  const controller = new NotesController({ get: () => state, set: (value) => { state = value; } }, api, debounceMs);
  return { controller, writes, state: () => state };
}

test('debounce coalesces typing into the latest input', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness();
  h.controller.edit('a', { title: 'A', body: '1' });
  context.mock.timers.tick(250);
  h.controller.edit('a', { title: 'A', body: '12' });
  context.mock.timers.tick(399);
  assert.equal(h.writes.length, 0);
  context.mock.timers.tick(1);
  await h.controller.flush();
  assert.deepEqual(h.writes, [{ id: 'a', input: { title: 'A', body: '12' } }]);
});

test('typing during save keeps the live draft and serializes the next update', async () => {
  const first = deferred<Note>();
  const calls: NoteInput[] = [];
  const h = harness({ updateNote: async (id, input) => {
    calls.push(input);
    if (calls.length === 1) return first.promise;
    return { ...note(id), ...input };
  } });
  h.controller.edit('a', { title: 'A', body: 'first' });
  const saving = h.controller.save('a');
  h.controller.edit('a', { title: 'A', body: 'latest 🪐' });
  assert.equal(calls.length, 1);
  first.resolve({ ...note('a'), title: 'A', body: 'first' });
  await saving;
  await h.controller.flush();
  assert.equal(calls.length, 2);
  assert.equal(calls[1]?.body, 'latest 🪐');
  assert.equal(h.state().drafts.a?.body, 'latest 🪐');
  assert.equal(h.state().drafts.a?.revision, h.state().drafts.a?.savedRevision);
});

test('A → B → A never sends a draft to the currently selected note by mistake', async () => {
  const h = harness();
  h.controller.edit('a', { title: 'A', body: 'alpha' });
  h.controller.select('b');
  h.controller.edit('b', { title: 'B', body: 'beta' });
  h.controller.select('a');
  h.controller.edit('a', { title: 'A', body: 'alpha final' });
  await h.controller.flush();
  assert.equal(h.state().notes.a?.body, 'alpha final');
  assert.equal(h.state().notes.b?.body, 'beta');
  assert.equal(h.state().selectedId, 'a');
});

test('flush cancels debounce and persists immediately', async () => {
  const h = harness();
  h.controller.edit('a', { title: 'A', body: 'last keystroke' });
  let finished = false;
  await h.controller.close(async () => { finished = true; });
  assert.equal(finished, true);
  assert.equal(h.state().notes.a?.body, 'last keystroke');
});

test('close waits for the running save AND the newer draft', async () => {
  const first = deferred<Note>();
  let count = 0;
  let finished = false;
  const h = harness({ updateNote: async (id, input) => {
    count += 1;
    return count === 1 ? first.promise : { ...note(id), ...input };
  } });
  h.controller.edit('a', { title: 'A', body: 'old' });
  const saving = h.controller.save('a');
  h.controller.edit('a', { title: 'A', body: 'new' });
  const closing = h.controller.close(async () => { finished = true; });
  assert.equal(finished, false);
  h.controller.edit('a', { title: 'A', body: 'blocked during close' });
  first.resolve({ ...note('a'), body: 'old' });
  await Promise.all([saving, closing]);
  assert.equal(finished, true);
  assert.equal(h.state().notes.a?.body, 'new');
});

test('failed close leaves the window open and its draft intact, then can retry', async () => {
  let fail = true;
  let finished = false;
  const h = harness({ updateNote: async (id, input) => {
    if (fail) throw { code: 'io', message: 'Disk full' };
    return { ...note(id), ...input };
  } });
  h.controller.edit('a', { title: 'A', body: 'valuable draft' });
  await h.controller.close(async () => { finished = true; });
  assert.equal(finished, false);
  assert.equal(h.state().closing, false);
  assert.equal(h.state().drafts.a?.body, 'valuable draft');
  assert.equal(h.state().drafts.a?.error, 'Disk full');
  assert.match(h.state().notices[0]?.message ?? '', /Disk full/);
  fail = false;
  await h.controller.close(async () => { finished = true; });
  assert.equal(finished, true);
});

test('repeated close requests share one flush and one final close', async () => {
  const pending = deferred<Note>();
  let closes = 0;
  const h = harness({ updateNote: async () => pending.promise });
  h.controller.edit('a', { title: 'A', body: 'text' });
  const finish = async () => { closes += 1; };
  const first = h.controller.close(finish);
  const second = h.controller.close(finish);
  assert.equal(first, second);
  pending.resolve({ ...note('a'), body: 'text' });
  await Promise.all([first, second]);
  assert.equal(closes, 1);
});

test('delete waits for issued updates and does not resurrect the note', async () => {
  const pending = deferred<Note>();
  const events: string[] = [];
  const h = harness({
    updateNote: async () => { events.push('update'); return pending.promise; },
    deleteNote: async () => { events.push('delete'); },
  });
  h.controller.edit('a', { title: 'A', body: 'first' });
  const saving = h.controller.save('a');
  h.controller.edit('a', { title: 'A', body: 'pending' });
  const removing = h.controller.remove('a');
  assert.deepEqual(events, ['update']);
  pending.resolve({ ...note('a'), body: 'first' });
  await Promise.all([saving, removing]);
  await h.controller.flush();
  assert.deepEqual(events, ['update', 'delete']);
  assert.equal(h.state().notes.a, undefined);
  assert.equal(h.state().drafts.a, undefined);
  assert.equal(h.state().selectedId, 'b');
});

test('failed deletion restores editing and saves the retained draft', async () => {
  const h = harness({ deleteNote: async () => { throw new Error('Permission denied'); } });
  h.controller.edit('a', { title: 'A', body: 'retain me' });
  await h.controller.remove('a');
  await h.controller.flush();
  assert.equal(h.state().drafts.a?.deleting, false);
  assert.equal(h.state().notes.a?.body, 'retain me');
  assert.match(h.state().notices[0]?.message ?? '', /Permission denied/);
});

test('old get_notes snapshot cannot erase a note created by the native menu', async () => {
  const pending = deferred<Note[]>();
  let reads = 0;
  const h = harness({ getNotes: async () => { reads += 1; return reads === 1 ? pending.promise : [note('c'), note('a'), note('b')]; } });
  const loading = h.controller.load();
  h.controller.receiveCreated(note('c'));
  pending.resolve([note('a'), note('b')]);
  await loading;
  assert.ok(h.state().notes.c);
  assert.equal(h.state().order.filter((id) => id === 'c').length, 1);
  assert.equal(reads, 1);
});

test('newer load wins when requests complete in reverse order', async () => {
  const old = deferred<Note[]>();
  let reads = 0;
  const h = harness({ getNotes: async () => { reads += 1; return reads === 1 ? old.promise : [note('fresh')]; } });
  const previous = h.controller.load();
  await h.controller.load();
  old.resolve([note('stale')]);
  await previous;
  assert.deepEqual(h.state().order, ['fresh']);
});

test('loading error is visible without erasing existing state', async () => {
  const h = harness({ getNotes: async () => { throw { code: 'invalid_json', message: 'Broken JSON' }; } });
  await h.controller.load();
  assert.equal(h.state().loadError, 'Broken JSON');
  assert.ok(h.state().notes.a);
  assert.equal(h.state().loading, false);
  assert.ok(h.state().notices.some((notice) => notice.message.includes('Broken JSON')));
});

test('create racing with close is awaited before finishing', async () => {
  const pending = deferred<Note>();
  let finished = false;
  const h = harness({ createNote: async () => pending.promise });
  const creating = h.controller.create();
  const closing = h.controller.close(async () => { finished = true; });
  assert.equal(finished, false);
  pending.resolve(note('c'));
  await Promise.all([creating, closing]);
  assert.ok(h.state().notes.c);
  assert.equal(finished, true);
});

test('native created events are idempotent and preserve the selected note', () => {
  const h = harness();
  h.controller.receiveCreated(note('c'));
  h.controller.receiveCreated(note('c'));
  assert.equal(h.state().selectedId, 'a');
  assert.deepEqual(h.state().order, ['c', 'a', 'b']);
});

test('a failed background save reports the affected note after selecting another note', async () => {
  const pending = deferred<Note>();
  const h = harness({ updateNote: async () => pending.promise });
  h.controller.edit('a', { title: 'Alpha important', body: 'valuable draft' });
  h.controller.select('b');
  pending.reject({ code: 'io', message: 'Disk full' });
  await assert.rejects(h.controller.save('a'));
  assert.equal(h.state().selectedId, 'b');
  assert.equal(h.state().drafts.a?.body, 'valuable draft');
  assert.equal(h.state().drafts.a?.error, 'Disk full');
  assert.ok(h.state().notices.some((notice) => notice.message.includes('Disk full') && notice.message.includes('Alpha important')));
});

test('initial load completes once despite typing and successful saves during the request', async () => {
  const pending = deferred<Note[]>();
  let reads = 0;
  const h = harness({ getNotes: async () => { reads += 1; return pending.promise; } }, 400, {
    ...initialNotesState(),
  });
  const loading = h.controller.load();
  await h.controller.create();
  for (let revision = 1; revision <= 4; revision++) {
    h.controller.edit('c', { title: 'New note', body: `saved ${revision}` });
    await h.controller.save('c');
  }
  h.controller.edit('c', { title: 'New note', body: 'still typing' });
  pending.resolve([note('old', 'previously persisted'), { ...note('c'), title: 'New note', body: 'saved 4' }]);
  await loading;
  assert.equal(reads, 1);
  assert.equal(h.state().loading, false);
  assert.equal(h.state().loaded, true);
  assert.equal(h.state().notes.old?.body, 'previously persisted');
  assert.equal(h.state().selectedId, 'c');
  assert.equal(h.state().drafts.c?.body, 'still typing');
  assert.equal(h.state().notes.c?.body, 'saved 4');
  await h.controller.flush();
  assert.equal(h.state().notes.c?.body, 'still typing');
});

test('one stale snapshot cannot undo create, update and delete committed during its request', async () => {
  const pending = deferred<Note[]>();
  let reads = 0;
  const h = harness({ getNotes: async () => { reads += 1; return pending.promise; } });
  const loading = h.controller.load();
  await h.controller.create();
  h.controller.edit('a', { title: 'A new title', body: 'committed after request started' });
  await h.controller.save('a');
  await h.controller.remove('b');
  pending.resolve([note('a', 'stale'), note('b', 'already deleted'), note('old', 'unchanged from storage')]);
  await loading;
  assert.equal(reads, 1);
  assert.ok(h.state().notes.c);
  assert.equal(h.state().notes.a?.title, 'A new title');
  assert.equal(h.state().notes.a?.body, 'committed after request started');
  assert.equal(h.state().notes.b, undefined);
  assert.equal(h.state().order.includes('b'), false);
  assert.equal(h.state().notes.old?.body, 'unchanged from storage');
  assert.equal(h.state().selectedId, 'c');
});

test('a failed dirty draft overlays a fresh snapshot without blocking list loading', async () => {
  const pending = deferred<Note[]>();
  const h = harness({
    getNotes: async () => pending.promise,
    updateNote: async () => { throw new Error('Permission denied'); },
  });
  const loading = h.controller.load();
  h.controller.edit('a', { title: 'Keep my title', body: 'unsaved and valuable' });
  await assert.rejects(h.controller.save('a'));
  pending.resolve([note('a', 'persisted old body'), note('b'), note('from-disk')]);
  await loading;
  assert.equal(h.state().loading, false);
  assert.ok(h.state().notes['from-disk']);
  assert.equal(h.state().notes.a?.body, 'persisted old body');
  assert.equal(h.state().drafts.a?.body, 'unsaved and valuable');
  assert.equal(h.state().drafts.a?.error, 'Permission denied');
});

test('a delayed created event cannot resurrect a note already observed through a load and then deleted', async () => {
  const h = harness({ getNotes: async () => [note('a'), note('b'), note('c')] });
  await h.controller.load();
  h.controller.select('c');
  await h.controller.remove('c');
  h.controller.receiveCreated(note('c'));
  assert.equal(h.state().notes.c, undefined);
  assert.equal(h.state().drafts.c, undefined);
  assert.equal(h.state().order.includes('c'), false);
  let finished = false;
  await h.controller.close(async () => { finished = true; });
  assert.equal(finished, true);
});

test('a deleted note stays deleted across later snapshots and repeated stale created events', async () => {
  const h = harness({ getNotes: async () => [note('a'), note('b')] });
  await h.controller.remove('a');
  await h.controller.load();
  h.controller.receiveCreated(note('a'));
  h.controller.receiveCreated(note('a'));
  assert.equal(h.state().notes.a, undefined);
  assert.equal(h.state().order.includes('a'), false);
  assert.equal(h.state().selectedId, 'b');
});

test('a failed delete does not make the retained note disappear from subsequent loads', async () => {
  const h = harness({ deleteNote: async () => { throw new Error('Permission denied'); } });
  await h.controller.remove('a');
  await h.controller.load();
  assert.ok(h.state().notes.a);
  assert.ok(h.state().order.includes('a'));
  assert.equal(h.state().selectedId, 'a');
  assert.equal(h.state().drafts.a?.deleting, false);
});

test('a duplicate created event cannot roll a later successful update back to its original contents', async () => {
  const created = note('c', 'created body');
  const h = harness();
  h.controller.receiveCreated(created);
  h.controller.edit('c', { title: 'Updated C', body: 'newer committed body' });
  await h.controller.save('c');
  h.controller.receiveCreated(created);
  assert.equal(h.state().notes.c?.title, 'Updated C');
  assert.equal(h.state().notes.c?.body, 'newer committed body');
  assert.equal(h.state().drafts.c?.body, 'newer committed body');
  assert.equal(h.state().order.filter((id) => id === 'c').length, 1);
});

test('a failed close awaits native cancellation before allowing editing again', async () => {
  const canceled = deferred<void>();
  let cancelStarted = false;
  let finished = false;
  const h = harness({ updateNote: async () => { throw new Error('Disk full'); } });
  h.controller.edit('a', { title: 'A', body: 'valuable draft' });
  const closing = h.controller.close(async () => { finished = true; }, async () => {
    cancelStarted = true;
    return canceled.promise;
  });
  // The rejection handler reaches cancel through several promise continuations.
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(cancelStarted, true);
  assert.equal(h.state().closing, true);
  h.controller.edit('a', { title: 'blocked', body: 'not accepted until cancellation completes' });
  assert.equal(h.state().drafts.a?.body, 'valuable draft');
  canceled.resolve();
  await closing;
  assert.equal(finished, false);
  assert.equal(h.state().closing, false);
  assert.equal(h.state().drafts.a?.body, 'valuable draft');
});

test('native cancellation rejection is visible, unlocks editing and permits a later successful close', async () => {
  let fail = true;
  let finished = false;
  const h = harness({ updateNote: async (id, input) => {
    if (fail) throw new Error('Disk full');
    return { ...note(id), ...input };
  } });
  h.controller.edit('a', { title: 'A', body: 'valuable draft' });
  await h.controller.close(async () => { finished = true; }, async () => { throw new Error('Native reset failed'); });
  assert.equal(finished, false);
  assert.equal(h.state().closing, false);
  assert.ok(h.state().notices.some((notice) => notice.message.includes('Native reset failed')));
  assert.equal(h.state().drafts.a?.body, 'valuable draft');
  fail = false;
  h.controller.edit('a', { title: 'A', body: 'edited after cancellation failure' });
  await h.controller.close(async () => { finished = true; });
  assert.equal(finished, true);
  assert.equal(h.state().notes.a?.body, 'edited after cancellation failure');
});
