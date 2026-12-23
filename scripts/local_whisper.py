#!/usr/bin/env python3
"""
Local offline Whisper transcription helper for MediListen.
Uses faster-whisper (100% offline, supports Mandarin + Taiwanese Hokkien + English).

Install once:
    pip install faster-whisper
"""

import argparse
import json
import sys


def main():
    parser = argparse.ArgumentParser(description="MediListen local faster-whisper transcriber")
    parser.add_argument("--audio", required=True, help="Path to WAV/audio file")
    parser.add_argument("--model", default="large-v3", help="Whisper model size or local path (e.g., large-v3, medium, small)")
    parser.add_argument("--task", default="transcribe", choices=["transcribe", "translate"], help="Whisper task")
    parser.add_argument("--device", default="auto", help="cpu, cuda, or auto")
    parser.add_argument("--compute-type", default="int8", help="int8, float16, float32")
    args = parser.parse_args()

    try:
        from faster_whisper import WhisperModel
    except ImportError:
        print(
            json.dumps(
                {
                    "error": "faster-whisper is not installed. Run: pip install faster-whisper"
                }
            )
        )
        sys.exit(0)

    try:
        model = WhisperModel(args.model, device=args.device, compute_type=args.compute_type)
        segments, info = model.transcribe(
            args.audio,
            task=args.task,
            vad_filter=True,
            initial_prompt=(
                "Clinical doctor-patient consultation in Mandarin Chinese, Taiwanese Hokkien (台語), "
                "and English medical terminology."
            ),
        )
        text = " ".join(seg.text.strip() for seg in segments if seg.text.strip()).strip()
        print(
            json.dumps(
                {
                    "text": text,
                    "language": getattr(info, "language", ""),
                    "duration": getattr(info, "duration", 0),
                },
                ensure_ascii=False,
            )
        )
    except Exception as exc:
        print(json.dumps({"error": f"Local Whisper failed: {exc}"}))


if __name__ == "__main__":
    main()
