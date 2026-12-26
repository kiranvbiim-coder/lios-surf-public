//! Protocol v2 `rpc_chunk` reassembly (mirrors the Python `_RpcFrameDecoder`).

use serde_json::Value;

/// The one sentence a caller reads when the engine's reply is nested deeper than this client can safely read (serde_json's 128 levels;
/// the whole stack below the reader, which turns replies into values, recurses once per level, so the limit stays).
pub(crate) const TOO_DEEP: &str = "That answer is too deeply nested to read, so it was skipped";

/// Parses one complete JSON frame. A frame nested too deeply is NOT a broken stream: the line was read in full, so the connection goes on.
/// It is returned as a stand-in frame that fails only the call it answered (or, for an event, as the engine's own `rpc_frame_error`
/// notice), instead of the reader closing the connection for every caller. Anything else that does not parse is still an error.
pub(crate) fn parse_frame(bytes: &[u8]) -> Result<Value, serde_json::Error> {
	match serde_json::from_slice::<Value>(bytes) {
		Err(error) if error.is_syntax() && error.to_string().starts_with("recursion limit exceeded") => {
			Ok(too_deep_stand_in(bytes))
		},
		other => other,
	}
}

fn too_deep_stand_in(bytes: &[u8]) -> Value {
	let fields = top_level_strings(bytes);
	let field = |name: &str| fields.iter().find(|(key, _)| key == name).map(|(_, value)| value.clone());
	let kind = field("type");
	if kind.as_deref() == Some("response") {
		let mut frame = serde_json::json!({
			"type": "response",
			"command": field("command").unwrap_or_else(|| "unknown".to_owned()),
			"success": false,
			"error": TOO_DEEP,
			"code": "reply_too_deep",
		});
		if let (Some(id), Some(map)) = (field("id"), frame.as_object_mut()) {
			map.insert("id".to_owned(), Value::String(id));
		}
		return frame;
	}
	let mut frame = serde_json::json!({ "type": "rpc_frame_error", "error": TOO_DEEP });
	if let (Some(kind), Some(map)) = (kind, frame.as_object_mut()) {
		map.insert("originalType".to_owned(), Value::String(kind));
	}
	frame
}

/// The string-valued members of the outermost object (`type`, `id`, `command`...), found without recursion so a frame of any depth can be
/// looked at: one pass over the bytes that tracks only the nesting count and whether it is inside a string.
fn top_level_strings(bytes: &[u8]) -> Vec<(String, String)> {
	let mut out = Vec::new();
	let (mut depth, mut i) = (0usize, 0usize);
	let (mut key, mut in_value): (Option<String>, bool) = (None, false);
	while i < bytes.len() {
		match bytes[i] {
			b'"' => {
				let start = i + 1;
				let mut end = start;
				while end < bytes.len() && bytes[end] != b'"' {
					end += if bytes[end] == b'\\' { 2 } else { 1 };
				}
				if depth == 1 {
					let text = bytes.get(start..end.min(bytes.len())).and_then(|b| std::str::from_utf8(b).ok()).map(str::to_owned);
					match (in_value, text) {
						(false, text) => key = text,
						(true, Some(value)) if !value.contains('\\') => {
							if let Some(name) = key.take() {
								out.push((name, value));
							}
						},
						_ => {},
					}
				}
				i = end;
			},
			b'{' | b'[' => depth += 1,
			b'}' | b']' => depth = depth.saturating_sub(1),
			b':' if depth == 1 => in_value = true,
			b',' if depth == 1 => (in_value, key) = (false, None),
			_ => {},
		}
		i += 1;
	}
	out
}

/// Physical stdout frame limit a v2 server must advertise.
pub(crate) const MAX_FRAME_BYTES: i64 = 1024 * 1024;
/// Reassembled logical frame limit a v2 server must advertise.
pub(crate) const MAX_REASSEMBLED_BYTES: i64 = 64 * 1024 * 1024;
/// Largest decoded payload of one chunk.
const CHUNK_PAYLOAD_BYTES: usize = 256 * 1024;
/// Chunks needed for the largest logical frame: ceil(64 MiB / 256 KiB).
const MAX_CHUNK_COUNT: i64 =
	(MAX_REASSEMBLED_BYTES + CHUNK_PAYLOAD_BYTES as i64 - 1) / CHUNK_PAYLOAD_BYTES as i64;
const MAX_CHUNK_ID_CHARS: usize = 128;

struct PendingChunks {
	chunk_id:    String,
	count:       i64,
	byte_length: i64,
	next_index:  i64,
	bytes:       Vec<u8>,
}

/// Reassembles chunk sequences; every error is fatal to the transport.
#[derive(Default)]
pub(crate) struct FrameDecoder {
	pending: Option<PendingChunks>,
}

