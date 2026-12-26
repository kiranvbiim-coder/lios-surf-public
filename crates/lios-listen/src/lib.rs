//! Records the microphone into a WAV file. The rules of when it stops are here, apart from the microphone, so that they can be tried with made-up sound.

use std::{
    fs,
    io::{self, Seek, SeekFrom, Write},
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
        mpsc::{Receiver, RecvTimeoutError},
    },
    time::{Duration, Instant, SystemTime},
};

/// What is kept: mono, 16 bit, at this rate (about 115 MB an hour), which speech to words needs.
pub const RATE: u32 = 16_000;
/// The longest one recording may become, also with "go on".
pub const LONGEST: Duration = Duration::from_secs(4 * 3600);
/// Added by each press of "Go on".
pub const MORE: Duration = Duration::from_secs(30 * 60);
/// So much must stay free on the disk.
pub const LEAST_FREE: u64 = 2 << 30;
const WINDOW_SILENT: Duration = Duration::from_secs(60);
const SOUND_SILENT: Duration = Duration::from_secs(10);
const SLEPT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Why {
    Stopped,
    Length,
    Asleep,
    WindowGone,
    MicrophoneGone,
    DiskFull,
    CouldNotWrite,
}

impl Why {
    #[must_use]
    pub fn words(self) -> &'static str {
        match self {
            Why::Stopped => "You stopped it.",
            Why::Length => "It stopped by itself at the length you chose.",
            Why::Asleep => "It stopped because this computer went to sleep.",
            Why::WindowGone => "It stopped because the window of LiOS no longer answered.",
            Why::MicrophoneGone => "It stopped because the microphone no longer gave sound.",
            Why::DiskFull => "It stopped because the disk is nearly full.",
            Why::CouldNotWrite => "It stopped because the file could not be written.",
        }
    }
}

/// What the person and the window say to a running recording. Times in milliseconds since it began.
#[derive(Debug, Default)]
pub struct Told {
    pub stop: AtomicU64,
    pub more: AtomicU64,
    /// When the window last answered.
    pub answered: AtomicU64,
    /// Said by the recording: nothing is coming in (1), and how loud the last moments were, 0 to 100.
    pub silent: AtomicU64,
    pub level: AtomicU64,
}

/// Whether sound comes in. A microphone without the permission, or one switched off, gives exact zeros and no error.
#[derive(Default)]
pub struct Hearing {
    last_sound: Duration,
    last_loud: Duration,
}

/// Below this, out of 32767, is no voice.
const QUIET: u16 = 100;

impl Hearing {
    /// Takes what came at `ran`; true: say that nothing is coming in (10 s of zeros, or a minute of almost nothing).
    pub fn take(&mut self, ran: Duration, samples: &[i16]) -> bool {
        let peak = samples.iter().map(|s| s.unsigned_abs()).max().unwrap_or(0);
        if peak > 0 {
            self.last_sound = ran;
        }
        if peak >= QUIET {
            self.last_loud = ran;
        }
        ran.saturating_sub(self.last_sound) >= Duration::from_secs(10) || ran.saturating_sub(self.last_loud) >= Duration::from_secs(60)
    }
}

/// The limits, looked at with a clock that is handed in.
pub struct Watch {
    pub length: Duration,
    heard: Duration,
    wall: (SystemTime, Duration),
}

impl Watch {
    #[must_use]
    pub fn new(length: Duration, now: SystemTime) -> Self {
        Self { length: length.min(LONGEST), heard: Duration::ZERO, wall: (now, Duration::ZERO) }
    }

    /// `ran`: how long it has run by the clock that stands still in sleep; `now`: the wall's clock.
    pub fn look(&mut self, ran: Duration, now: SystemTime, told: &Told, sound: bool, free: Option<u64>) -> Option<Why> {
        for _ in 0..told.more.swap(0, Ordering::SeqCst) {
            self.length = (self.length + MORE).min(LONGEST);
        }
        if sound {
            self.heard = ran;
        }
        let slept = now.duration_since(self.wall.0).unwrap_or_default().saturating_sub(ran.saturating_sub(self.wall.1)) > SLEPT;
        self.wall = (now, ran);
        let answered = Duration::from_millis(told.answered.load(Ordering::SeqCst));
        if told.stop.load(Ordering::SeqCst) != 0 {
            Some(Why::Stopped)
        } else if slept {
            Some(Why::Asleep)
        } else if ran >= self.length {
            Some(Why::Length)
        } else if ran.saturating_sub(answered) > WINDOW_SILENT {
            Some(Why::WindowGone)
        } else if ran.saturating_sub(self.heard) > SOUND_SILENT {
            Some(Why::MicrophoneGone)
        } else if free.is_some_and(|free| free < LEAST_FREE) {
            Some(Why::DiskFull)
        } else {
            None
        }
    }
}

