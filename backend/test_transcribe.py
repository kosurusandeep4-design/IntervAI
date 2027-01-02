import os
import unittest
from unittest.mock import mock_open, patch
from types import SimpleNamespace

from transcribe import get_cpu_threads, get_effective_cpu_count, transcribe_request


class FakeModel:
    def transcribe(self, audio, **options):
        self.audio = audio
        self.options = options
        return iter([
            SimpleNamespace(text="  Hello "),
            SimpleNamespace(text="world.  ")
        ]), SimpleNamespace(language="en", duration=3.5)


class TranscribeRequestTests(unittest.TestCase):

    def test_cpu_detection_respects_container_quota(self):
        with patch("transcribe.os.cpu_count", return_value=8):
            with patch("builtins.open", mock_open(read_data="100000 100000")):
                self.assertEqual(get_effective_cpu_count(), 1)

    def test_cpu_thread_override_is_respected(self):
        with patch.dict(os.environ, {"WHISPER_CPU_THREADS": "2"}):
            self.assertEqual(get_cpu_threads(), 2)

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
