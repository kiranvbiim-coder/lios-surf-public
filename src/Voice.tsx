import { tell, tellPlainly } from "./failed";
import { ux } from "./uxText";
import { useEffect, useRef, useState } from "react";
import { useWish } from "./shell/wish";
import { recordingsNow, setDictating } from "./recordings/store";
import { engineCommand, inRun, openMicrophoneSettings, requestMicrophone } from "./ipc";
import { giveBack } from "./drafts";

type Phase = "idle" | "starting" | "recording" | "transcribing" | "live";

const friendly = (e: unknown, what: string) => {
  const m = String(e);
  if (/stt|speech|disabled|not enabled/i.test(m)) return `${what} is switched off or not set up. Turn on Dictation under Settings, Voice, then try again. (${m})`;
  if (/permission|denied|microphone|not authorized/i.test(m)) return `The microphone is blocked. Allow LiOS-Surf under System Settings, Privacy & Security, Microphone. (${m})`;
  return m;
};

/** Dictation (speak, the words land in the message box) and live voice (talk with the AI). The engine itself listens through the microphone. */
export function Voice({ insert, disabled, onProblem, run, box }: { insert: (text: string) => void; disabled: boolean; onProblem: (m: string) => void; /** The engine of the chat in front, and the box it writes for. */ run: number; box: string }) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [muted, setMuted] = useState(false);
  const capture = useRef<string | null>(null);
  useEffect(() => { setDictating(phase !== "idle"); return () => setDictating(false); }, [phase]);
  const recordingFirst = () => { if (!recordingsNow().running) return false; onProblem("A recording is using the microphone. Stop it first."); return true; };
  // The microphone belongs to one chat: when another one comes to the front, or the box goes, dictation ends and its words stay in the box it was begun in.
  const spoken = useRef(box), talking = useRef(false);
  talking.current = phase === "live";
  useEffect(() => () => {
    if (talking.current) void inRun(run, () => engineCommand("live_stop")).catch(tellPlainly(ux.microphoneStillOn));
    if (capture.current) {
      const to = spoken.current;
      void inRun(run, () => engineCommand("dictation_stop")).then((r) => { const text = (r as { text?: string } | null)?.text?.trim(); if (text) giveBack(to, text); }, tellPlainly(ux.microphoneStillOn));
    }
    capture.current = null; setPhase("idle"); setMuted(false);
  }, [run]);

  /** The system asks the first time; a refusal can only be undone in System Settings, so offer to open it. */
  const allowed = async () => {
    try { if ((await requestMicrophone()) === "granted") return true; } catch { return true; /* a system that cannot be asked: the recording itself says when it is refused */ }
    onProblem("The microphone is blocked for LiOS-Surf. Allow it in System Settings, Privacy & Security, Microphone, then try again.");
    void openMicrophoneSettings().catch(tell("The settings of this computer could not be opened."));
    return false;
  };
  const dictate = async () => {
    if (phase === "idle" && recordingFirst()) return;
    if (phase === "recording") {
      setPhase("transcribing");
      try { const r = (await engineCommand("dictation_stop")) as { text?: string } | null; const text = r?.text?.trim(); if (text) insert(text); else onProblem("Nothing was heard."); }
      catch (e) { onProblem(friendly(e, "Dictation")); }
      capture.current = null; setPhase("idle"); return;
    }
    if (phase !== "idle") return;
    setPhase("starting");
    if (!(await allowed())) { setPhase("idle"); return; }
    const id = crypto.randomUUID();
    try { spoken.current = box; await engineCommand("dictation_start", { captureId: id }); capture.current = id; setPhase("recording"); }
    catch (e) { onProblem(friendly(e, "Dictation")); setPhase("idle"); }
  };
  const live = async () => {
    if (phase === "live") { try { await engineCommand("live_stop"); } catch (e) { onProblem(String(e)); } setPhase("idle"); setMuted(false); return; }
    if (phase !== "idle") return;
    setPhase("starting");
    if (!(await allowed())) { setPhase("idle"); return; }
    if (recordingFirst()) return;
    try { await engineCommand("live_start"); setPhase("live"); }
    catch (e) { onProblem(friendly(e, "Live voice")); setPhase("idle"); }
  };
  const mute = async () => { try { const r = (await engineCommand("live_mute", { muted: !muted })) as { muted?: boolean } | null; setMuted(r?.muted ?? !muted); } catch (e) { onProblem(String(e)); } };

  // The same two buttons, from the search over everything.
  useWish("dictate", () => { if (!disabled) void dictate(); });
  useWish("live", () => { if (!disabled) void live(); });

  return (
    <>
      <button type="button" className={`clip mic ${phase === "recording" ? "rec" : ""}`} disabled={disabled || phase === "starting" || phase === "transcribing" || phase === "live"}
        title={phase === "recording" ? "Stop and write what you said" : "Dictate: speak and the words appear here"} aria-label={phase === "recording" ? "Stop dictation" : "Dictate"} onClick={() => void dictate()}>
        {phase === "recording" ? "■" : phase === "transcribing" || phase === "starting" ? "…" : "🎤"}
      </button>
      <button type="button" className={`clip ${phase === "live" ? "rec" : ""}`} disabled={disabled || (phase !== "idle" && phase !== "live")}
        title={phase === "live" ? "End the live voice conversation" : "Talk with the AI by voice"} aria-label={phase === "live" ? "End live voice" : "Live voice"} onClick={() => void live()}>
        {phase === "live" ? "End" : "Live"}
      </button>
      {phase === "live" && <button type="button" className="clip" onClick={() => void mute()} aria-label={muted ? "Unmute" : "Mute"}>{muted ? "Unmute" : "Mute"}</button>}
    </>
  );
}
