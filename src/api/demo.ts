import type { Note, NotesApi } from '../core/types.ts';

/** In-memory data for browser previews. */
export function createDemoApi(): NotesApi {
  let notes: Note[] = [
    { id: 'demo-1', title: 'Идеи для проекта', updatedAt: '2026-12-05T10:28:00Z', body:
      'Собрать подборку мест для короткой поездки.\n\nПосмотреть расписание поездов, выбрать небольшой отель и составить маршрут прогулок.\n\nОставить свободное утро для музея и найти уютную кофейню рядом с набережной.' },
    { id: 'demo-2', title: 'План на неделю', body: 'Выбрать главное.\nОставить время для идей.\nДовести начатое до конца.', updatedAt: '2026-12-04T16:04:00Z' },
    { id: 'demo-3', title: 'Встреча с командой', body: 'Обсудить планы на месяц и распределить задачи.', updatedAt: '2026-12-03T08:30:00Z' },
    { id: 'demo-4', title: 'Полезные ссылки', body: 'Сохранить статью о прогулках по городу и подборку книг на выходные.', updatedAt: '2026-12-02T13:47:00Z' },
  ];
  return {
    async getNotes() {
      await new Promise<void>((resolve) => setTimeout(resolve, 2000));
      return structuredClone(notes);
    },
    async createNote() {
      const note = { id: crypto.randomUUID(), title: '', body: '', updatedAt: new Date().toISOString() };
      notes = [note, ...notes];
      return structuredClone(note);
    },
    async updateNote(id, input) {
      await new Promise<void>((resolve) => setTimeout(resolve, 180));
      const found = notes.find((note) => note.id === id);
      if (!found) throw new Error('Заметка не найдена.');
      const note = { ...found, ...input, updatedAt: new Date().toISOString() };
      notes = notes.map((item) => item.id === id ? note : item);
      return structuredClone(note);
    },
    async deleteNote(id) { notes = notes.filter((note) => note.id !== id); },
  };
}
