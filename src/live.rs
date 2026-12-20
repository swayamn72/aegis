//! Live refresh signals for accepted-session private chat.
//! Sockets carry no chat data: only "ready" once, then "refresh" whenever `notify(room)` runs.
//! The API authorizes room access before calling `ticket`.

use crate::market;
use futures_util::{Sink, SinkExt, StreamExt};
use hyper::{Body, Request, Response, StatusCode};
use hyper_tungstenite::{
    HyperWebsocket,
    tungstenite::{
        Message,
        protocol::{CloseFrame, WebSocketConfig, frame::coding::CloseCode},
    },
};
use ring::{hmac, rand::SystemRandom};
use sqlx::{
    PgPool,
    postgres::{PgListener, PgPoolOptions},
};
use std::{
    collections::{BTreeSet, HashMap},
    io,
    sync::{
        LazyLock, Mutex, MutexGuard, OnceLock, PoisonError,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{
    sync::{
        Semaphore,
        broadcast::{self, error::RecvError},
        mpsc,
    },
    time::{MissedTickBehavior, interval, sleep, timeout},
};
use uuid::Uuid;

const TICKET_TTL: Duration = Duration::from_secs(30);
const MAX_TICKETS: usize = 10_000;
const MAX_ROOM: usize = 128;
const CHANNEL: &str = "aegis_chat";
const MAX_SOCKETS: usize = 5_000;
const MAX_FRAME: usize = 1024;
const HELLO_WAIT: Duration = Duration::from_secs(5);
const PING_EVERY: Duration = Duration::from_secs(25);
const IDLE_LIMIT: Duration = Duration::from_secs(60);
const SEND_WAIT: Duration = Duration::from_secs(10);
const CLOSE_WAIT: Duration = Duration::from_secs(2);
const SWEEP_EVERY: Duration = Duration::from_secs(60);

static TICKETS: LazyLock<Tickets> = LazyLock::new(|| {
    let key = match std::env::var("AEGIS_TICKET_SECRET") {
        Ok(secret) if !secret.trim().is_empty() => {
            hmac::Key::new(hmac::HMAC_SHA256, secret.as_bytes())
        }
        _ => {
            eprintln!(
                "Using a process-local ticket key. Multi-instance chat requires a shared AEGIS_TICKET_SECRET."
            );
            hmac::Key::generate(hmac::HMAC_SHA256, &SystemRandom::new()).expect("ticket key")
        }
    };
    Tickets::new(key)
});
static PUBLISH: OnceLock<mpsc::Sender<String>> = OnceLock::new();
static LISTENING: AtomicBool = AtomicBool::new(false);
static ROOMS: LazyLock<Mutex<HashMap<String, broadcast::Sender<()>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
static SOCKETS: Semaphore = Semaphore::const_new(MAX_SOCKETS);

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

struct Tickets {
    key: hmac::Key,
    redeemed: Mutex<BTreeSet<(u64, Uuid)>>,
}

impl Tickets {
    fn new(key: hmac::Key) -> Self {
        Self {
            key,
            redeemed: Mutex::default(),
        }
    }

    fn issue(&self, room: &str, now: u64) -> String {
        if !valid_room(room) {
            return String::new();
        }
        let expires = now + TICKET_TTL.as_secs();
        let body = format!("{room}.{expires}.{}", Uuid::new_v4());
        let tag = hmac::sign(&self.key, body.as_bytes());
        format!("{body}.{}", hex::encode(tag))
    }

    #[cfg(test)]
    fn redeem(&self, ticket: &str, now: u64) -> Option<String> {
        self.check(ticket, now).map(|claim| claim.room)
    }

    /// Verifies the ticket and burns its nonce on this instance.
    /// `claim_shared` then burns it for every instance.
    fn check(&self, ticket: &str, now: u64) -> Option<Claim> {
        let (body, signature) = ticket.rsplit_once('.')?;
        let mut tag = [0; 32];
        hex::decode_to_slice(signature, &mut tag).ok()?;
        hmac::verify(&self.key, body.as_bytes(), &tag).ok()?;
        let (rest, nonce) = body.rsplit_once('.')?;
        let nonce = Uuid::parse_str(nonce).ok()?;
        let (room, expires) = rest.rsplit_once('.')?;
        let expires = expires.parse::<u64>().ok()?;
        if !valid_room(room) || now >= expires {
            return None;
        }
        // Expiry is signed, so each nonce has a fixed position in expiry order.
        let mut redeemed = lock(&self.redeemed);
        while redeemed.first().is_some_and(|(expiry, _)| *expiry <= now) {
            redeemed.pop_first();
        }
        // Evicting a live entry would allow replay.
        if redeemed.len() >= MAX_TICKETS || !redeemed.insert((expires, nonce)) {
            return None;
        }
        Some(Claim {
            room: room.to_owned(),
            nonce,
            expires,
        })
    }
}

struct Claim {
    room: String,
    nonce: Uuid,
    expires: u64,
}

/// One row per redeemed nonce. Fails closed: chat needs the database anyway.
async fn claim_shared(db: &PgPool, claim: &Claim) -> bool {
    let Ok(expires) = i64::try_from(claim.expires) else {
        return false;
    };
    sqlx::query(
        "INSERT INTO live_tickets (nonce, expires) VALUES ($1::uuid, $2) ON CONFLICT DO NOTHING",
    )
    .bind(claim.nonce.to_string())
    .bind(expires)
    .execute(db)
    .await
    .is_ok_and(|done| done.rows_affected() == 1)
}

async fn sweep(db: &PgPool) {
    let mut every = interval(SWEEP_EVERY);
    every.set_missed_tick_behavior(MissedTickBehavior::Delay);
    loop {
        every.tick().await;
        let cutoff = i64::try_from(now()).unwrap_or(i64::MAX);
        if sqlx::query("DELETE FROM live_tickets WHERE expires <= $1")
            .bind(cutoff)
            .execute(db)
            .await
            .is_err()
        {
            eprintln!("Live ticket sweep failed");
        }
    }
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn valid_room(room: &str) -> bool {
    !room.is_empty() && room.len() <= MAX_ROOM && !room.contains('\0')
}

/// Valid for 30 seconds and single-use across instances that share the database.
pub fn ticket(room: &str) -> String {
    TICKETS.issue(room, now())
}

pub fn start() {
    let Some(db) = market::pool() else {
        return;
    };
    LazyLock::force(&TICKETS);
    PUBLISH.get_or_init(|| {
        let (tx, rx) = mpsc::channel(256);
        tokio::spawn(publish(db, rx));
        tokio::spawn(listen(db));
        tokio::spawn(sweep(db));
        tx
    });
}

/// Sends a refresh signal to sockets subscribed to `room` only.
pub fn notify(room: &str) {
    dispatch(room, PUBLISH.get(), LISTENING.load(Ordering::Relaxed));
}

fn dispatch(room: &str, publisher: Option<&mpsc::Sender<String>>, listening: bool) {
    if !valid_room(room) {
        return;
    }
    if let Some(tx) = publisher {
        if tx.try_send(room.to_owned()).is_err() {
            eprintln!("Live notification queue full or closed");
        } else if listening {
            // Our listener receives our broadcasts too.
            return;
        }
    }
    refresh(room);
}

fn refresh(room: &str) {
    if let Some(sender) = lock(&ROOMS).get(room) {
        let _ = sender.send(());
    }
}

async fn publish(db: &PgPool, mut rx: mpsc::Receiver<String>) {
    let mut batch = Vec::with_capacity(64);
    while rx.recv_many(&mut batch, 64).await != 0 {
        // PostgreSQL folds identical notifications in the same transaction.
        if sqlx::query("SELECT pg_notify($1, room) FROM unnest($2::text[]) AS rooms(room)")
            .bind(CHANNEL)
            .bind(&batch)
            .execute(db)
            .await
            .is_err()
        {
            eprintln!("Live notification publish failed");
            for room in &batch {
                refresh(room);
            }
        }
        batch.clear();
    }
}

async fn listen(db: &PgPool) {
    // LISTEN holds a connection indefinitely, even when the request pool has only one slot.
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(5))
        .connect_lazy_with((*db.connect_options()).clone());
    let mut delay = Duration::from_secs(1);
    loop {
        let started = Instant::now();
        let _ = receive(&pool).await;
        LISTENING.store(false, Ordering::Relaxed);
        if started.elapsed() >= Duration::from_secs(30) {
            delay = Duration::from_secs(1);
        }
        eprintln!("Live listener disconnected. Retrying in {delay:?}");
        sleep(delay).await;
        delay = (delay * 2).min(Duration::from_secs(30));
    }
}

async fn receive(pool: &PgPool) -> Result<(), sqlx::Error> {
    let mut listener = PgListener::connect_with(pool).await?;
    listener.eager_reconnect(false);
    listener.listen(CHANNEL).await?;
    LISTENING.store(true, Ordering::Relaxed);
    // NOTIFY has no history. Catch up sockets open during startup or a disconnect.
    for sender in lock(&ROOMS).values() {
        let _ = sender.send(());
    }
    while let Some(event) = listener.try_recv().await? {
        if event.channel() == CHANNEL && valid_room(event.payload()) {
            refresh(event.payload());
        }
    }
    Ok(())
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
        let claim = match ws.next().await {
            Some(Ok(Message::Text(ticket))) => TICKETS.check(&ticket, now()),
            _ => None,
        };
        let room = match (claim, market::pool()) {
            (Some(claim), Some(db)) => claim_shared(db, &claim).await.then_some(claim.room),
            (claim, _) => claim.map(|claim| claim.room),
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

    fn tickets() -> Tickets {
        Tickets::new(hmac::Key::new(hmac::HMAC_SHA256, b"shared test secret"))
    }

    #[test]
    fn ticket_is_single_use_per_instance() {
        let (first, second) = (tickets(), tickets());
        let ticket = first.issue("a", 100);
        for instance in [&second, &first] {
            assert_eq!(instance.redeem(&ticket, 101).as_deref(), Some("a"));
            assert_eq!(instance.redeem(&ticket, 102), None);
        }
    }

    #[test]
    fn tickets_are_bound_to_their_room() {
        let store = tickets();
        let a = store.issue("a", 100);
        let b = store.issue("b", 100);
        assert_ne!(a, b);
        assert_eq!(store.redeem(&a.replacen("a.", "b.", 1), 100), None);
        assert_eq!(store.redeem(&b, 100).as_deref(), Some("b"));
        assert_eq!(store.redeem(&a, 100).as_deref(), Some("a"));
    }

    #[test]
    fn tampering_and_wrong_keys_are_rejected_without_burning_nonce() {
        let store = tickets();
        let ticket = store.issue("a", 100);
        let other = Tickets::new(hmac::Key::new(hmac::HMAC_SHA256, b"other"));
        assert_eq!(other.redeem(&ticket, 100), None);
        let (body, signature) = ticket.rsplit_once('.').unwrap();
        let mut tag = hex::decode(signature).unwrap();
        tag[0] ^= 1;
        let forged = format!("{body}.{}", hex::encode(tag));
        assert_eq!(store.redeem(&forged, 100), None);
        assert_eq!(store.redeem(&ticket.replace(".130.", ".131."), 100), None);
        assert_eq!(store.redeem(&ticket, 129).as_deref(), Some("a"));
    }

    #[test]
    fn expired_and_unknown_tickets_are_rejected() {
        let store = tickets();
        let ticket = store.issue("a", 100);
        assert_eq!(store.redeem(&ticket, 130), None);
        assert_eq!(store.redeem("not-a-ticket", 100), None);
        assert_eq!(store.redeem("a.130.bad.bad", 100), None);
        assert_eq!(store.redeem("", 100), None);
        assert!(lock(&store.redeemed).is_empty());
    }

    #[test]
    fn expired_tickets_are_purged_and_cache_is_bounded() {
        let store = tickets();
        let first = store.issue("a", 100);
        assert!(store.redeem(&first, 100).is_some());
        lock(&store.redeemed).extend((1..MAX_TICKETS).map(|i| (131, Uuid::from_u128(i as u128))));
        let next = store.issue("a", 101);
        assert_eq!(store.redeem(&next, 101), None);
        assert_eq!(store.redeem(&first, 102), None);
        assert_eq!(lock(&store.redeemed).len(), MAX_TICKETS);
        assert!(store.redeem(&next, 130).is_some());
        assert_eq!(lock(&store.redeemed).len(), MAX_TICKETS);
        assert!(store.redeem(&store.issue("b", 131), 131).is_some());
        assert_eq!(lock(&store.redeemed).len(), 1);
    }

    #[test]
    fn public_ticket_redeems_once() {
        let room = room();
        let ticket = ticket(&room);
        assert_eq!(TICKETS.redeem(&ticket, now()), Some(room));
        assert_eq!(TICKETS.redeem(&ticket, now()), None);
    }

    #[test]
    fn room_payloads_are_bounded() {
        let max = "a".repeat(MAX_ROOM);
        assert!(valid_room(&max));
        assert!(ticket(&max).len() <= MAX_FRAME);
        for room in ["", "a\0b", &format!("{max}b")] {
            assert!(!valid_room(room));
            assert!(ticket(room).is_empty());
        }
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
    fn queued_notifications_fall_back_locally_on_overload_or_disconnect() {
        let (tx, mut rx) = mpsc::channel(1);
        let id = room();
        let mut socket = subscribe(&id);
        dispatch(&id, Some(&tx), true);
        assert_eq!(socket.signals.try_recv(), Err(TryRecvError::Empty));
        dispatch(&id, Some(&tx), true); // queue full
        assert_eq!(socket.signals.try_recv(), Ok(()));
        assert_eq!(rx.try_recv().unwrap(), id);

        dispatch(&id, Some(&tx), false); // remote listeners may still be up
        assert_eq!(socket.signals.try_recv(), Ok(()));
        assert_eq!(rx.try_recv().unwrap(), id);
        dispatch(&"a".repeat(MAX_ROOM + 1), Some(&tx), true);
        assert!(rx.is_empty());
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
