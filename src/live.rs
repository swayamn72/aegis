//! Live refresh signals for accepted-session private chat.
//! Sockets carry no chat data: only "ready" once, then "refresh" whenever `notify(room)` runs.
//! Authorization happens in the API that calls `ticket`; this module only redeems tickets.

use futures_util::{Sink, SinkExt, StreamExt};
use hyper::{Body, Request, Response, StatusCode};
use hyper_tungstenite::{
    HyperWebsocket,
    tungstenite::{
        Message,
        protocol::{CloseFrame, WebSocketConfig, frame::coding::CloseCode},
    },
};
use std::{
    collections::HashMap,
    io,
    sync::{LazyLock, Mutex, MutexGuard, PoisonError},
    time::{Duration, Instant},
};
use tokio::{
    sync::{
        Semaphore,
        broadcast::{self, error::RecvError},
    },
    time::{MissedTickBehavior, interval, timeout},
};
use uuid::Uuid;

const TICKET_TTL: Duration = Duration::from_secs(30);
const MAX_TICKETS: usize = 10_000;
const MAX_SOCKETS: usize = 5_000;
const MAX_FRAME: usize = 1024;
const HELLO_WAIT: Duration = Duration::from_secs(5);
const PING_EVERY: Duration = Duration::from_secs(25);
const IDLE_LIMIT: Duration = Duration::from_secs(60);
const SEND_WAIT: Duration = Duration::from_secs(10);
const CLOSE_WAIT: Duration = Duration::from_secs(2);

static TICKETS: LazyLock<Mutex<Tickets>> = LazyLock::new(|| Mutex::new(Tickets::default()));
static ROOMS: LazyLock<Mutex<HashMap<String, broadcast::Sender<()>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
static SOCKETS: Semaphore = Semaphore::const_new(MAX_SOCKETS);

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

#[derive(Default)]
struct Tickets {
    map: HashMap<String, (String, Instant)>,
}

impl Tickets {
    fn issue(&mut self, room: &str, now: Instant) -> String {
        self.map
            .retain(|_, (_, issued)| now.duration_since(*issued) < TICKET_TTL);
        while self.map.len() >= MAX_TICKETS {
            let oldest = self.map.iter().min_by_key(|(_, (_, issued))| *issued);
            if let Some(oldest) = oldest.map(|(key, _)| key.clone()) {
                self.map.remove(&oldest);
            }
        }
        let ticket = Uuid::new_v4().to_string();
        self.map.insert(ticket.clone(), (room.to_owned(), now));
        ticket
    }

    fn redeem(&mut self, ticket: &str, now: Instant) -> Option<String> {
        let (room, issued) = self.map.remove(ticket)?;
        (now.duration_since(issued) < TICKET_TTL).then_some(room)
    }
}

/// Issues a random single-use ticket for `room`, valid for 30 seconds.
pub fn ticket(room: &str) -> String {
    lock(&TICKETS).issue(room, Instant::now())
}

/// Sends a refresh signal to sockets subscribed to `room` only.
pub fn notify(room: &str) {
    if let Some(sender) = lock(&ROOMS).get(room) {
        let _ = sender.send(());
    }
}

struct Subscription {
    room: String,
    signals: broadcast::Receiver<()>,
}

fn subscribe(room: &str) -> Subscription {
    let mut rooms = lock(&ROOMS);
    let sender = rooms
        .entry(room.to_owned())
        .or_insert_with(|| broadcast::channel(1).0);
    Subscription {
        room: room.to_owned(),
        signals: sender.subscribe(),
    }
}

impl Drop for Subscription {
    fn drop(&mut self) {
        let mut rooms = lock(&ROOMS);
        // Our receiver is still alive here, so a count of 1 means nobody else is listening.
        if rooms
            .get(&self.room)
            .is_some_and(|sender| sender.receiver_count() <= 1)
        {
            rooms.remove(&self.room);
        }
    }
}

fn status(code: StatusCode) -> Response<Body> {
    let mut response = Response::new(Body::empty());
    *response.status_mut() = code;
    response
}

/// Accepts a WebSocket upgrade; the first frame must be a valid ticket.
pub async fn upgrade(mut req: Request<Body>) -> io::Result<Response<Body>> {
    if !hyper_tungstenite::is_upgrade_request(&req) {
        return Ok(status(StatusCode::BAD_REQUEST));
    }
    let Ok(permit) = SOCKETS.try_acquire() else {
        return Ok(status(StatusCode::SERVICE_UNAVAILABLE));
    };
    let config = WebSocketConfig {
        max_message_size: Some(MAX_FRAME),
        max_frame_size: Some(MAX_FRAME),
        ..Default::default()
    };
    let Ok((response, websocket)) = hyper_tungstenite::upgrade(&mut req, Some(config)) else {
        return Ok(status(StatusCode::BAD_REQUEST));
    };
    tokio::spawn(async move {
        let _permit = permit;
        serve(websocket).await;
    });
    Ok(response)
}

async fn send<S: Sink<Message> + Unpin>(ws: &mut S, message: Message) -> bool {
    matches!(timeout(SEND_WAIT, ws.send(message)).await, Ok(Ok(())))
}

