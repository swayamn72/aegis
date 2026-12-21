use crate::accounts;
use hyper::HeaderMap;
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, VecDeque},
    net::IpAddr,
    sync::{Arc, LazyLock, Mutex, PoisonError},
    time::{Duration, Instant},
};

const MAX_KEYS: usize = 8192;
static TRUST_PROXY: LazyLock<bool> =
    LazyLock::new(|| std::env::var("AEGIS_TRUST_PROXY").as_deref() == Ok("1"));
static LIMITS: LazyLock<Limits> = LazyLock::new(|| {
    Limits::new(
        setting("AEGIS_REGISTER_PER_HOUR", 5),
        setting("AEGIS_LOGIN_PER_15_MIN", 10),
        setting("AEGIS_WRITES_PER_MIN", 60),
        setting("AEGIS_REQUESTS_PER_MIN", 1200),
        setting("AEGIS_GUESTS_PER_HOUR", 60),
    )
});

fn setting(name: &str, default: u32) -> u32 {
    std::env::var(name)
        .ok()
        .and_then(|s| s.parse().ok())
        .filter(|&n| n > 0)
        .unwrap_or(default)
}

fn client_ip(peer: IpAddr, headers: &HeaderMap, trust_proxy: bool) -> IpAddr {
    if !trust_proxy {
        return peer.to_canonical();
    }
    // Trust only the socket peer to append the address it saw. Never skip a bad hop.
    headers
        .get_all("x-forwarded-for")
        .iter()
        .next_back()
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.rsplit(',').next()?.trim().parse().ok())
        .unwrap_or(peer)
        .to_canonical()
}

// One home or phone gets a whole /64 of IPv6 addresses, so count it as one visitor.
fn bucket(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(v6) => {
            let [a, b, c, d, ..] = v6.segments();
            std::net::Ipv6Addr::new(a, b, c, d, 0, 0, 0, 0).into()
        }
        v4 => v4,
    }
}

#[derive(Default)]
struct Windows {
    counts: HashMap<Arc<str>, (u32, Instant)>,
    expiry: VecDeque<(Instant, Arc<str>)>,
}

impl Windows {
    fn charge(&mut self, key: &str, now: Instant, window: Duration, limit: u32) -> Result<(), u64> {
        // All windows here have the same length and hits never extend them.
        while self
            .expiry
            .front()
            .is_some_and(|(start, _)| now - *start >= window)
        {
            let (_, expired) = self.expiry.pop_front().unwrap();
            self.counts.remove(&expired);
        }
        let retry = |start: Instant| window.as_secs() - (now - start).as_secs();
        if let Some((count, start)) = self.counts.get_mut(key) {
            if *count >= limit {
                return Err(retry(*start));
            }
            *count += 1;
        } else {
            // Keep active limits intact under key churn.
            if self.counts.len() >= MAX_KEYS {
                return Err(retry(self.expiry[0].0));
            }
            let key = Arc::<str>::from(key);
            self.expiry.push_back((now, key.clone()));
            self.counts.insert(key, (1, now));
        }
        Ok(())
    }
}

struct Limiter {
    limit: u32,
    window: Duration,
    windows: Mutex<Windows>,
}

impl Limiter {
    fn new(limit: u32, seconds: u64) -> Self {
        Self {
            limit,
            window: Duration::from_secs(seconds),
            windows: Mutex::default(),
        }
    }

    fn charge(&self, key: &str) -> Result<(), u64> {
        let mut windows = self.windows.lock().unwrap_or_else(PoisonError::into_inner);
        windows.charge(key, Instant::now(), self.window, self.limit)
    }
}

struct Limits {
    register: Limiter,
    login_ip: Limiter,
    login_name: Limiter,
    write_ip: Limiter,
    write_session: Limiter,
    api_ip: Limiter,
    guest_ip: Limiter,
}

impl Limits {
    fn new(register: u32, login: u32, writes: u32, requests: u32, guests: u32) -> Self {
        Self {
            register: Limiter::new(register, 3600),
            login_ip: Limiter::new(login, 900),
            login_name: Limiter::new(login, 900),
            write_ip: Limiter::new(writes, 60),
            write_session: Limiter::new(writes, 60),
            api_ip: Limiter::new(requests, 60),
            guest_ip: Limiter::new(guests, 3600),
        }
    }

    fn check(&self, op: &str, ip: IpAddr, name: &str, token: &str) -> Result<(), u64> {
        let ip = bucket(ip);
        match op {
            "register" => self.register.charge(&ip.to_string())?,
            "login" => {
                self.login_ip.charge(&ip.to_string())?;
                if accounts::valid_username(name) {
                    self.login_name.charge(&name.to_ascii_lowercase())?;
                }
            }
            "apply" | "request" | "respond" | "post" => {
                self.write_ip.charge(&ip.to_string())?;
                if !token.is_empty() {
                    self.write_session
                        .charge(&format!("{:x}", Sha256::digest(token)))?;
                }
            }
            _ => {}
        }
        Ok(())
    }
}

pub fn check(
    op: &str,
    peer: IpAddr,
    headers: &HeaderMap,
    name: &str,
    token: &str,
) -> Result<(), u64> {
    LIMITS.check(op, client_ip(peer, headers, *TRUST_PROXY), name, token)
}

