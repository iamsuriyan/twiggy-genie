"""Voice ordering: turn a recording into text, and a reply into speech."""

from __future__ import annotations

from contextlib import aclosing

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import StreamingResponse

import backend.voice as voice
from backend.auth import get_current_user
from backend.config import get_settings
from backend.models import User
from backend.rate_limit import client_ip, limiter
from backend.schemas import SpeakRequest

router = APIRouter(prefix="/api/voice", tags=["voice"])


def _limit(request: Request, user: User) -> None:
    settings = get_settings()
    limiter.check(f"voice:{user.id}", settings.rate_limit_voice_rpm)
    limiter.check(f"voice_ip:{client_ip(request)}", settings.rate_limit_voice_rpm * 3)


def _error(status_code: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"code": code, "message": message})


@router.post("/transcribe")
async def transcribe(request: Request, user: User = Depends(get_current_user)):
    """Body: a 16-bit mono WAV file. `text` is empty when nobody spoke."""
    _limit(request, user)
    recording = bytearray()
    async for chunk in request.stream():
        recording += chunk
        if len(recording) > voice.MAX_RECORDING_BYTES:
            raise _error(
                413,
                "RECORDING_TOO_LONG",
                f"Keep recordings under {voice.MAX_RECORDING_SECONDS} seconds.",
            )
    try:
        return {"text": await voice.transcribe(bytes(recording))}
    except voice.BadRecording as exc:
        raise _error(422, "BAD_RECORDING", str(exc)) from exc
    except voice.VoiceUnavailable as exc:
        raise _error(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "VOICE_UNAVAILABLE",
            "Voice is busy right now. Please type your message, or try again in a minute.",
        ) from exc


@router.post("/speak")
async def speak(payload: SpeakRequest, request: Request, user: User = Depends(get_current_user)):
    """Read a short text aloud. Streams raw 16-bit mono samples, so playing can start before it is all made."""
    _limit(request, user)
    audio = voice.speak(payload.text)
    try:
        first = await anext(audio)
    except voice.VoiceUnavailable as exc:
        raise _error(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "VOICE_UNAVAILABLE",
            "Genie can't speak right now. The reply is on screen.",
        ) from exc

    async def sound():
        async with aclosing(audio):
            yield first
            async for chunk in audio:
                yield chunk

    return StreamingResponse(
        sound(),
        media_type="application/octet-stream",
        headers={
            "Cache-Control": "no-store, no-transform",  # no-transform: a proxy that zips would also hold it back
            "X-Accel-Buffering": "no",
            "X-Sample-Rate": str(voice.SPOKEN_RATE),
        },
    )
