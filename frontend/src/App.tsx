import { useState, useEffect, useCallback, useRef } from "react";
import {
  Upload, FileAudio, Loader2, Trash2, Languages, Clock,
  CheckCircle2, AlertCircle, ChevronRight, ListChecks,
  Lightbulb, Gavel, Users, ArrowLeft, Mic, Monitor,
  Radio, Square, FileText, X, RotateCcw, Info
} from "lucide-react";

// ─── API ────────────────────────────────────────────────────────────

const API_URL = import.meta.env.VITE_API_URL || "";

// ─── Types ──────────────────────────────────────────────────────────

interface Meeting {
  id: string;
  title: string;
  filename: string;
  status: string;
  language?: string;
  transcript?: string;
  summary?: string;
  key_points?: string[];
  action_items?: string[];
  decisions?: string[];
  participants?: string[];
  duration_seconds?: number;
  created_at: string;
  updated_at: string;
}

interface MeetingListItem {
  id: string;
  title: string;
  filename: string;
  status: string;
  language?: string;
  duration_seconds?: number;
  created_at: string;
}

// ─── Helpers ────────────────────────────────────────────────────────

function formatDuration(seconds?: number): string {
  if (!seconds) return "—";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${secs}s`;
}

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
}

function formatRecTime(seconds: number): string {
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

const STATUS_META: Record<string, { label: string; color: string }> = {
  uploaded:        { label: "Uploaded",          color: "bg-blue-500/15 text-blue-300 border-blue-500/30" },
  recording:       { label: "Recording…",         color: "bg-red-500/15 text-red-300 border-red-500/30" },
  transcribing:    { label: "Transcribing…",      color: "bg-amber-500/15 text-amber-300 border-amber-500/30" },
  transcribed:     { label: "Transcribed",        color: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30" },
  generating_notes:{ label: "Generating Notes…",  color: "bg-violet-500/15 text-violet-300 border-violet-500/30" },
  completed:       { label: "Completed",          color: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" },
  error:           { label: "Error",              color: "bg-red-500/15 text-red-300 border-red-500/30" },
};

function StatusBadge({ status }: { status: string }) {
  const meta = STATUS_META[status] ?? { label: status, color: "bg-zinc-500/15 text-zinc-300 border-zinc-500/30" };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium border ${meta.color}`}>
      {meta.label}
    </span>
  );
}

function progressValue(status: string): number {
  const map: Record<string, number> = {
    uploaded: 5, transcribing: 35, transcribed: 65,
    generating_notes: 82, completed: 100, error: 100,
  };
  return map[status] ?? 0;
}

// ─── Tab Capture Helper (the fixed version) ─────────────────────────
//
// The original Devin code failed because:
//   1. Some browsers don't support audio-only getDisplayMedia
//   2. The mimeType "audio/webm;codecs=opus" may be unsupported
//   3. No fallback when user picks a source without audio
//
// Fix: try audio-only first, fall back to video+audio, detect audio track.

async function captureTabAudio(): Promise<MediaStream> {
  const isFirefox = navigator.userAgent.toLowerCase().includes("firefox");
  const isSafari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent);

  if (isSafari) {
    throw new Error("Safari does not support tab/screen audio capture. Please use Chrome or Edge.");
  }

  let stream: MediaStream;

  if (isFirefox) {
    // Firefox requires video:true to use getDisplayMedia, then we extract audio
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: true,
    } as DisplayMediaStreamOptions);
  } else {
    // Chrome / Edge — try audio-only first
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: false,
        audio: true,
      } as DisplayMediaStreamOptions);
    } catch {
      // Some Chrome versions don't allow video:false, fallback to video+audio
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      } as DisplayMediaStreamOptions);
    }
  }

  // Check audio tracks exist
  const audioTracks = stream.getAudioTracks();
  if (audioTracks.length === 0) {
    stream.getTracks().forEach(t => t.stop());
    throw new Error(
      'No audio track captured. Make sure to check "Share tab audio" or "Share system audio" in the browser dialog.'
    );
  }

  // If we captured video too (Firefox fallback), create audio-only stream
  const audioOnlyStream = new MediaStream(audioTracks);

  // Stop any video tracks we don't need
  stream.getVideoTracks().forEach(t => t.stop());

  return audioOnlyStream;
}

function getSupportedMimeType(): string {
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/ogg",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  for (const t of candidates) {
    if (MediaRecorder.isTypeSupported(t)) return t;
  }
  return ""; // browser default
}

