import json
import math
import os
import sys
import time


def get_effective_cpu_count():
    """Respect container CPU quotas instead of oversubscribing the host CPU count."""
    cpu_count = max(1, os.cpu_count() or 4)

    try:
        with open("/sys/fs/cgroup/cpu.max", encoding="utf-8") as cpu_file:
            quota, period = cpu_file.read().strip().split()
        if quota != "max":
            return max(1, min(cpu_count, math.ceil(int(quota) / int(period))))
    except (OSError, ValueError, ZeroDivisionError):
        pass

    try:
        with open("/sys/fs/cgroup/cpu/cpu.cfs_quota_us", encoding="utf-8") as quota_file:
            quota = int(quota_file.read().strip())
        with open("/sys/fs/cgroup/cpu/cpu.cfs_period_us", encoding="utf-8") as period_file:
            period = int(period_file.read().strip())
        if quota > 0 and period > 0:
            return max(1, min(cpu_count, math.ceil(quota / period)))
    except (OSError, ValueError, ZeroDivisionError):
        pass

    return cpu_count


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

    return max(1, min(get_effective_cpu_count(), 8))


def get_vad_parameters():
    """Return conservative VAD settings that trim long pauses without clipping normal speech."""
    def read_setting(name, default, minimum, maximum):
        raw_value = os.environ.get(name)
        if raw_value is None:
            return default

        try:
            parsed = int(raw_value.strip())
        except (AttributeError, ValueError):
            print(
                f"Invalid {name}={raw_value!r}; using {default}.",
                file=sys.stderr,
                flush=True
            )
            return default

        if parsed < minimum or parsed > maximum:
            bounded = max(minimum, min(parsed, maximum))
            print(
                f"{name}={parsed} is outside {minimum}-{maximum}; using {bounded}.",
                file=sys.stderr,
                flush=True
            )
            return bounded

        return parsed

    return {
        "min_silence_duration_ms": read_setting(
            "WHISPER_VAD_MIN_SILENCE_MS", 1000, 100, 5000
        ),
        "speech_pad_ms": read_setting(
            "WHISPER_VAD_SPEECH_PAD_MS", 300, 0, 1000
        )
    }


def transcribe_request(request, model, decode_audio_fn):
    request_id = request.get("requestId") if isinstance(request, dict) else None

    try:
        audio_path = request.get("audioPath")
        if not isinstance(audio_path, str) or not audio_path.strip():
            raise ValueError("audioPath must be a non-empty string.")

        decode_start = time.perf_counter()
        audio = decode_audio_fn(audio_path, sampling_rate=16000)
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
            vad_parameters=get_vad_parameters(),
            condition_on_previous_text=False
        )
        transcript = " ".join(
            segment.text.strip()
            for segment in segments
        ).strip()
        transcribe_s = time.perf_counter() - transcribe_start

        if not transcript:
            return {
                "requestId": request_id,
                "errorCode": "NO_SPEECH",
                "error": "No speech detected in the audio."
            }

        duration_s = info.duration or 0.0
        total_s = decode_s + transcribe_s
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

        return {
            "requestId": request_id,
            "text": transcript,
            "language": info.language,
            "duration": info.duration
        }
    except Exception as error:
        print(
            f"Whisper request {request_id!r} failed: "
            f"{type(error).__name__}: {error}",
            file=sys.stderr,
            flush=True
        )
        return {
            "requestId": request_id,
            "error": str(error)
        }


def main():
    from faster_whisper import WhisperModel
    from faster_whisper.audio import decode_audio

    cpu_threads = get_cpu_threads()
    model_name = os.environ.get("WHISPER_MODEL", "base.en").strip() or "base"
    compute_type = os.environ.get("WHISPER_COMPUTE_TYPE", "int8").strip() or "int8"
    vad_parameters = get_vad_parameters()
    print(
        f"Loading Whisper model ({model_name}, cpu, {compute_type}, cpu_threads={cpu_threads})...",
        file=sys.stderr,
        flush=True
    )

    print(
        f"Whisper VAD (min_silence_duration_ms={vad_parameters['min_silence_duration_ms']}, "
        f"speech_pad_ms={vad_parameters['speech_pad_ms']})",
        file=sys.stderr,
        flush=True
    )

    model = WhisperModel(
        model_name,
        device="cpu",
        compute_type=compute_type,
        cpu_threads=cpu_threads,
        num_workers=1
    )

    print("Whisper model ready!", file=sys.stderr, flush=True)

    for line in sys.stdin:
        try:
            request = json.loads(line)
        except json.JSONDecodeError:
            print(json.dumps({
                "requestId": None,
                "error": "Invalid worker request JSON."
            }), flush=True)
            continue

        result = transcribe_request(request, model, decode_audio)
        print(json.dumps(result), flush=True)


if __name__ == "__main__":
    main()
