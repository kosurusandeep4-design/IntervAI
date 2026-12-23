
import os
import sys
import json
import time
from faster_whisper import WhisperModel
from faster_whisper.audio import decode_audio


def get_cpu_threads():
    env_value = os.environ.get("WHISPER_CPU_THREADS")

    if env_value is not None:
        try:
            parsed = int(env_value.strip())
            if parsed > 0:
                return parsed
        except ValueError:
            pass

        print(
            f"Invalid WHISPER_CPU_THREADS={env_value!r}; falling back to default.",
            file=sys.stderr,
            flush=True
        )

    return max(1, min(os.cpu_count() or 4, 8))


cpu_threads = get_cpu_threads()

print(
    f"Loading Whisper model (base, cpu, int8, cpu_threads={cpu_threads})...",
    file=sys.stderr,
    flush=True
)

model = WhisperModel(
    "base",
    device="cpu",
    compute_type="int8",
    cpu_threads=cpu_threads,
    num_workers=1
)

print("Whisper model ready!", file=sys.stderr, flush=True)

for line in sys.stdin:
    try:
        request = json.loads(line)
        audio_path = request["audioPath"]

        decode_start = time.perf_counter()
        audio = decode_audio(audio_path, sampling_rate=16000)
        decode_s = time.perf_counter() - decode_start

        transcribe_start = time.perf_counter()
        segments, info = model.transcribe(
            audio,
            language="en",
            beam_size=1,
            best_of=1,
            temperature=0.0,
            without_timestamps=True,
            vad_filter=True,
            condition_on_previous_text=False
        )

        transcript = " ".join(
            segment.text.strip()
            for segment in segments
        ).strip()
        transcribe_s = time.perf_counter() - transcribe_start

        total_s = decode_s + transcribe_s
        duration_s = info.duration or 0.0
        rtf = (total_s / duration_s) if duration_s > 0 else 0.0

        print(
            f"Timing: decode={decode_s * 1000:.0f}ms | "
            f"transcribe={transcribe_s * 1000:.0f}ms | "
            f"total={total_s * 1000:.0f}ms | "
            f"duration={duration_s:.2f}s | "
            f"rtf={rtf:.3f}",
            file=sys.stderr,
            flush=True
        )

        print(json.dumps({
            "text": transcript,
            "language": info.language,
            "duration": info.duration
        }), flush=True)

    except Exception as error:
        print(json.dumps({
            "error": str(error)
        }), flush=True)
