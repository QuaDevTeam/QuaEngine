//! The priority of a real audio thread. It decides on which cores and at which clock the
//! work runs.

/// Ask for the policy that CoreAudio gives its threads.
#[cfg(target_vendor = "apple")]
#[allow(deprecated)] // libc points to another crate for the time base.
pub fn become_audio_thread(period: f64) -> &'static str {
    use libc::{
        integer_t, mach_timebase_info, pthread_mach_thread_np, pthread_self, thread_policy_set,
        thread_time_constraint_policy_data_t, KERN_SUCCESS, THREAD_TIME_CONSTRAINT_POLICY,
        THREAD_TIME_CONSTRAINT_POLICY_COUNT,
    };
    // Safety: plain system calls on the current thread with a matching structure.
    let result = unsafe {
        let mut base = std::mem::zeroed();
        mach_timebase_info(&mut base);
        let ticks =
            |seconds: f64| (seconds * 1e9 * f64::from(base.denom) / f64::from(base.numer)) as u32;
        let mut policy = thread_time_constraint_policy_data_t {
            period: ticks(period),
            computation: ticks(period * 0.5),
            constraint: ticks(period),
            preemptible: 1,
        };
        thread_policy_set(
            pthread_mach_thread_np(pthread_self()),
            THREAD_TIME_CONSTRAINT_POLICY as u32,
            std::ptr::from_mut(&mut policy).cast::<integer_t>(),
            THREAD_TIME_CONSTRAINT_POLICY_COUNT,
        )
    };
    if result == KERN_SUCCESS {
        "real-time thread"
    } else {
        "normal thread"
    }
}

/// Android gives real-time threads only to its audio service, so this is the next best.
#[cfg(any(target_os = "android", target_os = "linux"))]
pub fn become_audio_thread(_period: f64) -> &'static str {
    // Safety: a plain system call; 0 stands for the current thread.
    if unsafe { libc::setpriority(libc::PRIO_PROCESS, 0, -19) } == 0 {
        "high-priority thread"
    } else {
        "normal thread"
    }
}
