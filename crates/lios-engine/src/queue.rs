//! The path from the engine to a view, built so a slow or stalled view cannot grow memory without bound.
//!
//! * [`event_channel`]: a bounded queue. Adjacent text deltas of one message are merged; once queued text passes the cap, further
//!   text of that turn is dropped and a [`UiEvent::Resync`] follows the turn's result so the view reloads the complete
//!   transcript from the engine. Of a running step's output only the newest is queued. Every other event is small and is never dropped, so nothing that needs an answer
//!   (an approval, a result, the final `Closed`) can be lost to overflow.
//! * [`Delivery`]: hands events to a view in sequence and stops handing out new ones while too much is unacknowledged, so a view
//!   that stopped rendering stops being fed instead of buffering in its own process.

use std::{
    collections::VecDeque,
    sync::{
        Arc, Condvar, Mutex, MutexGuard,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

use serde::Serialize;

use crate::ui_event::UiEvent;

/// Queued, not yet received, text. Past this, text for the current turn is dropped.
pub const DEFAULT_TEXT_CAP_BYTES: usize = 4 * 1024 * 1024;

struct State {
    items: VecDeque<UiEvent>,
    text_bytes: usize,
    dropping: bool,
    dropped_bytes: u64,
    closed: bool,
    receiver_gone: bool,
}

struct Inner {
    state: Mutex<State>,
    ready: Condvar,
    text_cap: usize,
}

impl Inner {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|p| p.into_inner())
    }
}

#[derive(Clone)]
pub struct EventSender(Arc<Inner>);

pub struct EventReceiver(Arc<Inner>);

pub fn event_channel(text_cap: usize) -> (EventSender, EventReceiver) {
    let inner = Arc::new(Inner {
        state: Mutex::new(State {
            items: VecDeque::new(),
            text_bytes: 0,
            dropping: false,
            dropped_bytes: 0,
            closed: false,
            receiver_gone: false,
        }),
        ready: Condvar::new(),
        text_cap,
    });
    (EventSender(Arc::clone(&inner)), EventReceiver(inner))
}

impl EventSender {
    pub fn send(&self, event: UiEvent) {
        let mut state = self.0.lock();
        if state.receiver_gone || state.closed {
            return;
        }
        match event {
            UiEvent::AssistantDelta { message_id, text } => {
                if state.dropping || state.text_bytes + text.len() > self.0.text_cap {
                    state.dropping = true;
                    state.dropped_bytes += text.len() as u64;
                    return;
                }
                state.text_bytes += text.len();
                if let Some(UiEvent::AssistantDelta {
                    message_id: last_id,
                    text: last_text,
                }) = state.items.back_mut()
                    && *last_id == message_id
                {
                    last_text.push_str(&text);
                } else {
                    state
                        .items
                        .push_back(UiEvent::AssistantDelta { message_id, text });
                }
            }
            // What a running step has given back so far: the newest says all, so one not yet received is replaced, not queued beside.
            UiEvent::ToolUpdate { ref id, .. } if let Some(waiting) = state.items.iter_mut().rev().find(|e| matches!(e, UiEvent::ToolUpdate { id: other, .. } if other == id)) => {
                *waiting = event;
            }
            other => {
                // The end of a step says it all.
                if let UiEvent::ToolEnd { id, .. } = &other
                    && let Some(at) = state.items.iter().rposition(|e| matches!(e, UiEvent::ToolUpdate { id: other, .. } if other == id))
                {
                    state.items.remove(at);
                }
                let ends_turn = matches!(other, UiEvent::PromptResult { .. });
                let closes = matches!(other, UiEvent::Closed);
                state.items.push_back(other);
                if ends_turn && state.dropping {
                    let dropped_bytes = std::mem::take(&mut state.dropped_bytes);
                    state.dropping = false;
                    state.items.push_back(UiEvent::Resync { dropped_bytes });
                }
                if closes {
                    state.closed = true;
                }
            }
        }
        drop(state);
        self.0.ready.notify_one();
    }
}

