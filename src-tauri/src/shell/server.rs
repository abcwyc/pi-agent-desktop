use std::{
    io,
    process::{Child, Command},
    sync::Mutex,
};

#[cfg(windows)]
use std::{
    io::Write,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    process::Stdio,
};
#[cfg(unix)]
use std::{
    thread,
    time::{Duration, Instant},
};

pub struct DesktopServer {
    child: Mutex<Option<ServerProcess>>,
}

struct ServerProcess {
    child: Child,
    #[cfg(windows)]
    job: Option<OwnedHandle>,
}

/// When true, closing the main window quits the app; otherwise it hides to tray.
pub struct CloseQuits(pub Mutex<bool>);

pub struct DesktopApiToken(pub String);

impl DesktopServer {
    #[cfg(not(feature = "custom-protocol"))]
    pub fn empty() -> Self {
        Self {
            child: Mutex::new(None),
        }
    }

    pub fn spawn(command: &mut Command) -> io::Result<Self> {
        #[cfg(windows)]
        command
            .env("PI_DESKTOP_WAIT_FOR_JOB", "1")
            .stdin(Stdio::piped());

        let child = command.spawn()?;
        #[cfg(windows)]
        let process = {
            let mut child = child;
            let job = match server_job(&child) {
                Ok(job) => Some(job),
                Err(error) => {
                    // A restrictive enclosing job can deny nested jobs. Keep the
                    // server usable and fall back to its process handle on exit.
                    eprintln!("Could not assign Pi server to a Windows job: {error}");
                    None
                }
            };
            let mut stdin = child.stdin.take().expect("piped server stdin");
            if let Err(error) = stdin.write_all(&[1]) {
                let _ = child.kill();
                let _ = child.wait();
                return Err(error);
            }
            ServerProcess { child, job }
        };
        #[cfg(unix)]
        let process = ServerProcess { child };
        Ok(Self {
            child: Mutex::new(Some(process)),
        })
    }

    pub fn try_wait_child(&self) -> io::Result<Option<std::process::ExitStatus>> {
        let Ok(mut guard) = self.child.lock() else {
            return Ok(None);
        };
        match guard.as_mut() {
            Some(process) => process.child.try_wait(),
            None => Ok(None),
        }
    }

    pub fn stop(&self) {
        let Ok(mut guard) = self.child.lock() else {
            return;
        };
        let Some(process) = guard.take() else { return };
        #[cfg(unix)]
        terminate_process_tree(process.child);
        #[cfg(windows)]
        if let Some(job) = process.job {
            // Closing our sole handle also reaps descendants if Node exited first.
            drop(job);
        } else {
            let mut child = process.child;
            let _ = child.kill();
        }
    }
}

#[cfg(windows)]
fn server_job(child: &Child) -> io::Result<OwnedHandle> {
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    // SAFETY: null security attributes give us a non-inheritable handle to
    // a new unnamed job. Transfer its single reference to OwnedHandle.
    let raw = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
    if raw.is_null() {
        return Err(io::Error::last_os_error());
    }
    let job = unsafe { OwnedHandle::from_raw_handle(raw) };
    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    // SAFETY: both handles are live and the buffer matches the information class.
    unsafe {
        if SetInformationJobObject(
            job.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            std::ptr::from_ref(&limits).cast(),
            std::mem::size_of_val(&limits) as u32,
        ) == 0
            || AssignProcessToJobObject(job.as_raw_handle(), child.as_raw_handle()) == 0
        {
            return Err(io::Error::last_os_error());
        }
    }
    Ok(job)
}

#[cfg(unix)]
fn terminate_process_tree(mut child: Child) {
    let pid = child.id();
    unsafe {
        // The Node server owns its process group, so this also stops any
        // agent/tool subprocesses that are active when the App quits.
        libc::kill(-(pid as i32), libc::SIGTERM);
    }

    // Reap on a detached thread so the quit/exit path never blocks on the
    // Node server's shutdown. The packaged server installs no SIGTERM
    // handler, so it normally dies immediately, but any child that ignores
    // SIGTERM must not stall the UI for the full grace window. If the main
    // process exits before this thread finishes, the server's own parent
    // watchdog (desktop/server-launcher.cjs) exits it within ~1 s, so no
    // orphan is left behind either way.
    thread::spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(2);
        while Instant::now() < deadline {
            match child.try_wait() {
                Ok(Some(_)) => return,
                Ok(None) => thread::sleep(Duration::from_millis(50)),
                Err(_) => return,
            }
        }

        unsafe {
            libc::kill(-(pid as i32), libc::SIGKILL);
        }
        let _ = child.kill();
        let _ = child.wait();
    });
}

impl Drop for DesktopServer {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};
    use std::os::windows::process::CommandExt;
    use windows_sys::Win32::{
        Foundation::WAIT_OBJECT_0,
        System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE},
    };

    #[test]
    fn stop_reaps_the_entire_windows_server_job() {
        // Mirror the launcher's ready byte, then start a long-lived grandchild.
        // Both fixtures self-expire even if an assertion fails.
        let mut command = Command::new("node.exe");
        command
            .creation_flags(0x0800_0000)
            .stdout(Stdio::piped())
            .arg("-e")
            .arg(
                r#"
                const ready = Buffer.alloc(1);
                require('node:fs').readSync(0, ready, 0, 1, null);
                if (ready[0] !== 1) process.exit(2);
                const child = require('node:child_process').spawn(
                    process.execPath, ['-e', 'setTimeout(() => {}, 15000)'],
                    { stdio: 'ignore', windowsHide: true }
                );
                console.log(child.pid);
            "#,
            );
        let server = DesktopServer::spawn(&mut command).unwrap();
        let stdout = {
            let mut guard = server.child.lock().unwrap();
            let process = guard.as_mut().unwrap();
            assert!(process.job.is_some());
            process.child.stdout.take().unwrap()
        };
        let pid = BufReader::new(stdout)
            .lines()
            .next()
            .unwrap()
            .unwrap()
            .parse::<u32>()
            .unwrap();
        // SAFETY: request only wait access and take ownership of the returned handle.
        let raw = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
        assert!(!raw.is_null());
        let grandchild = unsafe { OwnedHandle::from_raw_handle(raw) };
        assert!(server.try_wait_child().unwrap().is_none());
        server.stop();
        server.stop();
        // SAFETY: grandchild owns the handle throughout this bounded wait.
        assert_eq!(
            unsafe { WaitForSingleObject(grandchild.as_raw_handle(), 5000) },
            WAIT_OBJECT_0
        );
    }
}