impl FrameDecoder {
	/// Feeds one physical frame; returns the logical frame once complete.
	pub(crate) fn push(&mut self, value: Value) -> Result<Option<Value>, String> {
		if value.get("type").and_then(Value::as_str) != Some("rpc_chunk") {
			if self.pending.is_some() {
				return Err("RPC chunk sequence was interrupted".to_owned());
			}
			if !value.is_object() {
				return Err("RPC frame must be a JSON object".to_owned());
			}
			return Ok(Some(value));
		}
		let chunk_id = value
			.get("chunkId")
			.and_then(Value::as_str)
			.unwrap_or_default();
		// `as_i64` rejects booleans, floats, and out-of-range integers.
		let index = value.get("index").and_then(Value::as_i64);
		let count = value.get("count").and_then(Value::as_i64);
		let byte_length = value.get("byteLength").and_then(Value::as_i64);
		let data = value
			.get("data")
			.and_then(Value::as_str)
			.unwrap_or_default();
		let (Some(index), Some(count), Some(byte_length)) = (index, count, byte_length) else {
			return Err("Invalid RPC chunk metadata".to_owned());
		};
		if chunk_id.is_empty()
			|| chunk_id.chars().count() > MAX_CHUNK_ID_CHARS
			|| index < 0
			|| !(2..=MAX_CHUNK_COUNT).contains(&count)
			|| index >= count
			|| !(MAX_FRAME_BYTES..=MAX_REASSEMBLED_BYTES).contains(&byte_length)
			|| data.is_empty()
		{
			return Err("Invalid RPC chunk metadata".to_owned());
		}
		let chunk = decode_base64(data).ok_or_else(|| "Invalid RPC chunk data".to_owned())?;
		if chunk.len() > CHUNK_PAYLOAD_BYTES {
			return Err("RPC chunk payload exceeds the transport limit".to_owned());
		}
		let pending = match &mut self.pending {
			Some(pending) => pending,
			None if index != 0 => return Err("RPC chunk sequence must start at index 0".to_owned()),
			None => self.pending.insert(PendingChunks {
				chunk_id: chunk_id.to_owned(),
				count,
				byte_length,
				next_index: 0,
				bytes: Vec::new(),
			}),
		};
		if pending.chunk_id != chunk_id
			|| pending.count != count
			|| pending.byte_length != byte_length
			|| pending.next_index != index
		{
			return Err("RPC chunk sequence mismatch".to_owned());
		}
		pending.bytes.extend_from_slice(&chunk);
		pending.next_index += 1;
		let received = pending.bytes.len() as i64;
		if received > pending.byte_length {
			return Err("RPC chunk sequence exceeds its declared length".to_owned());
		}
		if pending.next_index < pending.count {
			return Ok(None);
		}
		if received != pending.byte_length {
			return Err("RPC chunk sequence length mismatch".to_owned());
		}
		let Some(pending) = self.pending.take() else {
			unreachable!("pending sequence checked above")
		};
		let text = String::from_utf8(pending.bytes)
			.map_err(|_| "Failed to decode reassembled RPC frame".to_owned())?;
		let frame = parse_frame(text.as_bytes())
			.map_err(|_| "Failed to decode reassembled RPC frame".to_owned())?;
		if !frame.is_object() {
			return Err("RPC frame must be a JSON object".to_owned());
		}
		Ok(Some(frame))
	}
}

fn sextet(byte: u8) -> Option<u32> {
	let value = match byte {
		b'A'..=b'Z' => byte - b'A',
		b'a'..=b'z' => byte - b'a' + 26,
		b'0'..=b'9' => byte - b'0' + 52,
		b'+' => 62,
		b'/' => 63,
		_ => return None,
	};
	Some(u32::from(value))
}

/// Strict canonical standard base64 (padded, no whitespace, zero pad bits), so
/// only the encoding Python's `base64.b64encode` would produce is accepted;
/// `None` when malformed.
fn decode_base64(text: &str) -> Option<Vec<u8>> {
	let bytes = text.as_bytes();
	let (quads, rest) = bytes.as_chunks::<4>();
	if quads.is_empty() || !rest.is_empty() {
		return None;
	}
	let mut out = Vec::with_capacity(quads.len() * 3);
	for (position, quad) in quads.iter().enumerate() {
		let padding = quad.iter().rev().take_while(|&&byte| byte == b'=').count();
		if padding > 2 || (padding > 0 && position + 1 != quads.len()) {
			return None;
		}
		let mut bits = 0u32;
		for &byte in &quad[..4 - padding] {
			bits = bits << 6 | sextet(byte)?;
		}
		bits <<= 6 * padding as u32;
		if bits & ((1 << (8 * padding)) - 1) != 0 {
			return None;
		}
		out.extend_from_slice(&[(bits >> 16) as u8, (bits >> 8) as u8, bits as u8][..3 - padding]);
	}
	Some(out)
}

#[cfg(test)]
fn encode_base64(bytes: &[u8]) -> String {
	const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
	let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
	for group in bytes.chunks(3) {
		let bits = group
			.iter()
			.enumerate()
			.fold(0u32, |bits, (index, &byte)| bits | u32::from(byte) << (16 - 8 * index));
		for index in 0..4 {
			if index <= group.len() {
				out.push(ALPHABET[(bits >> (18 - 6 * index) & 0x3f) as usize] as char);
			} else {
				out.push('=');
			}
		}
	}
	out
}