async fn close<S: Sink<Message> + Unpin>(ws: &mut S, code: CloseCode) {
    let frame = CloseFrame {
        code,
        reason: "".into(),
    };
    let _ = timeout(CLOSE_WAIT, ws.send(Message::Close(Some(frame)))).await;
}

async fn serve(websocket: HyperWebsocket) {
    // The handshake and the ticket frame share one deadline so a stalled client can't hold a slot.
    let hello = timeout(HELLO_WAIT, async {
        let mut ws = websocket.await.ok()?;
        let room = match ws.next().await {
            Some(Ok(Message::Text(ticket))) => lock(&TICKETS).redeem(&ticket, Instant::now()),
            _ => None,
        };
        Some((ws, room))
    });
    let Ok(Some((mut ws, room))) = hello.await else {
        return;
    };
    let Some(room) = room else {
        return close(&mut ws, CloseCode::Policy).await;
    };
    let mut subscription = subscribe(&room);
    if !send(&mut ws, Message::Text("ready".into())).await {
        return;
    }

    let mut ping = interval(PING_EVERY);
    ping.set_missed_tick_behavior(MissedTickBehavior::Delay);
    ping.tick().await;
    let mut last_seen = Instant::now();
    loop {
        tokio::select! {
            signal = subscription.signals.recv() => match signal {
                Ok(()) | Err(RecvError::Lagged(_)) => {
                    if !send(&mut ws, Message::Text("refresh".into())).await {
                        return;
                    }
                }
                Err(RecvError::Closed) => break,
            },
            incoming = ws.next() => match incoming {
                Some(Ok(Message::Close(_))) => {
                    // Flush tungstenite's automatic close reply, then stop.
                    let _ = timeout(CLOSE_WAIT, ws.flush()).await;
                    return;
                }
                Some(Ok(_)) => last_seen = Instant::now(),
                Some(Err(_)) | None => return,
            },
            _ = ping.tick() => {
                if last_seen.elapsed() > IDLE_LIMIT {
                    break;
                }
                if !send(&mut ws, Message::Ping(Vec::new())).await {
                    return;
                }
            }
        }
    }
    close(&mut ws, CloseCode::Away).await;
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::sync::broadcast::error::TryRecvError;

    fn room() -> String {
        Uuid::new_v4().to_string()
    }

    #[test]
    fn ticket_is_single_use() {
        let mut store = Tickets::default();
        let now = Instant::now();
        let ticket = store.issue("a", now);
        assert_eq!(store.redeem(&ticket, now), Some("a".to_owned()));
        assert_eq!(store.redeem(&ticket, now), None);
    }

    #[test]
    fn tickets_are_bound_to_their_room() {
        let mut store = Tickets::default();
        let now = Instant::now();
        let a = store.issue("a", now);
        let b = store.issue("b", now);
        assert_ne!(a, b);
        assert_eq!(store.redeem(&b, now), Some("b".to_owned()));
        assert_eq!(store.redeem(&a, now), Some("a".to_owned()));
    }

    #[test]
    fn expired_and_unknown_tickets_are_rejected() {
        let mut store = Tickets::default();
        let now = Instant::now();
        let ticket = store.issue("a", now);
        assert_eq!(store.redeem(&ticket, now + TICKET_TTL), None);
        assert_eq!(store.redeem("not-a-ticket", now), None);
        assert_eq!(store.redeem("", now), None);
    }

    #[test]
    fn expired_tickets_are_purged_and_cache_is_bounded() {
        let mut store = Tickets::default();
        let now = Instant::now();
        store.issue("old", now);
        store.issue("new", now + TICKET_TTL);
        assert_eq!(store.map.len(), 1);
        for index in 0..MAX_TICKETS {
            store
                .map
                .insert(index.to_string(), ("a".to_owned(), now + TICKET_TTL));
        }
        for _ in 0..5 {
            store.issue("a", now + TICKET_TTL);
        }
        assert_eq!(store.map.len(), MAX_TICKETS);
    }

    #[test]
    fn public_ticket_redeems_once() {
        let room = room();
        let ticket = ticket(&room);
        assert_eq!(lock(&TICKETS).redeem(&ticket, Instant::now()), Some(room));
        assert_eq!(lock(&TICKETS).redeem(&ticket, Instant::now()), None);
    }

    #[test]
    fn notify_reaches_only_its_room() {
        let (a, b) = (room(), room());
        let mut first = subscribe(&a);
        let mut second = subscribe(&b);
        notify(&a);
        assert_eq!(first.signals.try_recv(), Ok(()));
        assert_eq!(second.signals.try_recv(), Err(TryRecvError::Empty));
        notify(&room());
        assert_eq!(first.signals.try_recv(), Err(TryRecvError::Empty));
    }

    #[test]
    fn last_subscriber_removes_room() {
        let room = room();
        let first = subscribe(&room);
        let second = subscribe(&room);
        drop(first);
        assert!(lock(&ROOMS).contains_key(&room));
        drop(second);
        assert!(!lock(&ROOMS).contains_key(&room));
    }
}