/// Every API call, including reads and chat connections.
pub fn api(peer: IpAddr, headers: &HeaderMap) -> Result<(), u64> {
    LIMITS
        .api_ip
        .charge(&bucket(client_ip(peer, headers, *TRUST_PROXY)).to_string())
}

/// New guest profiles, each of which can later hold training data.
pub fn guest(peer: IpAddr, headers: &HeaderMap) -> Result<(), u64> {
    LIMITS
        .guest_ip
        .charge(&bucket(client_ip(peer, headers, *TRUST_PROXY)).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    const MINUTE: Duration = Duration::from_secs(60);

    #[test]
    fn one_ipv6_network_is_one_visitor() {
        let limits = Limits::new(1, 1, 1, 1, 1);
        let hit = |ip: &str| limits.check("register", ip.parse().unwrap(), "", "");
        assert!(hit("2001:db8:1:2::1").is_ok());
        assert!(hit("2001:db8:1:2:ffff::9").is_err());
        assert!(hit("2001:db8:1:3::1").is_ok());
        assert!(hit("192.0.2.1").is_ok());
        assert!(hit("192.0.2.2").is_ok());
    }

    #[test]
    fn independent_windows_round_up_and_do_not_slide() {
        let mut windows = Windows::default();
        let start = Instant::now();
        let hit = |windows: &mut Windows, key, ms| {
            windows.charge(key, start + Duration::from_millis(ms), MINUTE, 2)
        };
        assert_eq!(hit(&mut windows, "a", 0), Ok(()));
        assert_eq!(hit(&mut windows, "a", 500), Ok(()));
        assert_eq!(hit(&mut windows, "a", 1250), Err(59));
        assert_eq!(hit(&mut windows, "b", 2000), Ok(()));
        assert_eq!(hit(&mut windows, "b", 3000), Ok(()));
        assert_eq!(hit(&mut windows, "a", 59999), Err(1));
        assert_eq!(hit(&mut windows, "a", 60000), Ok(()));
        assert_eq!(hit(&mut windows, "b", 60000), Err(2));
    }

    #[test]
    fn cap_preserves_active_keys_and_reclaims_expired_ones() {
        let mut windows = Windows::default();
        let start = Instant::now();
        for i in 0..MAX_KEYS {
            windows.charge(&i.to_string(), start, MINUTE, 1).unwrap();
        }
        assert_eq!(windows.charge("extra", start, MINUTE, 1), Err(60));
        assert_eq!(windows.charge("0", start, MINUTE, 1), Err(60));
        assert_eq!(windows.counts.len(), MAX_KEYS);
        assert_eq!(windows.expiry.len(), MAX_KEYS);
        assert_eq!(windows.charge("extra", start + MINUTE, MINUTE, 1), Ok(()));
        assert_eq!(windows.counts.len(), 1);
        assert_eq!(windows.expiry.len(), 1);
    }

    #[test]
    fn registration_and_login_have_independent_ip_and_name_limits() {
        let limits = Limits::new(1, 1, 1, 9, 9);
        let a = [192, 0, 2, 1].into();
        let b = [192, 0, 2, 2].into();
        assert!(limits.check("register", a, "One", "").is_ok());
        assert!(limits.check("register", a, "Two", "").is_err());
        assert!(limits.check("register", b, "Two", "").is_ok());
        assert!(limits.check("login", a, "One", "").is_ok());
        assert!(limits.check("login", a, "Two", "").is_err());
        assert!(limits.check("login", b, "ONE", "").is_err());
    }

    #[test]
    fn writes_share_limits_across_actions_and_reads_are_free() {
        let limits = Limits::new(1, 1, 2, 9, 9);
        let a = [192, 0, 2, 1].into();
        let b = [192, 0, 2, 2].into();
        assert!(limits.check("apply", a, "", "first").is_ok());
        assert!(limits.check("request", a, "", "first").is_ok());
        assert!(limits.check("respond", a, "", "other").is_err());
        assert!(limits.check("post", b, "", "first").is_err());
        assert!(limits.check("messages", a, "", "first").is_ok());
        assert!(limits.check("post", b, "", "other").is_ok());
    }

    #[test]
    fn only_a_trusted_peer_can_append_the_last_hop() {
        let peer = [127, 0, 0, 1].into();
        let mut headers = HeaderMap::new();
        let xff = "x-forwarded-for";
        assert_eq!(client_ip(peer, &headers, true), peer);
        headers.append(xff, "192.0.2.1".parse().unwrap());
        headers.append(xff, "192.0.2.2, 2001:db8::3".parse().unwrap());
        assert_eq!(client_ip(peer, &headers, false), peer);
        assert_eq!(
            client_ip(peer, &headers, true),
            "2001:db8::3".parse::<IpAddr>().unwrap()
        );
        headers.append(xff, "192.0.2.3, bad".parse().unwrap());
        assert_eq!(client_ip(peer, &headers, true), peer);
        headers.insert(xff, "::ffff:192.0.2.4".parse().unwrap());
        assert_eq!(
            client_ip(peer, &headers, true),
            IpAddr::from([192, 0, 2, 4])
        );
    }
}