impl EventReceiver {
    fn pop(state: &mut State) -> Option<UiEvent> {
        let event = state.items.pop_front()?;
        if let UiEvent::AssistantDelta { text, .. } = &event {
            state.text_bytes -= text.len();
        }
        Some(event)
    }

    pub fn try_recv(&self) -> Option<UiEvent> {
        Self::pop(&mut self.0.lock())
    }

    /// Waits for the next event. `Err(())` on timeout. After `Closed` has been returned, returns timeouts only.
    pub fn recv_timeout(
        &self,
        timeout: Duration,
    ) -> Result<UiEvent, std::sync::mpsc::RecvTimeoutError> {
        let deadline = Instant::now() + timeout;
        let mut state = self.0.lock();
        loop {
            if let Some(event) = Self::pop(&mut state) {
                return Ok(event);
            }
            if state.closed {
                return Err(std::sync::mpsc::RecvTimeoutError::Disconnected);
            }
            let now = Instant::now();
            if now >= deadline {
                return Err(std::sync::mpsc::RecvTimeoutError::Timeout);
            }
            state = self
                .0
                .ready
                .wait_timeout(state, deadline - now)
                .unwrap_or_else(|p| p.into_inner())
                .0;
        }
    }

    /// Blocks until the next event; `None` once `Closed` has been delivered.
    pub fn recv(&self) -> Option<UiEvent> {
        loop {
            match self.recv_timeout(Duration::from_secs(3600)) {
                Ok(event) => return Some(event),
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return None,
            }
        }
    }

    pub fn iter(&self) -> impl Iterator<Item = UiEvent> + '_ {
        std::iter::from_fn(|| self.recv())
    }

    /// Bytes of streamed text waiting to be received. Exposed for tests and diagnostics.
    pub fn queued_text_bytes(&self) -> usize {
        self.0.lock().text_bytes
    }
}

impl Drop for EventReceiver {
    fn drop(&mut self) {
        let mut state = self.0.lock();
        state.receiver_gone = true;
        state.items.clear();
        state.text_bytes = 0;
    }
}

impl IntoIterator for EventReceiver {
    type Item = UiEvent;
    type IntoIter = std::vec::IntoIter<UiEvent>;

    /// Drains until `Closed`. Prefer [`EventReceiver::iter`] when events should be handled as they arrive.
    fn into_iter(self) -> Self::IntoIter {
        self.iter().collect::<Vec<_>>().into_iter()
    }
}

/// One event with its place in the stream; this is what a view receives.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Sequenced {
    pub seq: u64,
    #[serde(flatten)]
    pub event: UiEvent,
}

struct Window {
    next_seq: u64,
    unacked: VecDeque<(u64, usize)>,
    unacked_bytes: usize,
}

/// Feeds a view in order and pauses while it is too far behind.
pub struct Delivery {
    receiver: EventReceiver,
    window_bytes: usize,
    window: Mutex<Window>,
    moved: Condvar,
    cancelled: AtomicBool,
}

impl Delivery {
    pub fn new(receiver: EventReceiver, window_bytes: usize) -> Self {
        Self {
            receiver,
            window_bytes,
            window: Mutex::new(Window {
                next_seq: 1,
                unacked: VecDeque::new(),
                unacked_bytes: 0,
            }),
            moved: Condvar::new(),
            cancelled: AtomicBool::new(false),
        }
    }

