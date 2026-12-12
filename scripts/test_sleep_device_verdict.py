"""Host-side assertions only. These are not a device recording result."""
import unittest
from test_sleep_device import Failure, check_active, check_final


MANUAL = {"status": "completed", "recording_end_v1": {
    "stop_origin": "app_button", "reason": "user_stop", "audio_finalized": True,
}}


class RecordingVerdict(unittest.TestCase):
    def test_growth_and_manual_finish(self):
        check_active({"status": "recording"}, 1000, 2000, 30, "locked")
        check_final(MANUAL, 6025, 6000)

    def test_ui_may_still_say_recording_when_file_stalled(self):
        with self.assertRaisesRegex(Failure, "not grown"):
            check_active({"status": "recording"}, 1024, 1024, 90, "50min")

    def test_automatic_stop_fails_before_manual_stop(self):
        with self.assertRaisesRegex(Failure, "ended before"):
            check_active({"status": "completed"}, 1000, 2000, 30, "50min")

    def test_interrupted_checkpoint_is_not_playable_audio_evidence(self):
        with self.assertRaisesRegex(Failure, "not finalized"):
            check_final({"status": "interrupted", "duration_is_lower_bound": True}, 4770, 6000)

    def test_wall_duration_cannot_hide_short_audio(self):
        with self.assertRaisesRegex(Failure, "actual audio"):
            check_final({"status": "completed", "duration_ms": 6_000_000}, 3000, 6000)

    def test_small_codec_warmup_is_not_failure(self):
        check_final(MANUAL, 5998, 6000)

    def test_long_audio_without_stop_proof_cannot_pass(self):
        auto = {"status": "completed", "recording_end_v1": {
            "stop_origin": "none", "reason": "duration_limit", "audio_finalized": True}}
        with self.assertRaisesRegex(Failure, "manual stop"):
            check_final(auto, 6000, 6000)
        with self.assertRaisesRegex(Failure, "manual stop"):
            check_final({"status": "completed"}, 6000, 6000)

    def test_notification_is_an_explicit_stop(self):
        check_final({"status": "completed", "recording_end_v1": {
            **MANUAL["recording_end_v1"], "stop_origin": "notification_button",
        }}, 6000, 6000)

    def test_tap_plus_aac_failure_does_not_pass(self):
        with self.assertRaisesRegex(Failure, "manual stop"):
            check_final({"status": "completed", "recording_end_v1": {
                **MANUAL["recording_end_v1"], "reason": "audio_finalize_failed",
            }}, 6000, 6000)

    def test_missing_duration_cannot_pass(self):
        with self.assertRaisesRegex(Failure, "actual audio"):
            check_final({"status": "completed"}, float("nan"), 6000)


if __name__ == "__main__":
    unittest.main()
