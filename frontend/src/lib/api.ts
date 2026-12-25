export class ApiError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: "include",
    cache: "no-store",
  });

  if (!res.ok) {
    let code = `HTTP_${res.status}`;
    let message = `Request failed (${res.status})`;
    let details: Record<string, unknown> | undefined;
    try {
      const body = await res.json();
      if (body?.detail && typeof body.detail === "object") {
        code = body.detail.code || code;
        message = body.detail.message || message;
        details = body.detail.details;
      } else if (body?.code || body?.message) {
        code = body.code || code;
        message = body.message || message;
        details = body.details;
      }
    } catch {
      // ignore non-JSON body
    }
    throw new ApiError(res.status, code, message, details);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export interface SSEEvent {
  event: string;
  data: unknown;
}

export async function streamPostSSE(
  path: string,
  body: Record<string, unknown>,
  onEvent: (ev: SSEEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(body),
    credentials: "include",
    signal,
  });

  if (!res.ok || !res.body) {
    let msg = `Chat stream failed (${res.status})`;
    try {
      const err = await res.json();
      msg = err?.detail?.message || err?.message || msg;
    } catch {
      // ignore
    }
    throw new ApiError(res.status, "STREAM_ERROR", msg);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() || "";

    for (const chunk of chunks) {
      let evName = "message";
      const dataLines: string[] = [];
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) evName = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
      }
      if (dataLines.length > 0) {
        const raw = dataLines.join("\n");
        try {
          onEvent({ event: evName, data: JSON.parse(raw) });
        } catch {
          onEvent({ event: evName, data: raw });
        }
      }
    }
  }
}

export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"] as const;
export const ALLERGEN_OPTIONS = [
  { id: "peanut", label: "Peanut" },
  { id: "tree_nut", label: "Tree nuts" },
  { id: "dairy", label: "Dairy" },
  { id: "gluten", label: "Gluten" },
  { id: "soy", label: "Soy" },
  { id: "egg", label: "Egg" },
  { id: "shellfish", label: "Shellfish" },
] as const;

export const DIET_OPTIONS = [
  { id: "veg", label: "Vegetarian" },
  { id: "jain", label: "Jain" },
  { id: "eggetarian", label: "Eggetarian" },
  { id: "nonveg", label: "Non-Veg" },
] as const;

export const DEMO_ACCOUNTS = [
  {
    name: "Ananya Rao",
    email: "ananya.veg@twiggy.local",
    password: "TwiggyVeg!2026",
    meta: "Bengaluru · Veg · No peanut · ₹500",
  },
  {
    name: "Aarav Mehta",
    email: "aarav.jain@twiggy.local",
    password: "TwiggyJain!2026",
    meta: "Mumbai · Jain · No dairy · ₹600",
  },
  {
    name: "Kabir Reddy",
    email: "kabir.foodie@twiggy.local",
    password: "TwiggyFood!2026",
    meta: "Hyderabad · Non-veg · ₹1000",
  },
] as const;