    /// The next event for the view, or `None` after `Closed` or [`Delivery::cancel`]. Blocks while the view is behind.
    pub fn next(&self) -> Option<Sequenced> {
        {
            let mut window = self.window.lock().unwrap_or_else(|p| p.into_inner());
            while window.unacked_bytes >= self.window_bytes {
                if self.cancelled.load(Ordering::SeqCst) {
                    return None;
                }
                window = self
                    .moved
                    .wait_timeout(window, Duration::from_millis(100))
                    .unwrap_or_else(|p| p.into_inner())
                    .0;
            }
        }
        let event = loop {
            if self.cancelled.load(Ordering::SeqCst) {
                return None;
            }
            match self.receiver.recv_timeout(Duration::from_millis(100)) {
                Ok(event) => break event,
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return None,
            }
        };
        let mut window = self.window.lock().unwrap_or_else(|p| p.into_inner());
        let seq = window.next_seq;
        window.next_seq += 1;
        let cost = event.cost();
        window.unacked.push_back((seq, cost));
        window.unacked_bytes += cost;
        Some(Sequenced { seq, event })
    }

    /// The view has handled everything up to and including `seq`.
    pub fn ack(&self, seq: u64) {
        let mut window = self.window.lock().unwrap_or_else(|p| p.into_inner());
        while let Some(&(front, cost)) = window.unacked.front() {
            if front > seq {
                break;
            }
            window.unacked.pop_front();
            window.unacked_bytes -= cost;
        }
        drop(window);
        self.moved.notify_all();
    }

    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        self.moved.notify_all();
    }

    pub fn unacked_bytes(&self) -> usize {
        self.window
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .unacked_bytes
    }

    pub fn queued_text_bytes(&self) -> usize {
        self.receiver.queued_text_bytes()
    }
}

#[cfg(test)]
mod tests {
    use std::{sync::Arc, thread, time::Duration};

    use super::*;

    fn delta(id: &str, text: &str) -> UiEvent {
        UiEvent::AssistantDelta {
            message_id: Some(id.into()),
            text: text.into(),
        }
    }

    fn result() -> UiEvent {
        UiEvent::PromptResult {
            id: None,
            status: "completed".into(),
            settled: true,
            error: None,
        }
    }

    #[test]
    fn adjacent_deltas_of_one_message_merge_and_order_is_kept() {
        let (tx, rx) = event_channel(1024);
        tx.send(UiEvent::AgentStart);
        tx.send(delta("a", "Hel"));
        tx.send(delta("a", "lo"));
        tx.send(delta("b", "!"));
        tx.send(UiEvent::Notice {
            message: "n".into(),
        });
        tx.send(delta("b", "?"));
        let got: Vec<_> = std::iter::from_fn(|| rx.try_recv()).collect();
        assert_eq!(
            got,
            vec![
                UiEvent::AgentStart,
                delta("a", "Hello"),
                delta("b", "!"),
                UiEvent::Notice {
                    message: "n".into()
                },
                delta("b", "?")
            ]
        );
        assert_eq!(rx.queued_text_bytes(), 0);
    }

    #[test]
    fn overflow_drops_text_keeps_everything_else_and_asks_for_a_resync_after_the_result() {
        let (tx, rx) = event_channel(20);
        tx.send(delta("a", "12345678"));
        tx.send(delta("a", "toolongtoolong")); // would pass the cap: dropped, and the rest of the turn is dropped
        tx.send(delta("a", "x"));
        tx.send(UiEvent::ToolStart {
            view: None,
            id: "t".into(),
            name: "bash".into(),
            intent: None,
            audit_args: None,
        });
        tx.send(result());
        tx.send(delta("c", "ok"));
        tx.send(UiEvent::Closed);
        let got: Vec<_> = rx.iter().collect();
        assert_eq!(
            got,
            vec![
                delta("a", "12345678"),
                UiEvent::ToolStart {
                    view: None,
                    id: "t".into(),
                    name: "bash".into(),
                    intent: None,
                    audit_args: None,
                },
                result(),
                UiEvent::Resync { dropped_bytes: 15 },
                delta("c", "ok"),
                UiEvent::Closed,
            ]
        );
    }

    #[test]
    fn a_receiver_that_never_reads_cannot_grow_the_queue_past_the_cap() {
        let (tx, rx) = event_channel(64 * 1024);
        for _ in 0..10_000 {
            tx.send(delta("a", &"x".repeat(1024)));
        }
        assert!(rx.queued_text_bytes() <= 64 * 1024);
    }