// ─── App ────────────────────────────────────────────────────────────

export default function App() {
  const [meetings, setMeetings] = useState<MeetingListItem[]>([]);
  const [selected, setSelected] = useState<Meeting | null>(null);
  const [uploading, setUploading] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordingId, setRecordingId] = useState<string | null>(null);
  const [recTime, setRecTime] = useState(0);
  const [stopping, setStopping] = useState(false);
  const [recMode, setRecMode] = useState<"mic" | "tab" | null>(null);

  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // ── Data fetching ────────────────────────────────────────

  const fetchList = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/meetings`);
      if (res.ok) setMeetings(await res.json());
    } catch { /* ignore */ }
  }, []);

  const fetchMeeting = useCallback(async (id: string): Promise<Meeting | null> => {
    try {
      const res = await fetch(`${API_URL}/api/meetings/${id}`);
      if (res.ok) {
        const data = await res.json();
        setSelected(data);
        return data;
      }
    } catch { /* ignore */ }
    return null;
  }, []);

  useEffect(() => { fetchList(); }, [fetchList]);

  // ── Upload ───────────────────────────────────────────────

  const handleUpload = async (file: File) => {
    setUploading(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`${API_URL}/api/upload`, { method: "POST", body: fd });
      if (!res.ok) throw new Error((await res.json()).detail || "Upload failed");
      const meeting = await res.json();
      await fetchList();
      setSelected(meeting);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed");
    } finally { setUploading(false); }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault(); setDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file) handleUpload(file);
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleUpload(file);
    e.target.value = "";
  };

  // ── Process ──────────────────────────────────────────────

  const handleProcess = async (id: string) => {
    setProcessing(true); setError(null);
    try {
      const res = await fetch(`${API_URL}/api/meetings/${id}/process`, { method: "POST" });
      if (!res.ok) throw new Error((await res.json()).detail || "Processing failed");
      setSelected(await res.json());
      await fetchList();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Processing failed");
      await fetchMeeting(id);
    } finally { setProcessing(false); }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this meeting?")) return;
    await fetch(`${API_URL}/api/meetings/${id}`, { method: "DELETE" });
    setSelected(null);
    await fetchList();
  };

  // ── Recording ────────────────────────────────────────────

  const startRecording = async (mode: "mic" | "tab") => {
    setError(null);
    try {
      let stream: MediaStream;

      if (mode === "tab") {
        stream = await captureTabAudio();
      } else {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      }

      streamRef.current = stream;

      // Create session on backend
      const res = await fetch(`${API_URL}/api/record/start`, { method: "POST" });
      if (!res.ok) throw new Error("Failed to start recording session");
      const meeting = await res.json();

      setRecordingId(meeting.id);
      setSelected(meeting);
      setRecMode(mode);
      await fetchList();

      // Set up MediaRecorder
      const mimeType = getSupportedMimeType();
      const mr = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      mediaRecRef.current = mr;

      mr.ondataavailable = async (e) => {
        if (e.data.size > 0) {
          const fd = new FormData();
          fd.append("file", e.data, "chunk.webm");
          try {
            await fetch(`${API_URL}/api/record/${meeting.id}/chunk`, { method: "POST", body: fd });
          } catch { /* chunks may fail silently */ }
        }
      };

      mr.onstop = () => stream.getTracks().forEach(t => t.stop());

      // Handle stream ending (user stops share from browser UI)
      stream.getTracks().forEach(track => {
        track.onended = () => {
          if (mediaRecRef.current?.state === "recording") {
            stopRecording();
          }
        };
      });

      mr.start(5000); // chunk every 5 seconds
      setRecording(true);
      setRecTime(0);
      timerRef.current = setInterval(() => setRecTime(t => t + 1), 1000);

    } catch (e) {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop());
        streamRef.current = null;
      }
      const msg = e instanceof Error ? e.message : "Recording failed";
      if (msg.includes("Permission denied") || msg.includes("NotAllowed") || msg.includes("NotFoundError")) {
        setError("Permission denied. Please allow microphone or screen access.");
      } else if (msg.includes("NotSupportedError") || msg.includes("not supported")) {
        setError("Your browser doesn't support this recording mode. Try Chrome or Edge.");
      } else {
        setError(msg);
      }
    }
  };

  const stopRecording = async () => {
    if (!mediaRecRef.current || !recordingId) return;
    setStopping(true); setError(null);
    mediaRecRef.current.stop();
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
    setRecording(false);
    await new Promise(r => setTimeout(r, 1200));
    try {
      const res = await fetch(`${API_URL}/api/record/${recordingId}/stop`, { method: "POST" });
      if (!res.ok) throw new Error((await res.json()).detail || "Processing failed");
      setSelected(await res.json());
      await fetchList();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Processing failed");
      if (recordingId) await fetchMeeting(recordingId);
    } finally {
      setStopping(false); setRecordingId(null);
      setRecTime(0); setRecMode(null);
      mediaRecRef.current = null; streamRef.current = null;
    }
  };

  // ── Render ───────────────────────────────────────────────

  return (
    <div className="min-h-screen" style={{ background: "var(--bg)" }}>
      {/* Header */}
      <header style={{ background: "var(--surface)", borderBottom: "1px solid var(--border)" }}
        className="sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg flex items-center justify-center"
            style={{ background: "linear-gradient(135deg, var(--accent), var(--accent2))" }}>
            <Mic className="w-4 h-4 text-white" />
          </div>
          <div>
            <h1 className="text-base font-semibold" style={{ color: "var(--text)" }}>Meeting Notes Agent</h1>
            <p className="text-xs" style={{ color: "var(--text2)" }}>Multilingual transcription · 99+ languages · AI notes</p>
          </div>
          {recording && (
            <div className="ml-auto flex items-center gap-2 px-3 py-1.5 rounded-lg"
              style={{ background: "rgba(248,113,113,0.1)", border: "1px solid rgba(248,113,113,0.3)" }}>
              <span className="pulse-dot w-2 h-2 rounded-full" style={{ background: "var(--red)" }} />
              <span className="text-xs font-mono" style={{ color: "var(--red)" }}>
                REC {recMode === "tab" ? "TAB" : "MIC"} · {formatRecTime(recTime)}
              </span>
            </div>
          )}
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 flex gap-6" style={{ minHeight: "calc(100vh - 56px)" }}>
        {/* ── Left Panel ── */}
        <aside className="w-80 flex-shrink-0 space-y-4">

          {/* Error */}
          {error && (
            <div className="rounded-xl p-3 flex items-start gap-3 animate-fade-in"
              style={{ background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.3)" }}>
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" style={{ color: "var(--red)" }} />
              <p className="text-xs flex-1" style={{ color: "#fca5a5" }}>{error}</p>
              <button onClick={() => setError(null)}><X className="w-3.5 h-3.5" style={{ color: "var(--text3)" }} /></button>
            </div>
          )}

          {/* Live Recording Card */}
          <div className="rounded-xl p-4 space-y-3"
            style={{
              background: "var(--surface)",
              border: recording ? "1px solid rgba(248,113,113,0.5)" : "1px solid var(--border)",
              transition: "border-color 0.3s"
            }}>
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4" style={{ color: recording ? "var(--red)" : "var(--accent)" }} />
              <h2 className="text-sm font-semibold" style={{ color: "var(--text)" }}>Live Meeting</h2>
            </div>

            {recording ? (
              <div className="space-y-3">
                <div className="flex items-center justify-center gap-1.5 py-3">
                  {[1,2,3,4,5,6].map(i => (
                    <div key={i} className="wave-bar" style={{ animationDelay: `${i * 0.1}s` }} />
                  ))}
                </div>
                <p className="text-center text-xs" style={{ color: "var(--text2)" }}>
                  Recording {recMode === "tab" ? "tab audio" : "microphone"} · {formatRecTime(recTime)}
                </p>
                <button
                  onClick={stopRecording}
                  disabled={stopping}
                  className="w-full flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-medium transition-all"
                  style={{ background: "rgba(248,113,113,0.15)", border: "1px solid rgba(248,113,113,0.4)", color: "var(--red)" }}>
                  {stopping ? <Loader2 className="w-4 h-4 animate-spin" /> : <Square className="w-4 h-4" />}
                  {stopping ? "Processing…" : "Stop & Generate Notes"}
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <button
                  onClick={() => startRecording("mic")}
                  disabled={stopping}
                  className="w-full flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-medium transition-all hover:opacity-90"
                  style={{ background: "var(--accent)", color: "white" }}>
                  <Mic className="w-4 h-4" />
                  Record Microphone
                </button>

                <button
                  onClick={() => startRecording("tab")}
                  disabled={stopping}
                  className="w-full flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-medium transition-all"
                  style={{ background: "var(--surface2)", border: "1px solid var(--border)", color: "var(--text)" }}>
                  <Monitor className="w-4 h-4" />
                  Capture Tab / System Audio
                </button>

                {/* Tab capture instructions */}
                <div className="rounded-lg p-2.5 space-y-1"
                  style={{ background: "rgba(79,142,247,0.06)", border: "1px solid rgba(79,142,247,0.15)" }}>
                  <div className="flex items-center gap-1.5">
                    <Info className="w-3 h-3 flex-shrink-0" style={{ color: "var(--accent)" }} />
                    <p className="text-xs font-medium" style={{ color: "var(--accent)" }}>Tab Capture Tips</p>
                  </div>
                  <ul className="text-xs space-y-0.5 pl-4" style={{ color: "var(--text2)" }}>
                    <li>Use Chrome or Edge (not Safari)</li>
                    <li>Pick the tab running your meeting</li>
                    <li>✅ Check "Share tab audio" in dialog</li>
                    <li>Works with Meet, Zoom, Teams in browser</li>
                  </ul>
                </div>
              </div>
            )}
          </div>

          {/* Upload Card */}
          <div className="rounded-xl p-4 space-y-3"
            style={{ background: "var(--surface)", border: "1px solid var(--border)" }}>
            <div className="flex items-center gap-2">
              <Upload className="w-4 h-4" style={{ color: "var(--text2)" }} />
              <h2 className="text-sm font-semibold" style={{ color: "var(--text)" }}>Upload Recording</h2>
            </div>
            <div
              onDragOver={e => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              onClick={() => document.getElementById("file-input")?.click()}
              className="rounded-lg p-6 text-center cursor-pointer transition-all"
              style={{
                border: `2px dashed ${dragOver ? "var(--accent)" : "var(--border)"}`,
                background: dragOver ? "rgba(79,142,247,0.06)" : "transparent",
              }}>
              <input id="file-input" type="file"
                accept=".mp3,.wav,.mp4,.webm,.m4a,.ogg,.flac,.wma,.aac"
                className="hidden" onChange={handleFileInput} disabled={uploading} />
              {uploading ? (
                <div className="flex flex-col items-center gap-2">
                  <Loader2 className="w-8 h-8 animate-spin" style={{ color: "var(--accent)" }} />
                  <p className="text-xs" style={{ color: "var(--text2)" }}>Uploading…</p>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2">
                  <FileAudio className="w-8 h-8" style={{ color: "var(--text3)" }} />
                  <p className="text-xs font-medium" style={{ color: "var(--text)" }}>Click or drag file</p>
                  <p className="text-xs" style={{ color: "var(--text3)" }}>MP3 WAV MP4 WebM M4A OGG FLAC</p>
                </div>
              )}
            </div>
          </div>

          {/* Meetings List */}
          <div className="rounded-xl overflow-hidden"
            style={{ background: "var(--surface)", border: "1px solid var(--border)" }}>
            <div className="px-4 py-3 flex items-center justify-between"
              style={{ borderBottom: "1px solid var(--border)" }}>
              <h2 className="text-sm font-semibold" style={{ color: "var(--text)" }}>Meetings</h2>
              <span className="text-xs px-1.5 py-0.5 rounded-md" style={{ background: "var(--surface2)", color: "var(--text2)" }}>
                {meetings.length}
              </span>
            </div>
            <div className="max-h-96 overflow-y-auto">
              {meetings.length === 0 ? (
                <p className="p-4 text-xs text-center" style={{ color: "var(--text3)" }}>
                  No meetings yet. Record or upload to start.
                </p>
              ) : (
                meetings.map(m => (
                  <button key={m.id}
                    onClick={() => fetchMeeting(m.id)}
                    className="w-full text-left px-4 py-3 flex items-center gap-3 transition-all"
                    style={{
                      background: selected?.id === m.id ? "var(--surface2)" : "transparent",
                      borderBottom: "1px solid var(--border)",
                    }}>
                    <FileAudio className="w-4 h-4 flex-shrink-0" style={{ color: "var(--text3)" }} />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium truncate" style={{ color: "var(--text)" }}>{m.title}</p>
                      <div className="flex items-center gap-2 mt-0.5">
                        <StatusBadge status={m.status} />
                        {m.duration_seconds && (
                          <span className="text-xs" style={{ color: "var(--text3)" }}>{formatDuration(m.duration_seconds)}</span>
                        )}
                      </div>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 flex-shrink-0" style={{ color: "var(--text3)" }} />
                  </button>
                ))
              )}
            </div>
          </div>
        </aside>

        {/* ── Main Content ── */}
        <main className="flex-1 min-w-0">
          {selected ? (
            <MeetingDetail
              meeting={selected}
              onProcess={handleProcess}
              onDelete={handleDelete}
              onBack={() => setSelected(null)}
              processing={processing}
            />
          ) : (
            <div className="h-full flex items-center justify-center rounded-xl"
              style={{ background: "var(--surface)", border: "1px solid var(--border)", minHeight: 400 }}>
              <div className="text-center space-y-3 p-8">
                <div className="w-16 h-16 rounded-2xl mx-auto flex items-center justify-center"
                  style={{ background: "var(--surface2)" }}>
                  <Mic className="w-8 h-8" style={{ color: "var(--text3)" }} />
                </div>
                <h3 className="text-base font-semibold" style={{ color: "var(--text)" }}>Select a meeting</h3>
                <p className="text-sm max-w-sm" style={{ color: "var(--text2)" }}>
                  Record a live call or upload an audio/video file. Supports 99+ languages with automatic detection.
                </p>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

// ─── Meeting Detail ──────────────────────────────────────────────────

function MeetingDetail({
  meeting, onProcess, onDelete, onBack, processing
}: {
  meeting: Meeting;
  onProcess: (id: string) => void;
  onDelete: (id: string) => void;
  onBack: () => void;
  processing: boolean;
}) {
  const isProcessing = processing || meeting.status === "transcribing" || meeting.status === "generating_notes";
  const canProcess = meeting.status === "uploaded" || meeting.status === "error";
  const isDone = meeting.status === "completed";
  const prog = progressValue(meeting.status);

  return (
    <div className="space-y-4 animate-fade-in">
      {/* Header Card */}
      <div className="rounded-xl p-5" style={{ background: "var(--surface)", border: "1px solid var(--border)" }}>
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <button onClick={onBack} className="mt-0.5 p-1.5 rounded-lg lg:hidden transition-colors"
              style={{ background: "var(--surface2)" }}>
              <ArrowLeft className="w-4 h-4" style={{ color: "var(--text2)" }} />
            </button>
            <div>
              <h2 className="text-lg font-semibold" style={{ color: "var(--text)" }}>{meeting.title}</h2>
              <div className="flex items-center gap-3 mt-1 flex-wrap">
                <span className="text-xs" style={{ color: "var(--text3)" }}>{meeting.filename}</span>
                {meeting.language && (
                  <span className="flex items-center gap-1 text-xs" style={{ color: "var(--text2)" }}>
                    <Languages className="w-3 h-3" /> {meeting.language}
                  </span>
                )}
                {meeting.duration_seconds && (
                  <span className="flex items-center gap-1 text-xs" style={{ color: "var(--text2)" }}>
                    <Clock className="w-3 h-3" /> {formatDuration(meeting.duration_seconds)}
                  </span>
                )}
                <span className="text-xs" style={{ color: "var(--text3)" }}>{formatDate(meeting.created_at)}</span>
              </div>
            </div>
          </div>
          <StatusBadge status={meeting.status} />
        </div>

        {/* Progress bar */}
        {!isDone && (
          <div className="mt-4">
            <div className="w-full h-1 rounded-full overflow-hidden" style={{ background: "var(--border)" }}>
              <div className="h-full rounded-full transition-all duration-700"
                style={{
                  width: `${prog}%`,
                  background: meeting.status === "error"
                    ? "var(--red)"
                    : "linear-gradient(90deg, var(--accent), var(--accent2))"
                }} />
            </div>
            <p className="mt-1 text-xs" style={{ color: "var(--text3)" }}>
              {isProcessing ? "Processing your recording…" : "Ready to process"}
            </p>
          </div>
        )}

        {/* Actions */}
        <div className="flex gap-2 mt-4">
          {canProcess && (
            <button
              onClick={() => onProcess(meeting.id)}
              disabled={isProcessing}
              className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all hover:opacity-90 disabled:opacity-50"
              style={{ background: "var(--accent)", color: "white" }}>
              {isProcessing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              {isProcessing ? "Processing…" : "Transcribe & Generate Notes"}
            </button>
          )}
          {isDone && (
            <button
              onClick={() => onProcess(meeting.id)}
              disabled={processing}
              className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all"
              style={{ background: "var(--surface2)", border: "1px solid var(--border)", color: "var(--text2)" }}>
              <RotateCcw className="w-4 h-4" /> Regenerate
            </button>
          )}
          <button
            onClick={() => onDelete(meeting.id)}
            className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all hover:opacity-90"
            style={{ background: "rgba(248,113,113,0.1)", border: "1px solid rgba(248,113,113,0.25)", color: "var(--red)" }}>
            <Trash2 className="w-4 h-4" /> Delete
          </button>
        </div>
      </div>

      {/* Transcript */}
      {meeting.transcript && (
        <Section icon={<FileText className="w-4 h-4" />} title="Transcript">
          <pre className="text-xs leading-relaxed whitespace-pre-wrap font-sans max-h-52 overflow-y-auto"
            style={{ color: "var(--text2)" }}>
            {meeting.transcript}
          </pre>
        </Section>
      )}

      {/* Notes grid */}
      {isDone && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {meeting.summary && (
            <div className="md:col-span-2">
              <Section icon={<Lightbulb className="w-4 h-4" style={{ color: "var(--amber)" }} />} title="Summary">
                <p className="text-sm leading-relaxed" style={{ color: "var(--text2)" }}>{meeting.summary}</p>
              </Section>
            </div>
          )}
          {meeting.key_points && meeting.key_points.length > 0 && (
            <Section icon={<ListChecks className="w-4 h-4" style={{ color: "var(--accent)" }} />} title="Key Points">
              <BulletList items={meeting.key_points} color="var(--accent)" />
            </Section>
          )}
          {meeting.action_items && meeting.action_items.length > 0 && (
            <Section icon={<CheckCircle2 className="w-4 h-4" style={{ color: "var(--green)" }} />} title="Action Items">
              <BulletList items={meeting.action_items} color="var(--green)" />
            </Section>
          )}
          {meeting.decisions && meeting.decisions.length > 0 && (
            <Section icon={<Gavel className="w-4 h-4" style={{ color: "#c084fc" }} />} title="Decisions">
              <BulletList items={meeting.decisions} color="#c084fc" />
            </Section>
          )}
          {meeting.participants && meeting.participants.length > 0 && (
            <Section icon={<Users className="w-4 h-4" style={{ color: "#34d399" }} />} title="Participants">
              <div className="flex flex-wrap gap-2">
                {meeting.participants.map((p, i) => (
                  <span key={i} className="px-2.5 py-1 rounded-full text-xs font-medium"
                    style={{ background: "var(--surface2)", border: "1px solid var(--border)", color: "var(--text)" }}>
                    {p}
                  </span>
                ))}
              </div>
            </Section>
          )}
        </div>
      )}

      {/* Processing state */}
      {isProcessing && (
        <div className="rounded-xl p-8 flex flex-col items-center gap-3 animate-fade-in"
          style={{ background: "var(--surface)", border: "1px solid var(--border)" }}>
          <Loader2 className="w-8 h-8 animate-spin" style={{ color: "var(--accent)" }} />
          <p className="font-medium text-sm" style={{ color: "var(--text)" }}>
            {meeting.status === "transcribing" ? "Transcribing audio…" : "Generating meeting notes…"}
          </p>
          <p className="text-xs" style={{ color: "var(--text2)" }}>
            This may take a moment for longer recordings
          </p>
        </div>
      )}
    </div>
  );
}

// ─── Small components ────────────────────────────────────────────────

function Section({ icon, title, children }: {
  icon: React.ReactNode; title: string; children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl p-4 space-y-3"
      style={{ background: "var(--surface)", border: "1px solid var(--border)" }}>
      <div className="flex items-center gap-2">
        {icon}
        <h3 className="text-sm font-semibold" style={{ color: "var(--text)" }}>{title}</h3>
      </div>
      {children}
    </div>
  );
}

function BulletList({ items, color }: { items: string[]; color: string }) {
  return (
    <ul className="space-y-2">
      {items.map((item, i) => (
        <li key={i} className="flex items-start gap-2 text-sm" style={{ color: "var(--text2)" }}>
          <span className="mt-1.5 w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: color }} />
          {item}
        </li>
      ))}
    </ul>
  );
}
