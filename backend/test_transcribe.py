import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from transcribe import get_cpu_threads, transcribe_request


class FakeModel:
    def transcribe(self, audio, **options):
        self.audio = audio
        self.options = options
        return iter([
            SimpleNamespace(text="  Hello "),
            SimpleNamespace(text="world.  ")
        ]), SimpleNamespace(language="en", duration=3.5)


class TranscribeRequestTests(unittest.TestCase):
    def test_returns_request_id_and_normalized_transcript(self):
        model = FakeModel()

        def decode_audio(path, sampling_rate):
            self.assertEqual(path, "sample.webm")
            self.assertEqual(sampling_rate, 16000)
            return [0.1, 0.2]

        result = transcribe_request(
            {"requestId": 42, "audioPath": "sample.webm"},
            model,
            decode_audio
        )

        self.assertEqual(result["requestId"], 42)
        self.assertEqual(result["text"], "Hello world.")
        self.assertEqual(result["language"], "en")
        self.assertEqual(result["duration"], 3.5)
        self.assertEqual(model.options["language"], "en")

    def test_returns_specific_error_when_no_speech_is_detected(self):
        class SilentModel:
            def transcribe(self, audio, **options):
                return iter([]), SimpleNamespace(language="en", duration=2.0)

        result = transcribe_request(
            {"requestId": 19, "audioPath": "silence.webm"},
            SilentModel(),
            lambda path, sampling_rate: [0.0, 0.0]
        )

        self.assertEqual(result["requestId"], 19)
        self.assertEqual(result["errorCode"], "NO_SPEECH")
        self.assertIn("No speech", result["error"])

    def test_returns_worker_error_when_audio_decoder_fails(self):
        def fail_decode(path, sampling_rate):
            raise RuntimeError("invalid audio payload")

        result = transcribe_request(
            {"requestId": "decode-failure", "audioPath": "broken.webm"},
            FakeModel(),
            fail_decode
        )

        self.assertEqual(result["requestId"], "decode-failure")
        self.assertEqual(result["error"], "invalid audio payload")

    def test_respects_valid_cpu_thread_override(self):
        with patch.dict(os.environ, {"WHISPER_CPU_THREADS": "3"}):
            self.assertEqual(get_cpu_threads(), 3)

    def test_invalid_cpu_thread_override_uses_safe_default(self):
        with patch.dict(os.environ, {"WHISPER_CPU_THREADS": "invalid"}):
            with patch("transcribe.os.cpu_count", return_value=6):
                self.assertEqual(get_cpu_threads(), 6)

    def test_returns_correlated_error_for_invalid_audio_path(self):
        model = FakeModel()
        result = transcribe_request(
            {"requestId": 7, "audioPath": ""},
            model,
            lambda path, sampling_rate: []
        )

        self.assertEqual(result["requestId"], 7)
        self.assertIn("audioPath", result["error"])


if __name__ == "__main__":
    unittest.main()
