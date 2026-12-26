//! The one way out to an address a person gave (the calendar link, a board of a web page): `https` only, public addresses only, looked up once and checked before
//! anything connects, again after every pass-on; no cookies, no sign-in, no Referer, no proxy; at most 5 MB in 20 seconds. No error text carries the address.

use std::{
    io,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, ToSocketAddrs},
    sync::{Arc, mpsc},
    time::{Duration, Instant},
};

use url::Url;

pub const MOST_BYTES: u64 = 5 * 1024 * 1024;
const MOST_TIME: Duration = Duration::from_secs(20);
const MOST_PASSED_ON: usize = 3;

/// Why nothing came. The caller says it in words that fit what was asked for.
#[derive(Debug, PartialEq, Eq)]
pub enum Failed {
    Unreached,
    /// The server answered, but not with the file.
    Answered(u16),
    TooLarge,
    PassedOn,
}

/// `https`, with a server and without a name or password in it.
pub fn https(url: &Url) -> bool {
    url.scheme() == "https" && url.host_str().is_some() && url.username().is_empty() && url.password().is_none()
}

/// An address out in the world: nothing of this computer, its network, or a range set aside.
pub fn public(address: IpAddr) -> bool {
    fn v4(a: Ipv4Addr) -> bool {
        let [x, y, ..] = a.octets();
        !(a.is_private() || a.is_loopback() || a.is_link_local() || a.is_broadcast() || a.is_documentation() || a.is_multicast() || x == 0 || x >= 240 || (x == 100 && (64..128).contains(&y)) || (x == 198 && (18..20).contains(&y)) || (x == 192 && y == 0))
    }
    fn v6(a: Ipv6Addr) -> bool {
        if let Some(inner) = a.to_ipv4_mapped() {
            return v4(inner);
        }
        let s = a.segments();
        // Global unicast only, without documentation, Teredo and 6to4, which carry other addresses inside.
        (s[0] & 0xe000) == 0x2000 && !(s[0] == 0x2001 && (s[1] == 0x0db8 || s[1] == 0)) && s[0] != 0x2002
    }
    match address {
        IpAddr::V4(a) => v4(a),
        IpAddr::V6(a) => v6(a),
    }
}

/// `work` on a thread of its own, waited for until `until` at the latest: a name lookup has no time limit of its own.
fn within<T: Send + 'static>(until: Instant, work: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    let (send, got) = mpsc::channel();
    std::thread::Builder::new()
        .name("lios-lookup".into())
        .spawn(move || {
            let _ = send.send(work()); // nobody waits any more: the answer is of no use
        })
        .ok()?;
    got.recv_timeout(until.saturating_duration_since(Instant::now())).ok()
}

/// Looked up once, and only public addresses are handed to the connection: what is checked is what is used.
#[derive(Debug)]
struct PublicOnly {
    /// When the whole fetch has to be over.
    until: Instant,
}

impl ureq::unversioned::resolver::Resolver for PublicOnly {
    fn resolve(&self, uri: &ureq::http::Uri, _: &ureq::config::Config, _: ureq::unversioned::transport::NextTimeout) -> Result<ureq::unversioned::resolver::ResolvedSocketAddrs, ureq::Error> {
        let host = uri.host().unwrap_or_default().trim_start_matches('[').trim_end_matches(']').to_owned();
        let port = uri.port_u16().unwrap_or(443);
        let all = within(self.until, move || (host.as_str(), port).to_socket_addrs().map(Iterator::collect::<Vec<_>>))
            .ok_or_else(|| ureq::Error::Io(io::Error::new(io::ErrorKind::TimedOut, "the name lookup took too long")))?
            .map_err(ureq::Error::Io)?;
        if all.is_empty() || all.iter().any(|a| !public(a.ip())) {
            return Err(ureq::Error::Io(io::Error::new(io::ErrorKind::PermissionDenied, "not a public address")));
        }
        let mut out = self.empty();
        for address in all.into_iter().take(16) {
            out.push(address);
        }
        Ok(out)
    }
}

/// The file behind the address.
pub fn get(address: &Url) -> Result<Vec<u8>, Failed> {
    fetch(address, None)
}

/// The same with the person's key, in a header: it goes to the server named here and is passed on to no other.
pub fn get_keyed(address: &Url, key: &str) -> Result<Vec<u8>, Failed> {
    fetch(address, Some(key))
}

fn fetch(address: &Url, key: Option<&str>) -> Result<Vec<u8>, Failed> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = ureq::Agent::config_builder()
        .max_redirects(0)
        .max_redirects_will_error(false)
        .http_status_as_error(false)
        .https_only(true)
        .proxy(None)
        .tls_config(ureq::tls::TlsConfig::builder().unversioned_rustls_crypto_provider(provider).build())
        .build();
    let began = Instant::now();
    let agent = ureq::Agent::with_parts(config, ureq::unversioned::transport::DefaultConnector::default(), PublicOnly { until: began + MOST_TIME });
    let mut at = address.clone();
    for _ in 0..=MOST_PASSED_ON {
        if !https(&at) || (key.is_some() && (at.host_str() != address.host_str() || at.port_or_known_default() != address.port_or_known_default())) {
            return Err(Failed::Unreached);
        }
        // The time is for the whole way, not for each step of it.
        let left = MOST_TIME.checked_sub(began.elapsed()).ok_or(Failed::Unreached)?;
        // No cookies and no Referer: each step is a request of its own.
        let mut request = agent.get(at.as_str());
        if let Some(key) = key {
            request = request.header("Authorization", format!("Bearer {key}"));
        }
        let mut answer = request.config().timeout_global(Some(left)).build().call().map_err(|_| Failed::Unreached)?;
        let status = answer.status();
        if status.is_redirection() {
            at = answer.headers().get("location").and_then(|l| l.to_str().ok()).and_then(|l| at.join(l).ok()).ok_or(Failed::Unreached)?;
            continue;
        }
        if !status.is_success() {
            return Err(Failed::Answered(status.as_u16()));
        }
        return answer.body_mut().with_config().limit(MOST_BYTES).read_to_vec().map_err(|_| Failed::TooLarge);
    }
    Err(Failed::PassedOn)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_lookup_is_not_waited_for_beyond_the_time() {
        let began = Instant::now();
        assert_eq!(within(began + Duration::from_millis(50), || std::thread::sleep(Duration::from_secs(5))), None);
        assert!(began.elapsed() < Duration::from_secs(2));
        assert_eq!(within(Instant::now() + Duration::from_secs(5), || 7), Some(7));
    }

    #[test]
    fn nothing_of_this_computer_or_its_network_is_reached() {
        let here = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        here.set_nonblocking(true).unwrap();
        let port = here.local_addr().unwrap().port();
        for address in [format!("https://127.0.0.1:{port}/a"), format!("https://localhost:{port}/a"), "https://[::1]:9/".into(), "https://10.0.0.8/".into(), "https://[::ffff:192.168.1.1]/".into(), "https://169.254.169.254/latest".into()] {
            assert_eq!(get(&Url::parse(&address).unwrap()), Err(Failed::Unreached), "{address}");
        }
        assert!(here.accept().is_err(), "this computer was connected to");
        assert_eq!(get(&Url::parse("http://example.com/").unwrap()), Err(Failed::Unreached));
        assert!(!https(&Url::parse("https://me:pw@example.com/").unwrap()) && https(&Url::parse("https://example.com/a?b=1").unwrap()));
    }
}
