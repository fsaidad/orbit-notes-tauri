mod lifecycle;
mod model;
mod repository;
mod single_instance;

use lifecycle::{CloseAction, Lifecycle};
use model::{AppError, Note};
use repository::NotesRepository;
use single_instance::InstanceGuard;
use std::{sync::Arc, time::Duration};
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder},
    Emitter, Manager, RunEvent, State,
};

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
async fn create_note(
    repository: State<'_, NotesRepository>,
    lifecycle: State<'_, Arc<Lifecycle>>,
) -> Result<Note, AppError> {
    lifecycle.ensure_can_create()?;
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
fn frontend_ready(
    app: tauri::AppHandle,
    lifecycle: State<'_, Arc<Lifecycle>>,
) -> Result<(), AppError> {
    lifecycle.mark_ready()?;
    refresh_native_menu(&app);
    Ok(())
}

#[tauri::command]
fn cancel_close(
    app: tauri::AppHandle,
    lifecycle: State<'_, Arc<Lifecycle>>,
) -> Result<(), AppError> {
    lifecycle.cancel_close()?;
    refresh_native_menu(&app);
    Ok(())
}

#[tauri::command]
async fn complete_close(
    app: tauri::AppHandle,
    repository: State<'_, NotesRepository>,
    lifecycle: State<'_, Arc<Lifecycle>>,
) -> Result<(), AppError> {
    let repository = repository.inner().clone();
    let lifecycle = Arc::clone(lifecycle.inner());
    blocking(move || lifecycle.finalize_exit(|| repository.prepare_exit())).await?;
    app.exit(0);
    Ok(())
}

fn report_error(app: &tauri::AppHandle, error: AppError) {
    eprintln!("Orbit Notes: {error}");
    if let Err(emit_error) = app.emit("app:error", &error) {
        eprintln!("Orbit Notes: cannot deliver error event: {emit_error}");
    }
}

/// Retrieve and modify native menu handles only on the main thread. Read the
/// latest lifecycle there, so queued enable/disable updates cannot become stale.
fn refresh_native_menu(app: &tauri::AppHandle) {
    let handle = app.clone();
    if let Err(error) = app.run_on_main_thread(move || {
        let result = (|| {
            let enabled = handle.state::<Arc<Lifecycle>>().can_create()?;
            let menu = handle
                .menu()
                .ok_or_else(|| AppError::new("menu", "Меню приложения недоступно."))?;
            let file = menu
                .get("file")
                .ok_or_else(|| AppError::new("menu", "Меню «Файл» недоступно."))?;
            let submenu = file
                .as_submenu()
                .ok_or_else(|| AppError::new("menu", "Некорректное меню «Файл»."))?;
            let new_note = submenu
                .get("new-note")
                .ok_or_else(|| AppError::new("menu", "Пункт создания заметки недоступен."))?;
            let item = new_note
                .as_menuitem()
                .ok_or_else(|| AppError::new("menu", "Некорректный пункт создания заметки."))?;
            item.set_enabled(enabled)
                .map_err(|error| AppError::io("Не удалось обновить меню", error))
        })();
        if let Err(error) = result {
            report_error(&handle, error);
        }
    }) {
        report_error(
            app,
            AppError::io("Не удалось обновить нативное меню", error),
        );
    }
}

fn request_close(app: &tauri::AppHandle) {
    let lifecycle = app.state::<Arc<Lifecycle>>();
    match lifecycle.begin_close() {
        Ok(CloseAction::ExitNow | CloseAction::AlreadyAllowed) => app.exit(0),
        Ok(CloseAction::FlushFrontend) => {
            refresh_native_menu(app);
            // Repeat events let the frontend share its close task and retry
            // after a failed cancellation command.
            if let Err(error) = app.emit("app:close-requested", ()) {
                if let Err(cancel_error) = lifecycle.cancel_close() {
                    report_error(app, cancel_error);
                }
                refresh_native_menu(app);
                report_error(
                    app,
                    AppError::io("Не удалось запросить сохранение перед закрытием", error),
                );
            }
        }
        Err(error) => report_error(app, error),
    }
}

fn exit_allowed(app: &tauri::AppHandle, lifecycle: &Lifecycle) -> bool {
    match lifecycle.exit_allowed() {
        Ok(allowed) => allowed,
        Err(error) => {
            report_error(app, error);
            false
        }
    }
}

fn create_from_native_menu(app: &tauri::AppHandle) {
    let lifecycle = app.state::<Arc<Lifecycle>>();
    let accepted = match lifecycle.inner().accept_menu_create() {
        Ok(accepted) => accepted,
        Err(error) => {
            report_error(app, error);
            return;
        }
    };
    let repository = app.state::<NotesRepository>().inner().clone();
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let result = match blocking(move || repository.create()).await {
            Ok(note) => handle.emit("notes:created", note).map_err(|error| {
                AppError::io(
                    "Заметка создана, но список не обновился. Перезапустите приложение",
                    error,
                )
            }),
            Err(error) => Err(error),
        };
        if let Err(error) = &result {
            report_error(&handle, error.clone());
        }
        accepted.finish(result.err());
    });
}

pub fn run() -> Result<(), Box<dyn std::error::Error>> {
    let lifecycle = Arc::new(Lifecycle::default());
    let window_lifecycle = Arc::clone(&lifecycle);
    let app = tauri::Builder::default()
        .manage(Arc::clone(&lifecycle))
        .setup(|app| {
            let directory = app.path().app_data_dir()?;
            app.manage(NotesRepository::new(directory));
            let new_note = MenuItemBuilder::with_id("new-note", "Новая заметка")
                .accelerator("CmdOrCtrl+N")
                .enabled(false)
                .build(app)?;
            let close = MenuItemBuilder::with_id("close-app", "Закрыть")
                .accelerator("CmdOrCtrl+Q")
                .build(app)?;
            let file = SubmenuBuilder::with_id(app, "file", "Файл")
                .item(&new_note)
                .separator()
                .item(&close)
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
            app.on_menu_event(|app, event| match event.id().as_ref() {
                "new-note" => create_from_native_menu(app),
                "close-app" => request_close(app),
                _ => {}
            });
            Ok(())
        })
        .on_window_event(move |window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if !exit_allowed(window.app_handle(), &window_lifecycle) {
                    api.prevent_close();
                    request_close(window.app_handle());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_notes,
            create_note,
            update_note,
            delete_note,
            frontend_ready,
            cancel_close,
            complete_close,
        ])
        .build(tauri::generate_context!())?;
    // Tauri creates configured windows on the runtime's Ready event, before its
    // user setup hook. Acquire here, before run(), so a second instance never
    // constructs a WebView or reaches setup. Failure returns to main with code 1.
    let directory = app.path().app_data_dir()?;
    app.manage(InstanceGuard::acquire(&directory)?);
    app.run(move |app, event| {
        if let RunEvent::ExitRequested { api, .. } = event {
            if !exit_allowed(app, &lifecycle) {
                api.prevent_exit();
                request_close(app);
            }
        }
    });
    Ok(())
}
