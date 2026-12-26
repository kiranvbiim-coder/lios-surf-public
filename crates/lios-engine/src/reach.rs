//! Whether the AI's company answers. The window's own idea of being online is only the network card's; this asks the address the model is called at, with no
//! key and nothing in the question. Any answer counts, a refusal too.

use std::{sync::Arc, time::Duration};

pub fn answers(address: &str) -> bool {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = ureq::Agent::config_builder()
        .max_redirects(0)
        .max_redirects_will_error(false)
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(8)))
        .tls_config(ureq::tls::TlsConfig::builder().unversioned_rustls_crypto_provider(provider).build())
        .build();
    ureq::Agent::new_with_config(config).head(address).call().is_ok()
}

#[cfg(test)]
mod tests {
    use std::{
        io::{Read, Write},
        net::TcpListener,
    };

    #[test]
    fn any_answer_counts_and_silence_does_not() {
        let company = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/v1", company.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut line, _) = company.accept().unwrap();
            let mut asked = [0; 1024];
            let n = line.read(&mut asked).unwrap();
            line.write_all(b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
            String::from_utf8_lossy(&asked[..n]).to_lowercase()
        });
        assert!(super::answers(&address));
        assert!(!server.join().unwrap().contains("authorization"), "no key goes with the question");
        assert!(!super::answers(&address), "nobody listens any more");
    }
}
