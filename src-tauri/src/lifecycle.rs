use crate::model::AppError;
use std::sync::{Arc, Condvar, Mutex, MutexGuard};

#[derive(Default)]
struct LifecycleState {
    ready: bool,
    closing: bool,
    exit_allowed: bool,
    menu_creates: usize,
    close_error: Option<AppError>,
}

#[derive(Default)]
pub struct Lifecycle {
    state: Mutex<LifecycleState>,
    drained: Condvar,
}

pub enum CloseAction {
    ExitNow,
    FlushFrontend,
    AlreadyAllowed,
}

impl Lifecycle {
    fn lock(&self) -> Result<MutexGuard<'_, LifecycleState>, AppError> {
        self.state.lock().map_err(|error| {
            AppError::new(
                "lifecycle_lock",
                format!("Состояние приложения недоступно: {error}"),
            )
        })
    }

    pub fn mark_ready(&self) -> Result<(), AppError> {
        let mut state = self.lock()?;
        if state.exit_allowed {
            return Err(AppError::new("closing", "Приложение завершает работу."));
        }
        state.ready = true;
        Ok(())
    }

    pub fn can_create(&self) -> Result<bool, AppError> {
        let state = self.lock()?;
        Ok(state.ready && !state.closing && !state.exit_allowed)
    }

    pub fn ensure_can_create(&self) -> Result<(), AppError> {
        if self.can_create()? {
            Ok(())
        } else {
            Err(AppError::new(
                "not_ready",
                "Создание заметок недоступно во время запуска или закрытия приложения.",
            ))
        }
    }

    pub fn accept_menu_create(self: &Arc<Self>) -> Result<MenuCreateGuard, AppError> {
        let mut state = self.lock()?;
        if !state.ready || state.closing || state.exit_allowed {
            return Err(AppError::new(
                "not_ready",
                "Создание заметки сейчас недоступно.",
            ));
        }
        // Account for an accepted action before its async task is scheduled.
        state.menu_creates += 1;
        Ok(MenuCreateGuard {
            lifecycle: Arc::clone(self),
            finished: false,
        })
    }

    pub fn begin_close(&self) -> Result<CloseAction, AppError> {
        let mut state = self.lock()?;
        if state.exit_allowed {
            return Ok(CloseAction::AlreadyAllowed);
        }
        state.closing = true;
        if !state.ready {
            // Editing and native creation are both disabled before readiness.
            state.exit_allowed = true;
            Ok(CloseAction::ExitNow)
        } else {
            Ok(CloseAction::FlushFrontend)
        }
    }

    pub fn cancel_close(&self) -> Result<(), AppError> {
        let mut state = self.lock()?;
        if state.exit_allowed {
            return Err(AppError::new(
                "closing",
                "Завершение приложения уже подтверждено.",
            ));
        }
        state.closing = false;
        state.close_error = None;
        self.drained.notify_all();
        Ok(())
    }

    pub fn exit_allowed(&self) -> Result<bool, AppError> {
        Ok(self.lock()?.exit_allowed)
    }

    /// Runs on a blocking worker, never the native event-loop thread. The state
    /// lock makes repository shutdown atomic with respect to cancellation and
    /// new menu actions. No repository lock is held while accepted tasks drain.
    pub fn finalize_exit(
        &self,
        prepare: impl FnOnce() -> Result<(), AppError>,
    ) -> Result<(), AppError> {
        let mut state = self.lock()?;
        while state.closing && state.menu_creates != 0 {
            state = self.drained.wait(state).map_err(|error| {
                AppError::new(
                    "lifecycle_lock",
                    format!("Не удалось дождаться создания заметок: {error}"),
                )
            })?;
        }
        if !state.closing || state.exit_allowed {
            return Err(AppError::new(
                "close_cancelled",
                "Закрытие отменено или уже завершено.",
            ));
        }
        if let Some(error) = &state.close_error {
            return Err(error.clone());
        }
        prepare()?;
        state.exit_allowed = true;
        Ok(())
    }

    fn finish_menu_create(&self, error: Option<AppError>) {
        // Drop must release the counter even after an unrelated task panic.
        let mut state = match self.state.lock() {
            Ok(state) => state,
            Err(poisoned) => poisoned.into_inner(),
        };
        state.menu_creates = state.menu_creates.saturating_sub(1);
        if state.closing && error.is_some() {
            state.close_error = error;
        }
        self.drained.notify_all();
    }
}