    #[test]
    fn a_dropped_receiver_stops_the_queue_from_holding_anything() {
        let (tx, rx) = event_channel(1024);
        drop(rx);
        for _ in 0..1000 {
            tx.send(delta("a", "x"));
        }
        assert_eq!(tx.0.lock().items.len(), 0);
    }

    #[test]
    fn delivery_stops_feeding_a_view_that_does_not_acknowledge_and_resumes_when_it_does() {
        let (tx, rx) = event_channel(1024 * 1024);
        let delivery = Arc::new(Delivery::new(rx, 1000));
        for index in 0..200 {
            tx.send(UiEvent::Notice {
                message: format!("event {index}"),
            });
        }
        let seen = Arc::new(std::sync::atomic::AtomicU64::new(0));
        let (feeder, counter) = (Arc::clone(&delivery), Arc::clone(&seen));
        let worker = thread::spawn(move || {
            while feeder.next().is_some() {
                counter.fetch_add(1, Ordering::SeqCst);
            }
        });
        thread::sleep(Duration::from_millis(300));
        // 1000-byte window / ~72 bytes per event: a bounded number was handed out, then it stalled.
        let stalled_bytes = delivery.unacked_bytes();
        let stalled_count = seen.load(Ordering::SeqCst);
        assert!(
            (1000..1000 + 200).contains(&stalled_bytes),
            "{stalled_bytes}"
        );
        assert!(stalled_count < 20, "{stalled_count}");
        // A view that acknowledges steadily receives everything.
        let deadline = Instant::now() + Duration::from_secs(5);
        while seen.load(Ordering::SeqCst) < 200 {
            assert!(
                Instant::now() < deadline,
                "delivery did not resume after acknowledgement"
            );
            delivery.ack(u64::MAX);
            thread::sleep(Duration::from_millis(5));
        }
        delivery.cancel();
        worker.join().unwrap();
    }

    #[test]
    fn cancel_releases_a_blocked_feeder() {
        let (tx, rx) = event_channel(1024);
        let delivery = Arc::new(Delivery::new(rx, 1));
        tx.send(UiEvent::AgentStart);
        tx.send(UiEvent::AgentEnd);
        let feeder = Arc::clone(&delivery);
        let worker =
            thread::spawn(move || feeder.next().is_some() as u32 + feeder.next().is_some() as u32);
        thread::sleep(Duration::from_millis(150));
        delivery.cancel();
        assert_eq!(
            worker.join().unwrap(),
            1,
            "one event delivered, then the stalled feeder was released"
        );
    }

    #[test]
    fn a_step_that_prints_for_minutes_holds_one_update_and_its_end_and_the_answer_arrive() {
        let (tx, rx) = event_channel(1024);
        let update = |id: &str, n: usize| UiEvent::ToolUpdate { view: Some(serde_json::json!({"result": {"n": n, "text": "x".repeat(200_000)}})), id: id.into() };
        tx.send(update("other", 0));
        for n in 0..300 {
            tx.send(update("c1", n));
        }
        let waiting: Vec<UiEvent> = rx.0.lock().items.iter().cloned().collect();
        assert_eq!(waiting, vec![update("other", 0), update("c1", 299)]);
        assert!(waiting[1].cost() > 200_000, "the window's flow control sees its size");
        tx.send(UiEvent::ToolEnd { view: None, id: "c1".into(), name: "bash".into(), is_error: false, audit_output: None, sources: vec![], images: vec![] });
        tx.send(delta("a", "the answer"));
        tx.send(result());
        let got: Vec<_> = std::iter::from_fn(|| rx.try_recv()).collect();
        assert_eq!(got.len(), 4, "{:?}", got.iter().map(|e| e.cost()).collect::<Vec<_>>());
        assert!(matches!(&got[1], UiEvent::ToolEnd { id, .. } if id == "c1") && got[2] == delta("a", "the answer") && matches!(got[3], UiEvent::PromptResult { .. }));
    }
}