/// A WAV file whose header is kept right, so that what a crash leaves can still be played.
pub struct Wav {
    file: fs::File,
    bytes: u32,
}

impl Wav {
    /// A new file only this user can read. One that is there is never written over.
    pub fn create(path: &Path) -> io::Result<Self> {
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut wav = Self { file: options.open(path)?, bytes: 0 };
        wav.head()?;
        Ok(wav)
    }

    fn head(&mut self) -> io::Result<()> {
        let mut head = Vec::with_capacity(44);
        head.extend_from_slice(b"RIFF");
        head.extend_from_slice(&(36 + self.bytes).to_le_bytes());
        head.extend_from_slice(b"WAVEfmt ");
        for part in [16u32.to_le_bytes(), [1, 0, 1, 0], RATE.to_le_bytes(), (RATE * 2).to_le_bytes(), [2, 0, 16, 0]] {
            head.extend_from_slice(&part);
        }
        head.extend_from_slice(b"data");
        head.extend_from_slice(&self.bytes.to_le_bytes());
        self.file.seek(SeekFrom::Start(0))?;
        self.file.write_all(&head)?;
        self.file.seek(SeekFrom::End(0))?;
        Ok(())
    }

    pub fn write(&mut self, samples: &[i16]) -> io::Result<()> {
        let bytes: Vec<u8> = samples.iter().flat_map(|s| s.to_le_bytes()).collect();
        self.file.write_all(&bytes)?;
        self.bytes = self.bytes.saturating_add(bytes.len() as u32);
        Ok(())
    }

    pub fn keep_right(&mut self) -> io::Result<()> {
        self.head()?;
        self.file.sync_data()
    }
}

/// Sound at any rate, any number of channels, brought to one channel at `RATE`: each kept sample is the mean of those it covers.
pub struct Down {
    from: u32,
    channels: usize,
    sum: f32,
    count: u32,
    at: u64,
}

impl Down {
    #[must_use]
    pub fn new(from: u32, channels: u16) -> Self {
        Self { from: from.max(1), channels: usize::from(channels.max(1)), sum: 0.0, count: 0, at: 0 }
    }

    pub fn take(&mut self, sound: &[f32], out: &mut Vec<i16>) {
        for frame in sound.chunks_exact(self.channels) {
            self.sum += frame.iter().sum::<f32>() / self.channels as f32;
            self.count += 1;
            self.at += u64::from(RATE);
            while self.at >= u64::from(self.from) {
                self.at -= u64::from(self.from);
                out.push((self.sum / self.count.max(1) as f32 * 32_767.0).clamp(-32_768.0, 32_767.0) as i16);
                if self.at < u64::from(self.from) {
                    (self.sum, self.count) = (0.0, 0);
                }
            }
        }
    }
}

/// Writes what comes until a limit says stop. `free`: what is left on the disk.
pub fn run(mut wav: Wav, sound: Receiver<Vec<i16>>, told: &Arc<Told>, length: Duration, free: impl Fn() -> Option<u64>) -> Why {
    let (began, mut watch) = (Instant::now(), Watch::new(length, SystemTime::now()));
    let (mut saved, mut hearing) = (Instant::now(), Hearing::default());
    let why = loop {
        let came = match sound.recv_timeout(Duration::from_millis(500)) {
            Ok(samples) => {
                if wav.write(&samples).is_err() {
                    break Why::CouldNotWrite;
                }
                told.silent.store(u64::from(hearing.take(began.elapsed(), &samples)), Ordering::SeqCst);
                let peak = samples.iter().map(|s| u64::from(s.unsigned_abs())).max().unwrap_or(0);
                told.level.store(peak * 100 / 32_768, Ordering::SeqCst);
                true
            }
            Err(RecvTimeoutError::Timeout) => false,
            Err(RecvTimeoutError::Disconnected) => break Why::MicrophoneGone,
        };
        let slow = saved.elapsed() > Duration::from_secs(5);
        if slow {
            saved = Instant::now();
            if wav.keep_right().is_err() {
                break Why::CouldNotWrite;
            }
        }
        if let Some(why) = watch.look(began.elapsed(), SystemTime::now(), told, came, if slow { free() } else { None }) {
            break why;
        }
    };
    let _ = wav.keep_right(); // ignored: what was written before stays playable
    why
}

