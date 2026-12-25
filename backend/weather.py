"""Free weather (Open-Meteo, no API key) and IST time-of-day suggestion engine.

Uses a 30-minute per-city in-memory cache and degrades gracefully to IST
time-of-day suggestions if Open-Meteo is unreachable or slow.
"""

from __future__ import annotations

import time
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

import httpx

from backend.domain import city_defaults

IST = timezone(timedelta(hours=5, minutes=30))
CACHE_TTL_SECONDS = 1800  # 30 min

_weather_cache: dict[str, tuple[float, dict[str, Any]]] = {}

_WMO_LABELS: dict[int, tuple[str, bool]] = {
    0: ("Clear sky", False),
    1: ("Mainly clear", False),
    2: ("Partly cloudy", False),
    3: ("Overcast", False),
    45: ("Foggy", False),
    48: ("Misty", False),
    51: ("Light drizzle", True),
    53: ("Drizzle", True),
    55: ("Heavy drizzle", True),
    61: ("Light rain", True),
    63: ("Rainy", True),
    65: ("Heavy rain", True),
    80: ("Rain showers", True),
    81: ("Showers", True),
    82: ("Downpour", True),
    95: ("Thunderstorm", True),
}


def get_ist_meal_slot(now: Optional[datetime] = None) -> dict[str, str]:
    ist_now = (now or datetime.now(timezone.utc)).astimezone(IST)
    hour = ist_now.hour
    if 5 <= hour < 11:
        return {"slot": "breakfast", "label": "Breakfast", "greeting": "Good morning"}
    if 11 <= hour < 16:
        return {"slot": "lunch", "label": "Lunch", "greeting": "Good afternoon"}
    if 16 <= hour < 19:
        return {"slot": "evening_snack", "label": "Chai & Snacks", "greeting": "Good evening"}
    if 19 <= hour < 23:
        return {"slot": "dinner", "label": "Dinner", "greeting": "Good evening"}
    return {"slot": "late_night", "label": "Late Night", "greeting": "Up late"}


async def fetch_city_weather(city: str) -> Optional[dict[str, Any]]:
    defaults = city_defaults(city)
    canon_city = str(defaults["city"])
    now = time.monotonic()

    cached = _weather_cache.get(canon_city)
    if cached and (now - cached[0]) < CACHE_TTL_SECONDS:
        return cached[1]

    url = (
        f"https://api.open-meteo.com/v1/forecast"
        f"?latitude={defaults['lat']}&longitude={defaults['lng']}"
        f"&current=temperature_2m,weather_code&timezone=Asia%2FKolkata"
    )
    try:
        async with httpx.AsyncClient(timeout=3.5) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            cur = resp.json().get("current") or {}
            temp = cur.get("temperature_2m")
            code = int(cur.get("weather_code", 0))
            label, is_rainy = _WMO_LABELS.get(code, ("Pleasant", code >= 51))
            data = {
                "city": canon_city,
                "temp_c": round(float(temp), 1) if temp is not None else None,
                "condition": label,
                "is_rainy": is_rainy,
                "weather_code": code,
                "source": "open-meteo",
            }
            _weather_cache[canon_city] = (now, data)
            return data
    except Exception:
        return None


async def build_contextual_suggestion(
    city: str,
    diet: str,
    budget: int,
    now: Optional[datetime] = None,
) -> dict[str, Any]:
    slot = get_ist_meal_slot(now)
    weather = await fetch_city_weather(city)
    diet_phrase = "Jain" if diet == "jain" else ("vegetarian" if diet == "veg" else diet)

    if weather and weather.get("is_rainy"):
        headline = f"{weather['condition']} in {weather['city']} · {weather['temp_c']}°C"
        reason = "Warm, comforting spice hits best on a rainy day."
        prompt = f"Suggest spicy hot {diet_phrase} street food or soup under ₹{min(budget, 400)} for rainy weather"
    elif weather and weather.get("temp_c") is not None and weather["temp_c"] >= 33:
        headline = f"Warm {weather['temp_c']}°C in {weather['city']}"
        reason = "Go light, fresh, and easy on the spice."
        prompt = f"Suggest light, cool {diet_phrase} dishes or desserts under ₹{min(budget, 350)}"
    elif slot["slot"] == "breakfast":
        headline = f"{slot['label']} hours in {city}"
        reason = "Crisp South Indian classics arrive fast right now."
        prompt = f"Suggest a quick {diet_phrase} South Indian breakfast under ₹{min(budget, 300)}"
    elif slot["slot"] == "lunch":
        headline = f"{slot['label']} hours in {city}"
        reason = "Fast-prep bowls, thalis, and biryanis within your budget."
        prompt = f"Suggest a filling {diet_phrase} lunch arriving in 35 minutes under ₹{min(budget, 450)}"
    elif slot["slot"] == "evening_snack":
        headline = f"{slot['label']} in {city}"
        reason = "Perfect window for chaat, crisp snacks, or something sweet."
        prompt = f"Suggest {diet_phrase} evening street food snacks under ₹{min(budget, 300)}"
    elif slot["slot"] == "late_night":
        headline = f"Late-night cravings in {city}"
        reason = "Showing comfort picks from kitchens that stay open late."
        prompt = f"Suggest comforting {diet_phrase} late-night food under ₹{min(budget, 400)}"
    else:
        headline = f"{slot['label']} in {city}"
        reason = "Curated safe picks matching your profile right now."
        prompt = f"Suggest a great {diet_phrase} dinner under ₹{min(budget, 450)}"

    return {
        "meal_slot": slot,
        "weather": weather,
        "headline": headline,
        "reason": reason,
        "prompt": prompt,
    }
