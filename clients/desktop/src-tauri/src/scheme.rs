//! Registers magpie:// addresses in Windows, so the browser can hand a sign-in back to the app.
//! The installer does this too, but the app from the ZIP file has no installer and may be moved.

use std::{env, fs, io, path::Path};

use windows_registry::{CLASSES_ROOT, CURRENT_USER};

/// Makes this copy of the app open the scheme's addresses. Writes nothing if it already does.
pub fn ensure_registered(scheme: &str) -> io::Result<()> {
    let exe = env::current_exe()?;
    if opens_with(scheme, &exe) {
        return Ok(());
    }
    // For this Windows account, as the installer does.
    let key = CURRENT_USER.create(format!("Software\\Classes\\{scheme}"))?;
    key.set_string("", "URL:Magpie")?;
    key.set_string("URL Protocol", "")?;
    key.create("shell\\open\\command")?.set_string("", format!("\"{}\" \"%1\"", exe.display()))?;
    Ok(())
}

fn opens_with(scheme: &str, exe: &Path) -> bool {
    let command = CLASSES_ROOT.open(format!("{scheme}\\shell\\open\\command")).and_then(|key| key.get_string(""));
    let Ok(command) = command else { return false };
    let Some(registered) = program(&command) else { return false };
    // Compares the files, because the installer may write short names like C:\Users\JOHNDO~1.
    matches!((fs::canonicalize(registered), fs::canonicalize(exe)), (Ok(a), Ok(b)) if a == b)
}

/// The program in a command like `"C:\Magpie\Magpie.exe" "%1"`.
fn program(command: &str) -> Option<&str> {
    command.strip_prefix('"')?.split('"').next()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registers_this_copy_of_the_app() {
        let scheme = format!("magpie-test-{}", std::process::id());
        let key = format!("Software\\Classes\\{scheme}");
        let exe = env::current_exe().unwrap();

        let before = opens_with(&scheme, &exe);
        let first = ensure_registered(&scheme);
        let after_first = opens_with(&scheme, &exe);
        // Another copy, which is gone by now.
        let moved = CURRENT_USER.create(format!("{key}\\shell\\open\\command")).and_then(|k| k.set_string("", r#""C:\gone\Magpie.exe" "%1""#));
        let after_move = opens_with(&scheme, &exe);
        let second = ensure_registered(&scheme);
        let after_second = opens_with(&scheme, &exe);
        // Before the assertions, so nothing stays behind when one fails.
        CURRENT_USER.remove_tree(&key).unwrap();

        first.unwrap();
        moved.unwrap();
        second.unwrap();
        assert_eq!([before, after_first, after_move, after_second], [false, true, false, true]);
    }
}