#[cfg(test)]
mod tests {
	use super::*;

	fn nested(levels: usize) -> String {
		format!("{}1{}", "[".repeat(levels), "]".repeat(levels))
	}

	#[test]
	fn a_reply_nested_too_deeply_fails_only_its_own_call() {
		// The members come in any order, with the deep part first and last, and a string that looks like a member inside it.
		for line in [
			format!(r#"{{"id":"42","type":"response","command":"get_tree","success":true,"data":{}}}"#, nested(300)),
			format!(r#"{{"data":{},"success":true,"command":"get_tree","type":"response","id":"42"}}"#, nested(300)),
			format!(r#"{{"type":"response","data":{{"id":"nope","x":{},"s":"a \" \\ \"id\":\"nope\""}},"command":"get_tree","id":"42","success":true}}"#, nested(300)),
		] {
			let frame = parse_frame(line.as_bytes()).expect("a deep frame is not a broken stream");
			assert_eq!(frame["type"], "response", "{frame}");
			assert_eq!((frame["id"].as_str(), frame["command"].as_str(), frame["success"].as_bool()), (Some("42"), Some("get_tree"), Some(false)), "{frame}");
			assert_eq!(frame["error"], TOO_DEEP);
		}
	}

	#[test]
	fn an_event_nested_too_deeply_is_dropped_with_the_engines_own_notice() {
		let line = format!(r#"{{"type":"message_update","payload":{}}}"#, nested(300));
		let frame = parse_frame(line.as_bytes()).unwrap();
		assert_eq!((frame["type"].as_str(), frame["originalType"].as_str()), (Some("rpc_frame_error"), Some("message_update")), "{frame}");
	}

	#[test]
	fn a_line_that_is_not_json_is_still_an_error_and_a_normal_frame_is_untouched() {
		assert!(parse_frame(b"{\"type\":").is_err());
		let big = format!(r#"{{"id":"1","type":"response","command":"x","success":true,"data":{{"text":"{}"}}}}"#, "a".repeat(5 * 1024 * 1024));
		let frame = parse_frame(big.as_bytes()).unwrap();
		assert_eq!(frame["data"]["text"].as_str().map(str::len), Some(5 * 1024 * 1024));
		assert_eq!(parse_frame(nested(100).as_bytes()).unwrap().is_array(), true);
	}

	/// A reply over a megabyte arrives as chunks; the reassembled frame is parsed the same way, so a deep one fails its call and the sequence ends.
	#[test]
	fn a_chunked_reply_nested_too_deeply_fails_its_call_and_the_stream_goes_on() {
		let line = format!(r#"{{"id":"9","type":"response","command":"get_tree","success":true,"data":{{"pad":"{}","tree":{}}}}}"#, "p".repeat(1_300_000), nested(300));
		let bytes = line.as_bytes();
		let pieces: Vec<&[u8]> = bytes.chunks(CHUNK_PAYLOAD_BYTES).collect();
		let mut decoder = FrameDecoder::default();
		let mut done = None;
		for (index, piece) in pieces.iter().enumerate() {
			let chunk = serde_json::json!({"type": "rpc_chunk", "chunkId": "c1", "index": index, "count": pieces.len(), "byteLength": bytes.len(), "data": encode_base64(piece)});
			done = decoder.push(chunk).expect("every chunk is accepted");
		}
		let frame = done.expect("the last chunk completes the frame");
		assert_eq!((frame["id"].as_str(), frame["success"].as_bool(), frame["error"].as_str()), (Some("9"), Some(false), Some(TOO_DEEP)), "{frame}");
		let next = decoder.push(serde_json::json!({"type": "response", "id": "10", "command": "get_state", "success": true})).unwrap();
		assert!(next.is_some(), "the next frame is read normally");
	}

	#[test]
	fn base64_is_strict_and_canonical() {
		for sample in
			[&b""[..], b"f", b"fo", b"foo", b"foob", b"fooba", b"foobar", &[0xff, 0x00, 0x7f]]
		{
			let encoded = encode_base64(sample);
			if !sample.is_empty() {
				assert_eq!(decode_base64(&encoded).as_deref(), Some(sample));
			}
		}
		assert_eq!(encode_base64(b"foobar"), "Zm9vYmFy");
		assert_eq!(encode_base64(b"fo"), "Zm8=");
		assert!(decode_base64("Zm8").is_none());
		assert!(decode_base64("Zm=8").is_none());
		assert!(decode_base64("Zm8=Zm8=").is_none());
		assert!(decode_base64("Zm 8").is_none());
		// Non-zero pad bits: lenient decoders accept these, canonical ones must not.
		assert!(decode_base64("Zm9=").is_none());
		assert!(decode_base64("Zh==").is_none());
	}
}
