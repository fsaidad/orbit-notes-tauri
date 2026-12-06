mod model;
mod repository;

use model::{AppError, Note};
use repository::NotesRepository;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder},
    Emitter, Manager, RunEvent, State,
};

#[derive(Default)]
struct Lifecycle {
    ready: AtomicBool,
    exit_allowed: AtomicBool,
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| AppError::new("task", format!("Не удалось выполнить операцию: {error}")))?
}

#[tauri::command]
async fn get_notes(repository: State<'_, NotesRepository>) -> Result<Vec<Note>, AppError> {
    // The delay does not occupy the UI thread, a worker, or the repository lock.
    tokio::time::sleep(Duration::from_secs(2)).await;
    let repository = repository.inner().clone();
    blocking(move || repository.get()).await
}

#[tauri::command]
async fn create_note(repository: State<'_, NotesRepository>) -> Result<Note, AppError> {
    let repository = repository.inner().clone();
    blocking(move || repository.create()).await
}

#[tauri::command]
async fn update_note(
    note_id: String,
    title: String,
    body: String,
    repository: State<'_, NotesRepository>,
) -> Result<Note, AppError> {
    let repository = repository.inner().clone();
    blocking(move || repository.update(note_id, title, body)).await
}

#[tauri::command]
async fn delete_note(
    note_id: String,
    repository: State<'_, NotesRepository>,
) -> Result<(), AppError> {
    let repository = repository.inner().clone();
    blocking(move || repository.delete(note_id)).await
}

#[tauri::command]
fn frontend_ready(lifecycle: State<'_, Arc<Lifecycle>>) -> Result<(), AppError> {
    lifecycle.ready.store(true, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
async fn complete_close(
    app: tauri::AppHandle,
    repository: State<'_, NotesRepository>,
    lifecycle: State<'_, Arc<Lifecycle>>,
) -> Result<(), AppError> {
    let repository = repository.inner().clone();
    blocking(move || repository.prepare_exit()).await?;
    lifecycle.exit_allowed.store(true, Ordering::SeqCst);
    app.exit(0);
    Ok(())
}

fn report_error(app: &tauri::AppHandle, error: AppError) {
    eprintln!("Orbit Notes: {error}");
    if let Err(emit_error) = app.emit("app:error", &error) {
        eprintln!("Orbit Notes: cannot deliver error event: {emit_error}");
    }
}

fn request_close(app: &tauri::AppHandle) {
    if let Err(error) = app.emit("app:close-requested", ()) {
        report_error(
            app,
            AppError::io("Не удалось запросить сохранение перед закрытием", error),
        );
    }
}

pub fn run() -> Result<(), Box<dyn std::error::Error>> {
    let lifecycle = Arc::new(Lifecycle::default());
    let window_lifecycle = Arc::clone(&lifecycle);
    let app = tauri::Builder::default()
        .manage(Arc::clone(&lifecycle))
        .setup(|app| {
            let directory = app.path().app_data_dir()?;
            app.manage(NotesRepository::new(directory));
            let file = SubmenuBuilder::new(app, "Файл")
                .item(&MenuItemBuilder::with_id("new-note", "Новая заметка").accelerator("CmdOrCtrl+N").build(app)?)
                .separator()
                .item(&MenuItemBuilder::with_id("close-app", "Закрыть").accelerator("CmdOrCtrl+Q").build(app)?)
                .build()?;
            let edit = SubmenuBuilder::new(app, "Правка")
                .item(&PredefinedMenuItem::undo(app, Some("Отменить"))?)
                .item(&PredefinedMenuItem::redo(app, Some("Повторить"))?)
                .separator()
                .item(&PredefinedMenuItem::cut(app, Some("Вырезать"))?)
                .item(&PredefinedMenuItem::copy(app, Some("Копировать"))?)
                .item(&PredefinedMenuItem::paste(app, Some("Вставить"))?)
                .item(&PredefinedMenuItem::select_all(app, Some("Выделить всё"))?)
                .build()?;
            app.set_menu(MenuBuilder::new(app).items(&[&file, &edit]).build()?)?;
            app.on_menu_event(|app, event| {
                let lifecycle = app.state::<Arc<Lifecycle>>();
                if !lifecycle.ready.load(Ordering::SeqCst) || lifecycle.exit_allowed.load(Ordering::SeqCst) {
                    return;
                }
                match event.id().as_ref() {
                    "new-note" => {
                        let repository = app.state::<NotesRepository>().inner().clone();
                        let app = app.clone();
                        tauri::async_runtime::spawn(async move {
                            match blocking(move || repository.create()).await {
                                Ok(note) => {
                                    if let Err(error) = app.emit("notes:created", note) {
                                        report_error(&app, AppError::io("Заметка создана, но список не обновился. Перезапустите приложение", error));
                                    }
                                }
                                Err(error) => report_error(&app, error),
                            }
                        });
                    }
                    "close-app" => request_close(app),
                    _ => {}
                }
            });
            Ok(())
        })
        .on_window_event(move |window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if !window_lifecycle.exit_allowed.load(Ordering::SeqCst) && window_lifecycle.ready.load(Ordering::SeqCst) {
                    api.prevent_close();
                    request_close(window.app_handle());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![get_notes, create_note, update_note, delete_note, frontend_ready, complete_close])
        .build(tauri::generate_context!())?;
    app.run(move |app, event| {
        if let RunEvent::ExitRequested { api, .. } = event {
            if lifecycle.ready.load(Ordering::SeqCst)
                && !lifecycle.exit_allowed.load(Ordering::SeqCst)
            {
                api.prevent_exit();
                request_close(app);
            }
        }
    });
    Ok(())
}
