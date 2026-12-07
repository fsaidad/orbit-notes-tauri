use crate::model::AppError;
use std::{
    fs::{self, File, OpenOptions, TryLockError},
    path::Path,
};

/// Owns the OS lock for the whole application lifetime. Never delete the lock
/// file: replacing its inode would let another process lock a different file.
pub struct InstanceGuard {
    _file: File,
}

impl InstanceGuard {
    pub fn acquire(directory: &Path) -> Result<Self, AppError> {
        fs::create_dir_all(directory)
            .map_err(|error| AppError::io("Не удалось создать каталог приложения", error))?;
        let file = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(directory.join("notes.lock"))
            .map_err(|error| AppError::io("Не удалось открыть блокировку приложения", error))?;
        match file.try_lock() {
            Ok(()) => Ok(Self { _file: file }),
            Err(TryLockError::WouldBlock) => Err(AppError::new(
                "already_running",
                "Orbit Notes уже запущен. Используйте открытое окно приложения.",
            )),
            Err(TryLockError::Error(error)) => Err(AppError::io(
                "Не удалось заблокировать хранилище приложения",
                error,
            )),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    const CHILD_DIRECTORY: &str = "ORBIT_NOTES_LOCK_TEST_DIRECTORY";

    #[test]
    fn probe_parent_instance_lock() -> Result<(), Box<dyn std::error::Error>> {
        let Some(directory) = std::env::var_os(CHILD_DIRECTORY) else {
            return Ok(());
        };
        let error = match InstanceGuard::acquire(Path::new(&directory)) {
            Ok(_) => return Err("The child process acquired its parent's instance lock".into()),
            Err(error) => error,
        };
        assert_eq!(error.code, "already_running");
        Ok(())
    }

    #[test]
    fn excludes_another_process_and_releases_on_drop() -> Result<(), Box<dyn std::error::Error>> {
        let directory = tempfile::tempdir()?;
        let guard = InstanceGuard::acquire(directory.path())?;
        let child = Command::new(std::env::current_exe()?)
            .args([
                "--exact",
                "single_instance::tests::probe_parent_instance_lock",
                "--nocapture",
            ])
            .env(CHILD_DIRECTORY, directory.path())
            .output()?;
        assert!(
            child.status.success(),
            "Child lock check failed: {}{}",
            String::from_utf8_lossy(&child.stdout),
            String::from_utf8_lossy(&child.stderr),
        );
        drop(guard);
        assert!(directory.path().join("notes.lock").exists());
        let _reopened = InstanceGuard::acquire(directory.path())?;
        Ok(())
    }
}
