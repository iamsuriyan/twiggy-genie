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

interface ValidationIssue {
  loc?: (string | number)[];
  msg?: string;
}

/** Read the error shapes the API uses: guardrail errors, HTTPException details, and 422 lists. */
async function toApiError(res: Response, fallback: string): Promise<ApiError> {
  let body: Record<string, unknown> | null = null;
  try {
    body = await res.json();
  } catch {
    // Not JSON (for example a proxy error page).
  }
  const detail = body?.detail;
  if (Array.isArray(detail)) {
    const issue = detail[0] as ValidationIssue | undefined;
    const field = String(issue?.loc?.at(-1) ?? "input").replaceAll("_", " ");
    return new ApiError(res.status, "VALIDATION_ERROR", `Check ${field}: ${issue?.msg ?? "invalid value"}.`);
  }
  const source = (detail && typeof detail === "object" ? detail : body) as {
    code?: string;
    message?: string;
    details?: Record<string, unknown>;
  } | null;
  return new ApiError(
    res.status,
    source?.code || `HTTP_${res.status}`,
    source?.message || fallback,
    source?.details
  );
}

let clockOffsetMs = 0;

/** Current time by the server's clock, so a wrong device clock cannot make a fresh preview look expired. */
export function serverNow(): number {
  return Date.now() + clockOffsetMs;
}

async function request(path: string, init: RequestInit): Promise<Response> {
  try {
    const res = await fetch(path, { ...init, credentials: "include", cache: "no-store" });
    const serverTime = Date.parse(res.headers.get("Date") ?? "");
    if (!Number.isNaN(serverTime)) clockOffsetMs = serverTime - Date.now();
    return res;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(0, "NETWORK", "Can't reach Twiggy. Check your connection and try again.");
  }
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await request(path, { ...init, headers });
  if (!res.ok) throw await toApiError(res, `Request failed (${res.status})`);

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
  const res = await request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) throw await toApiError(res, `Chat stream failed (${res.status})`);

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
