#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if let Err(error) = orbit_notes_lib::run() {
        eprintln!("Не удалось запустить Orbit Notes: {error}");
        std::process::exit(1);
    }
}
