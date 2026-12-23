
import sys
import json
from faster_whisper import WhisperModel

print("Loading Whisper model...", file=sys.stderr)

model = WhisperModel(
    "tiny.en",
    device="cpu",
    compute_type="int8",
    cpu_threads=4,
    num_workers=1
)

print("Whisper model ready!", file=sys.stderr)

for line in sys.stdin:
    try:
        request = json.loads(line)
        audio_path = request["audioPath"]

        segments, info = model.transcribe(
            audio_path,
            language="en",
            beam_size=1,
            vad_filter=True,
            condition_on_previous_text=False
        )

        transcript = " ".join(
            segment.text.strip()
            for segment in segments
        ).strip()

        print(json.dumps({
            "text": transcript,
            "language": info.language,
            "duration": info.duration
        }), flush=True)

    except Exception as error:
        print(json.dumps({
            "error": str(error)
        }), flush=True)