pub struct MenuCreateGuard {
    lifecycle: Arc<Lifecycle>,
    finished: bool,
}

impl MenuCreateGuard {
    pub fn finish(mut self, error: Option<AppError>) {
        self.lifecycle.finish_menu_create(error);
        self.finished = true;
    }
}

impl Drop for MenuCreateGuard {
    fn drop(&mut self) {
        if !self.finished {
            self.lifecycle.finish_menu_create(Some(AppError::new(
                "menu_cancelled",
                "Создание заметки не завершилось. Закрытие отменено.",
            )));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{sync::mpsc, time::Duration};

    #[test]
    fn readiness_and_failed_close_restore_creation() -> Result<(), AppError> {
        let lifecycle = Arc::new(Lifecycle::default());
        assert!(!lifecycle.can_create()?);
        assert!(lifecycle.accept_menu_create().is_err());
        lifecycle.mark_ready()?;
        assert!(lifecycle.can_create()?);
        assert!(matches!(
            lifecycle.begin_close()?,
            CloseAction::FlushFrontend
        ));
        assert!(lifecycle.ensure_can_create().is_err());
        assert!(lifecycle.accept_menu_create().is_err());
        lifecycle.cancel_close()?;
        assert!(lifecycle.can_create()?);
        Ok(())
    }

    #[test]
    fn close_before_readiness_needs_no_frontend() -> Result<(), AppError> {
        let lifecycle = Lifecycle::default();
        assert!(matches!(lifecycle.begin_close()?, CloseAction::ExitNow));
        assert!(lifecycle.exit_allowed()?);
        Ok(())
    }

    #[test]
    fn exit_waits_for_an_accepted_but_not_yet_started_menu_task(
    ) -> Result<(), Box<dyn std::error::Error>> {
        let lifecycle = Arc::new(Lifecycle::default());
        lifecycle.mark_ready()?;
        let accepted = lifecycle.accept_menu_create()?;
        lifecycle.begin_close()?;
        let waiter = Arc::clone(&lifecycle);
        let (entered_tx, entered_rx) = mpsc::channel();
        let (finished_tx, finished_rx) = mpsc::channel();
        let worker = std::thread::spawn(move || {
            entered_tx.send(())?;
            waiter.finalize_exit(|| Ok(()))?;
            finished_tx.send(())?;
            Ok::<(), Box<dyn std::error::Error + Send + Sync>>(())
        });
        entered_rx.recv()?;
        assert!(matches!(
            finished_rx.recv_timeout(Duration::from_millis(50)),
            Err(mpsc::RecvTimeoutError::Timeout)
        ));
        assert!(!lifecycle.exit_allowed()?);
        accepted.finish(None);
        finished_rx.recv_timeout(Duration::from_secs(2))?;
        worker
            .join()
            .map_err(|_| "Exit worker panicked")?
            .map_err(|error| error.to_string())?;
        assert!(lifecycle.exit_allowed()?);
        Ok(())
    }

    #[test]
    fn failed_accepted_menu_action_prevents_exit_and_can_retry() -> Result<(), AppError> {
        let lifecycle = Arc::new(Lifecycle::default());
        lifecycle.mark_ready()?;
        let accepted = lifecycle.accept_menu_create()?;
        lifecycle.begin_close()?;
        accepted.finish(Some(AppError::new("io", "Disk full")));
        let error = lifecycle.finalize_exit(|| Ok(())).err();
        assert_eq!(
            error.map(|error| error.message),
            Some("Disk full".to_owned())
        );
        assert!(!lifecycle.exit_allowed()?);
        lifecycle.cancel_close()?;
        assert!(lifecycle.can_create()?);
        lifecycle.begin_close()?;
        lifecycle.finalize_exit(|| Ok(()))?;
        assert!(lifecycle.exit_allowed()?);
        Ok(())
    }

    #[test]
    fn dropped_menu_task_does_not_deadlock_or_silently_allow_exit() -> Result<(), AppError> {
        let lifecycle = Arc::new(Lifecycle::default());
        lifecycle.mark_ready()?;
        let accepted = lifecycle.accept_menu_create()?;
        lifecycle.begin_close()?;
        drop(accepted);
        assert!(lifecycle.finalize_exit(|| Ok(())).is_err());
        assert!(!lifecycle.exit_allowed()?);
        Ok(())
    }
}
