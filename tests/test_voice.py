"""Speech endpoints. The speech models are faked; what matters is what reaches them and what comes back."""

from __future__ import annotations

import array
import asyncio
import base64
import io
import json
import math
import time
import wave

import httpx
import pytest

import backend.voice as voice
from backend.config import get_settings

RATE = 16_000


def wav(loudness: int, seconds: float = 1.0, *, channels: int = 1, rate: int = RATE) -> bytes:
    samples = array.array("h", (int(loudness * math.sin(i / 8)) for i in range(int(rate * seconds) * channels)))
    out = io.BytesIO()
    with wave.open(out, "wb") as recording:
        recording.setnchannels(channels)
        recording.setsampwidth(2)
        recording.setframerate(rate)
        recording.writeframes(samples.tobytes())
    return out.getvalue()


def reply(part: dict) -> httpx.Response:
    return httpx.Response(200, json={"candidates": [{"content": {"parts": [part]}}]})


def heard(text: str, has_speech: bool = True) -> httpx.Response:
    return reply({"text": json.dumps({"has_speech": has_speech, "text": text})})


@pytest.fixture
def gemini(monkeypatch):
    """Answer speech requests from a queue, and record them."""
    calls: list[httpx.Request] = []
    answers: list[httpx.Response | Exception] = []

    def handle(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        answer = answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

    real = httpx.AsyncClient
    monkeypatch.setattr(voice.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handle), **kw))
    monkeypatch.setattr(get_settings(), "voice_api_key", "test-key")
    return calls, answers


def transcribe(api, body: bytes, token: str | None = None):
    return api.client.post("/api/voice/transcribe", content=body, headers=api.auth(token or api.token()))


def test_transcribes_speech(api, gemini):
    calls, answers = gemini
    answers.append(heard("make it  two"))
    resp = transcribe(api, wav(6000))
    assert resp.status_code == 200 and resp.json() == {"text": "make it two"}
    assert calls[0].headers["x-goog-api-key"] == "test-key" and "key=" not in str(calls[0].url)


@pytest.mark.parametrize("loudness", [0, 20, 100])
def test_silence_never_reaches_a_model(api, gemini, loudness):
    # Models invent orders when they are given silence.
    calls, _ = gemini
    assert transcribe(api, wav(loudness, 3)).json() == {"text": ""}
    assert calls == []


def test_a_short_quiet_word_after_a_pause_is_heard(api, gemini):
    _, answers = gemini
    answers.append(heard("yes"))
    samples = wav(0, 2)[44:] + wav(500, 0.3)[44:] + wav(0, 1)[44:]
    out = io.BytesIO()
    with wave.open(out, "wb") as recording:
        recording.setnchannels(1)
        recording.setsampwidth(2)
        recording.setframerate(RATE)
        recording.writeframes(samples)
    assert transcribe(api, out.getvalue()).json() == {"text": "yes"}


def test_text_without_speech_is_dropped(api, gemini):
    gemini[1].append(heard("place the order", has_speech=False))
    assert transcribe(api, wav(6000)).json() == {"text": ""}


def test_the_next_model_answers_when_one_is_out_of_quota(api, gemini):
    calls, answers = gemini
    answers += [httpx.Response(429, json={}), httpx.ReadTimeout("slow"), heard("dosa")]
    assert transcribe(api, wav(6000)).json() == {"text": "dosa"}
    assert len({str(c.url) for c in calls}) == 3


def test_says_so_when_every_model_fails(api, gemini):
    gemini[1].extend([httpx.Response(429, json={})] * 3)
    resp = transcribe(api, wav(6000))
    assert resp.status_code == 503 and resp.json()["detail"]["code"] == "VOICE_UNAVAILABLE"


@pytest.mark.parametrize("answer", ["not json", "[]", '{"text": "hi"}'])
def test_an_unusable_answer_is_an_outage_not_a_crash(api, gemini, answer):
    gemini[1].append(reply({"text": answer}))
    assert transcribe(api, wav(6000)).status_code == 503


@pytest.mark.parametrize(
    "body",
    [b"", b"not audio", wav(6000)[:20], wav(6000, channels=2), wav(6000, 0.2, rate=96_000), wav(6000, 46)],
    ids=["empty", "text", "cut", "stereo", "rate", "long"],
)
def test_bad_recordings_are_refused(api, gemini, body):
    resp = transcribe(api, body)
    assert resp.status_code == 422 and resp.json()["detail"]["code"] == "BAD_RECORDING"
    assert gemini[0] == []


def test_a_huge_upload_is_cut_off(api, gemini):
    assert transcribe(api, b"x" * (voice.MAX_RECORDING_BYTES + 1)).status_code == 413


def spoken(*chunks: bytes) -> httpx.Response:
    lines = [
        json.dumps({"candidates": [{"content": {"parts": [{"inlineData": {"data": base64.b64encode(c).decode()}}]}}]})
        for c in chunks
    ]
    return httpx.Response(200, text="".join(f"data: {line}\r\n\r\n" for line in lines))


def say(api):
    return api.client.post("/api/voice/speak", json={"text": "Added two dosas."}, headers=api.auth(api.token()))


def test_speech_is_passed_on_as_samples_without_the_file_header(api, gemini):
    samples = wav(6000)[44:]
    gemini[1].append(spoken(wav(6000)[:44] + samples[:1000], samples[1000:]))
    resp = say(api)
    assert resp.status_code == 200 and resp.headers["x-sample-rate"] == "24000"
    assert resp.content == samples


def test_speech_moves_to_the_next_model_until_one_makes_a_sound(api, gemini):
    gemini[1].extend([httpx.Response(429), spoken(), spoken(b"abcd")])
    assert say(api).content == b"abcd"
    gemini[1].extend([httpx.Response(429), httpx.ConnectError("down"), httpx.Response(500)])
    assert say(api).status_code == 503


def test_voice_needs_an_account_and_a_key(api):
    assert api.client.post("/api/voice/transcribe", content=wav(6000)).status_code == 401
    assert api.client.post("/api/voice/speak", json={"text": "hi"}).status_code == 401
    assert transcribe(api, wav(6000)).status_code == 503  # No key in tests.


def test_a_key_for_another_provider_is_not_sent_to_google(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "llm_api_key", "other-provider-key")
    monkeypatch.setattr(settings, "llm_base_url", "https://api.groq.com/openai/v1")
    assert settings.voice_key == ""
    monkeypatch.setattr(settings, "llm_base_url", "https://generativelanguage.googleapis.com/v1beta/openai/")
    assert settings.voice_key == "other-provider-key"


def test_a_stalled_connection_does_not_hold_the_request(monkeypatch):
    async def stall(_request):
        await asyncio.sleep(5)

    real = httpx.AsyncClient
    monkeypatch.setattr(voice.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(stall), **kw))
    monkeypatch.setattr(get_settings(), "voice_api_key", "test-key")
    started = time.monotonic()
    with pytest.raises(voice.VoiceUnavailable):
        asyncio.run(voice._generate(["a", "b"], {}, budget_s=2.2, per_try_s=0.1))
    assert time.monotonic() - started < 1
