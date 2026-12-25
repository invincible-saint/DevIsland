use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex, OnceLock};

use windows::Win32::System::Power::{
    SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED,
    EXECUTION_STATE,
};

static KEEP_AWAKE_ENABLED: AtomicBool = AtomicBool::new(false);

type PowerCommand = (bool, mpsc::Sender<Result<bool, String>>);

static POWER_TX: OnceLock<Mutex<mpsc::SyncSender<PowerCommand>>> = OnceLock::new();

pub fn execution_state_for_keep_awake(enabled: bool) -> EXECUTION_STATE {
    if enabled {
        ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED
    } else {
        ES_CONTINUOUS
    }
}

fn power_sender() -> &'static Mutex<mpsc::SyncSender<PowerCommand>> {
    POWER_TX.get_or_init(|| {
        let (tx, rx) = mpsc::sync_channel::<PowerCommand>(8);
        std::thread::Builder::new()
            .name("devisland-power".to_string())
            .spawn(move || {
                while let Ok((enabled, reply)) = rx.recv() {
                    let flags = execution_state_for_keep_awake(enabled);
                    let prev = unsafe { SetThreadExecutionState(flags) };
                    let res = if prev.0 == 0 {
                        Err("SetThreadExecutionState failed".to_string())
                    } else {
                        KEEP_AWAKE_ENABLED.store(enabled, Ordering::SeqCst);
                        Ok(enabled)
                    };
                    let _ = reply.send(res);
                }
                // Ensure execution state is reset if channel closes
                unsafe {
                    let _ = SetThreadExecutionState(ES_CONTINUOUS);
                }
                KEEP_AWAKE_ENABLED.store(false, Ordering::SeqCst);
            })
            .expect("failed to spawn power worker thread");

        Mutex::new(tx)
    })
}

pub fn set_keep_awake(enabled: bool) -> Result<bool, String> {
    let (reply_tx, reply_rx) = mpsc::channel();
    {
        let sender = power_sender()
            .lock()
            .map_err(|_| "Power worker lock poisoned".to_string())?;
        sender
            .send((enabled, reply_tx))
            .map_err(|_| "Power worker thread unavailable".to_string())?;
    }

    reply_rx
        .recv()
        .map_err(|_| "Power worker thread closed before replying".to_string())?
}

pub fn reset_keep_awake() {
    if KEEP_AWAKE_ENABLED.load(Ordering::SeqCst) {
        let _ = set_keep_awake(false);
    }
}

#[cfg(test)]
mod tests {
    use super::execution_state_for_keep_awake;
    use windows::Win32::System::Power::{ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED};

    #[test]
    fn builds_correct_execution_state_flags() {
        assert_eq!(
            execution_state_for_keep_awake(true),
            ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED
        );
        assert_eq!(execution_state_for_keep_awake(false), ES_CONTINUOUS);
    }
}
