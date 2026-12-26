//! G1.2: a view that stops processing for 15 seconds while the engine keeps producing. Memory stays bounded, nothing that
//! needs an answer is lost or reordered, and the loss of streamed text is reported so the view can reload it.

use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use lios_engine::{Delivery, Sequenced, UiEvent, event_channel};

const CAP: usize = 1024 * 1024;
const WINDOW: usize = 256 * 1024;
const STALL: Duration = Duration::from_secs(15);

#[test]
fn a_fifteen_second_stall_is_bounded_ordered_and_recoverable() {
    let (sender, receiver) = event_channel(CAP);
    let delivery = Arc::new(Delivery::new(receiver, WINDOW));
    let done = Arc::new(AtomicBool::new(false));
    let produced_text = Arc::new(AtomicU64::new(0));

    // The engine: turns of text, each with a tool step that stands in for an approval request, and a result.
    let producer = {
        let (done, produced_text) = (Arc::clone(&done), Arc::clone(&produced_text));
        thread::spawn(move || {
            let began = Instant::now();
            let mut turn = 0u32;
            while began.elapsed() < STALL + Duration::from_secs(2) {
                sender.send(UiEvent::AgentStart);
                sender.send(UiEvent::ToolStart {
                    view: None,
                    id: format!("approval-{turn}"),
                    name: "write".into(),
                    intent: None,
                    audit_args: None,
                });
                for _ in 0..32 {
                    let text = "x".repeat(16 * 1024);
                    produced_text.fetch_add(text.len() as u64, Ordering::SeqCst);
                    sender.send(UiEvent::AssistantDelta {
                        message_id: Some(format!("m{turn}")),
                        text,
                    });
                    thread::sleep(Duration::from_millis(5));
                }
                sender.send(UiEvent::PromptResult {
                    id: Some(turn.to_string()),
                    status: "completed".into(),
                    settled: true,
                    error: None,
                });
                turn += 1;
            }
            sender.send(UiEvent::Closed);
            done.store(true, Ordering::SeqCst);
            turn
        })
    };

    // The shell's forwarder: pulls from the host and hands events to the view's process, which holds them in an inbox
    // until the view gets round to them. A stalled WebView's memory is exactly this inbox.
    let inbox: Arc<Mutex<Vec<Sequenced>>> = Arc::default();
    let forwarder = {
        let (delivery, inbox) = (Arc::clone(&delivery), Arc::clone(&inbox));
        thread::spawn(move || {
            while let Some(event) = delivery.next() {
                inbox.lock().unwrap().push(event);
            }
        })
    };
    let inbox_bytes = |inbox: &Mutex<Vec<Sequenced>>| {
        inbox
            .lock()
            .unwrap()
            .iter()
            .map(|e| e.event.cost())
            .sum::<usize>()
    };

    let mut seen: Vec<Sequenced> = Vec::new();
    let handle_inbox = |seen: &mut Vec<Sequenced>| {
        let batch: Vec<Sequenced> = std::mem::take(&mut *inbox.lock().unwrap());
        if let Some(last) = batch.last() {
            delivery.ack(last.seq);
        }
        seen.extend(batch);
    };

    // Healthy phase: the view keeps up for one second.
    let healthy = Instant::now();
    while healthy.elapsed() < Duration::from_secs(1) {
        handle_inbox(&mut seen);
        thread::sleep(Duration::from_millis(10));
    }
    // Stalled phase: the view handles nothing and acknowledges nothing for the full 15 seconds, while the host keeps producing.
    let (mut peak_inbox, mut peak_queued, mut peak_unacked) = (0usize, 0usize, 0usize);
    let stalled = Instant::now();
    while stalled.elapsed() < STALL {
        peak_inbox = peak_inbox.max(inbox_bytes(&inbox));
        peak_queued = peak_queued.max(delivery.queued_text_bytes());
        peak_unacked = peak_unacked.max(delivery.unacked_bytes());
        thread::sleep(Duration::from_millis(10));
    }
    let one_event = 16 * 1024 + 128;
    assert!(
        peak_inbox <= WINDOW + one_event,
        "the stalled view was sent {peak_inbox} bytes"
    );
    assert!(
        peak_unacked <= WINDOW + one_event,
        "unacknowledged data reached {peak_unacked}"
    );
    assert!(
        peak_queued <= CAP,
        "the host queued {peak_queued} bytes of text for a stalled view"
    );
    assert!(
        peak_inbox > 0 && peak_queued > CAP / 2,
        "the test did not actually build a backlog"
    );

    // Recovery: the view catches up and acknowledges until the stream ends.
    let recovery = Instant::now();
    while !seen.last().is_some_and(|e| e.event == UiEvent::Closed) {
        assert!(
            recovery.elapsed() < Duration::from_secs(30),
            "the view never caught up"
        );
        handle_inbox(&mut seen);
        thread::sleep(Duration::from_millis(5));
    }
    delivery.cancel();
    forwarder.join().unwrap();
    assert!(done.load(Ordering::SeqCst));
    let turns = producer.join().unwrap();

    // Order and completeness of everything that must not be lost.
    assert!(
        seen.windows(2).all(|pair| pair[1].seq == pair[0].seq + 1),
        "sequence numbers must be gapless and ordered"
    );
    let tools: Vec<_> = seen
        .iter()
        .filter_map(|e| match &e.event {
            UiEvent::ToolStart { id, .. } => Some(id.clone()),
            _ => None,
        })
        .collect();
    let expected: Vec<_> = (0..turns).map(|n| format!("approval-{n}")).collect();
    assert_eq!(
        tools, expected,
        "every approval-like event must arrive exactly once, in order"
    );
    let results = seen
        .iter()
        .filter(|e| matches!(e.event, UiEvent::PromptResult { .. }))
        .count();
    assert_eq!(results as u32, turns, "no turn result may be lost");
    assert_eq!(seen.last().map(|e| &e.event), Some(&UiEvent::Closed));

    // Text: what arrived plus what was reported dropped equals what was produced; overflow is never silent.
    let kept: u64 = seen
        .iter()
        .map(|e| match &e.event {
            UiEvent::AssistantDelta { text, .. } => text.len() as u64,
            _ => 0,
        })
        .sum();
    let dropped: u64 = seen
        .iter()
        .map(|e| match &e.event {
            UiEvent::Resync { dropped_bytes } => *dropped_bytes,
            _ => 0,
        })
        .sum();
    assert!(
        dropped > 0,
        "15 s at this rate must overflow the cap, so a resync is required"
    );
    assert_eq!(
        kept + dropped,
        produced_text.load(Ordering::SeqCst),
        "text was lost without being reported"
    );
}
