use crate::model::{AppError, Note};
use chrono::{SecondsFormat, Utc};
use std::{
    collections::HashSet,
    fs,
    io::Write,
    path::PathBuf,
    sync::{Arc, Mutex, MutexGuard},
};
use tempfile::NamedTempFile;
use uuid::Uuid;

/// A single transaction lock protects the full read-modify-atomic-replace cycle.
/// Methods are blocking and must only be called from spawn_blocking at runtime.
#[derive(Clone)]
pub struct NotesRepository {
    path: PathBuf,
    transaction: Arc<Mutex<bool>>,
}

impl NotesRepository {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            path: directory.join("notes.json"),
            transaction: Arc::new(Mutex::new(false)),
        }
    }

    fn lock(&self) -> Result<MutexGuard<'_, bool>, AppError> {
        let guard = self.transaction.lock().map_err(|error| {
            AppError::new("storage_lock", format!("Хранилище недоступно: {error}"))
        })?;
        if *guard {
            return Err(AppError::new("closing", "Приложение завершает работу."));
        }
        Ok(guard)
    }

    fn read_unlocked(&self) -> Result<Vec<Note>, AppError> {
        let bytes = match fs::read(&self.path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(AppError::io("Не удалось прочитать notes.json", error)),
        };
        let notes: Vec<Note> = serde_json::from_slice(&bytes).map_err(|error| {
            AppError::new(
                "invalid_json",
                format!("Файл notes.json повреждён. Исходный файл сохранён: {error}"),
            )
        })?;
        let mut ids = HashSet::new();
        for note in &notes {
            if note.id.is_empty()
                || !ids.insert(note.id.as_str())
                || chrono::DateTime::parse_from_rfc3339(&note.updated_at).is_err()
            {
                return Err(AppError::new(
                    "invalid_data",
                    "В notes.json обнаружены некорректные данные. Исходный файл сохранён.",
                ));
            }
        }
        Ok(notes)
    }

    fn write_unlocked(&self, notes: &[Note]) -> Result<(), AppError> {
        let parent = self
            .path
            .parent()
            .ok_or_else(|| AppError::new("path", "Некорректный путь к хранилищу."))?;
        fs::create_dir_all(parent)
            .map_err(|error| AppError::io("Не удалось создать каталог данных", error))?;
        let mut temporary = NamedTempFile::new_in(parent)
            .map_err(|error| AppError::io("Не удалось создать временный файл", error))?;
        serde_json::to_writer_pretty(temporary.as_file_mut(), notes)
            .map_err(|error| AppError::io("Не удалось подготовить данные заметок", error))?;
        temporary
            .write_all(b"\n")
            .map_err(|error| AppError::io("Не удалось записать заметки", error))?;
        temporary
            .as_file()
            .sync_all()
            .map_err(|error| AppError::io("Не удалось завершить запись заметок", error))?;
        // tempfile::persist atomically overwrites an existing destination, including on Windows.
        temporary
            .persist(&self.path)
            .map_err(|error| AppError::io("Не удалось заменить notes.json", error.error))?;
        Ok(())
    }

    pub fn get(&self) -> Result<Vec<Note>, AppError> {
        let _guard = self.lock()?;
        self.read_unlocked()
    }

    pub fn create(&self) -> Result<Note, AppError> {
        let _guard = self.lock()?;
        let mut notes = self.read_unlocked()?;
        let note = Note {
            id: Uuid::new_v4().to_string(),
            title: String::new(),
            body: String::new(),
            updated_at: Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true),
        };
        notes.insert(0, note.clone());
        self.write_unlocked(&notes)?;
        Ok(note)
    }

    pub fn update(&self, note_id: String, title: String, body: String) -> Result<Note, AppError> {
        let _guard = self.lock()?;
        let mut notes = self.read_unlocked()?;
        let note = notes
            .iter_mut()
            .find(|note| note.id == note_id)
            .ok_or_else(|| {
                AppError::new(
                    "not_found",
                    "Заметка не найдена. Возможно, она уже удалена.",
                )
            })?;
        note.title = title;
        note.body = body;
        note.updated_at = Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true);
        let saved = note.clone();
        self.write_unlocked(&notes)?;
        Ok(saved)
    }

    pub fn delete(&self, note_id: String) -> Result<(), AppError> {
        let _guard = self.lock()?;
        let mut notes = self.read_unlocked()?;
        let count = notes.len();
        notes.retain(|note| note.id != note_id);
        if notes.len() == count {
            return Err(AppError::new(
                "not_found",
                "Заметка не найдена. Возможно, она уже удалена.",
            ));
        }
        self.write_unlocked(&notes)
    }

    /// Blocks until the current transaction finishes, then rejects future writes.
    pub fn prepare_exit(&self) -> Result<(), AppError> {
        let mut guard = self.lock()?;
        *guard = true;
        Ok(())
    }

    #[cfg(test)]
    pub fn path(&self) -> &std::path::Path {
        &self.path
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_file_and_crud_round_trip() -> Result<(), Box<dyn std::error::Error>> {
        let directory = tempfile::tempdir()?;
        let repo = NotesRepository::new(directory.path().join("nested"));
        assert!(repo.get()?.is_empty());
        let note = repo.create()?;
        let saved = repo.update(note.id.clone(), "Заголовок".into(), "Текст 🪐".into())?;
        assert_eq!(saved.body, "Текст 🪐");
        let reopened = NotesRepository::new(directory.path().join("nested"));
        assert_eq!(reopened.get()?, vec![saved]);
        reopened.delete(note.id)?;
        assert!(reopened.get()?.is_empty());
        Ok(())
    }

    #[test]
    fn corrupt_file_is_never_overwritten() -> Result<(), Box<dyn std::error::Error>> {
        let directory = tempfile::tempdir()?;
        let repo = NotesRepository::new(directory.path().to_path_buf());
        fs::write(repo.path(), "broken json")?;
        assert!(repo.get().is_err());
        assert!(repo.create().is_err());
        assert_eq!(fs::read_to_string(repo.path())?, "broken json");
        Ok(())
    }

    #[test]
    fn concurrent_creates_do_not_lose_notes() -> Result<(), Box<dyn std::error::Error>> {
        let directory = tempfile::tempdir()?;
        let repo = NotesRepository::new(directory.path().to_path_buf());
        let mut workers = Vec::new();
        for _ in 0..12 {
            let handle = repo.clone();
            workers.push(std::thread::spawn(move || handle.create()));
        }
        for worker in workers {
            worker.join().map_err(|_| "Worker panicked")??;
        }
        assert_eq!(repo.get()?.len(), 12);
        Ok(())
    }

    #[test]
    fn deleted_note_cannot_be_resurrected_by_update() -> Result<(), Box<dyn std::error::Error>> {
        let directory = tempfile::tempdir()?;
        let repo = NotesRepository::new(directory.path().to_path_buf());
        let note = repo.create()?;
        repo.delete(note.id.clone())?;
        assert!(repo.update(note.id, "late".into(), "late".into()).is_err());
        assert!(repo.get()?.is_empty());
        Ok(())
    }

    #[test]
    fn invalid_storage_path_returns_error() -> Result<(), Box<dyn std::error::Error>> {
        let directory = tempfile::tempdir()?;
        let repo = NotesRepository::new(directory.path().to_path_buf());
        let note = repo.create()?;
        // A directory in place of notes.json is an I/O failure; it cannot report success.
        fs::remove_file(repo.path())?;
        fs::create_dir(repo.path())?;
        assert!(repo.update(note.id, "new".into(), "new".into()).is_err());
        Ok(())
    }

    #[test]
    fn closing_gate_rejects_late_mutations() -> Result<(), Box<dyn std::error::Error>> {
        let directory = tempfile::tempdir()?;
        let repo = NotesRepository::new(directory.path().to_path_buf());
        repo.create()?;
        repo.prepare_exit()?;
        assert!(repo.create().is_err());
        Ok(())
    }
}