/// The microphone of this computer. The sound stops coming when what this gives back is dropped. It stays on the thread that asked.
#[cfg(any(target_os = "macos", windows))]
pub fn microphone() -> Result<(cpal::Stream, Receiver<Vec<i16>>), String> {
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    let no = |e: cpal::Error| format!("The microphone could not be opened: {e}.");
    let device = cpal::default_host().default_input_device().ok_or("This computer has no microphone.")?;
    let supported = device.default_input_config().map_err(no)?;
    let config = supported.config();
    let (send, got) = std::sync::mpsc::channel();
    let mut down = Down::new(config.sample_rate, config.channels);
    let mut give = move |sound: &[f32]| {
        let mut out = Vec::new();
        down.take(sound, &mut out);
        let _ = send.send(out); // ignored: the recording has ended
    };
    // A device that goes away stops giving sound; the watch ends the recording for that.
    let failed = |e: cpal::Error| eprintln!("microphone: {e}");
    let stream = match supported.sample_format() {
        cpal::SampleFormat::F32 => device.build_input_stream(config, move |data: &[f32], _| give(data), failed, None),
        cpal::SampleFormat::I16 => device.build_input_stream(config, move |data: &[i16], _| give(&data.iter().map(|s| f32::from(*s) / 32_768.0).collect::<Vec<_>>()), failed, None),
        other => return Err(format!("This microphone gives sound in a form LiOS does not read ({other}).")),
    }
    .map_err(no)?;
    stream.play().map_err(no)?;
    Ok((stream, got))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    fn told(answered: u64) -> Told {
        let t = Told::default();
        t.answered.store(answered, Ordering::SeqCst);
        t
    }

    #[test]
    fn it_stops_at_the_length_after_sleep_and_without_answers_but_not_for_a_quiet_hidden_window() {
        let t0 = SystemTime::UNIX_EPOCH + Duration::from_secs(1_000_000);
        let sec = Duration::from_secs;
        let mut watch = Watch::new(sec(3600), t0);
        // Ten minutes with the window minimised: it still answers when asked, each 30 s.
        for s in (1..=600).step_by(5) {
            let w = told((s - s % 30) * 1000);
            assert_eq!(watch.look(sec(s), t0 + sec(s), &w, true, Some(u64::MAX)), None, "at {s}");
        }
        assert_eq!(watch.look(sec(601), t0 + sec(900), &told(600_000), true, None), Some(Why::Asleep));
        assert_eq!(watch.look(sec(602), t0 + sec(901), &told(500_000), true, None), Some(Why::WindowGone));
        let w = told(3_599_000);
        w.more.store(1, Ordering::SeqCst);
        assert_eq!(watch.look(sec(3600), t0 + sec(3899), &w, true, None), None, "30 more were pressed");
        assert_eq!(watch.length, sec(5400));
        w.more.store(20, Ordering::SeqCst);
        assert_eq!(watch.look(sec(3601), t0 + sec(3900), &w, true, None), None);
        assert_eq!(watch.length, LONGEST);
        assert_eq!(watch.look(sec(3612), t0 + sec(3911), &w, false, None), Some(Why::MicrophoneGone));
        assert_eq!(watch.look(sec(3613), t0 + sec(3912), &w, true, Some(1)), Some(Why::DiskFull));
    }

    #[test]
    fn zeros_and_near_silence_are_said_and_a_voice_takes_it_back() {
        let (mut hearing, sec) = (Hearing::default(), Duration::from_secs);
        assert!(!hearing.take(sec(9), &[0; 4]));
        assert!(hearing.take(sec(10), &[0; 4]));
        assert!(!hearing.take(sec(11), &[3000]));
        assert!((12..71).all(|s| !hearing.take(sec(s), &[5, -5])));
        assert!(hearing.take(sec(71), &[5, -5]));
        assert!(!hearing.take(sec(72), &[-9000]));
    }

    #[test]
    fn made_up_sound_becomes_a_file_that_plays_after_a_crash_and_is_nobody_elses() {
        let dir = std::env::temp_dir().join(format!("lios-listen-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("a.wav");
        let mut out = Vec::new();
        Down::new(48_000, 2).take(&vec![0.5; 48_000 * 2], &mut out);
        assert_eq!((out.len(), out[0]), (16_000, 16_383));
        let mut wav = Wav::create(&path).unwrap();
        wav.write(&out).unwrap();
        wav.keep_right().unwrap();
        drop(wav); // as a crash leaves it
        let file = fs::read(&path).unwrap();
        assert_eq!((&file[..4], file.len(), u32::from_le_bytes(file[40..44].try_into().unwrap())), (&b"RIFF"[..], 44 + 32_000, 32_000));
        #[cfg(unix)]
        assert_eq!(std::os::unix::fs::PermissionsExt::mode(&fs::metadata(&path).unwrap().permissions()) & 0o777, 0o600);
        assert!(Wav::create(&path).is_err(), "never written over");
        // Stop ends a run.
        let told = Arc::new(Told::default());
        told.stop.store(1, Ordering::SeqCst);
        let (send, got) = mpsc::channel();
        send.send(vec![1; 10]).unwrap();
        assert_eq!(run(Wav::create(&dir.join("b.wav")).unwrap(), got, &told, Duration::from_secs(60), || None), Why::Stopped);
        let _ = fs::remove_dir_all(dir);
    }
}
