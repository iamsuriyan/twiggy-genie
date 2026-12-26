/*
 * The API words its errors for AI assistants, with tool names and ids. People see these instead.
 * A code that is not listed gets a general message, so raw server text never reaches the screen.
 */

type Details = Record<string, unknown> | undefined;

const words = (value: unknown) => (Array.isArray(value) ? value.join(" and ").replaceAll("_", " ") : "");
const dish = (d: Details) => (typeof d?.dish_name === "string" ? d.dish_name : "That dish");

const REVIEW_AGAIN = "Your order details changed. Please check the bill once more.";
const GENIE_NEEDS_YES = "Waiting for you to say yes to the bill.";
const GONE_RESTAURANT = "We couldn't find that restaurant.";
const GONE_CHAT = "We couldn't find that chat. It may have been deleted.";
const DIET_NAMES: Record<string, string> = { veg: "vegetarian", jain: "Jain", eggetarian: "eggetarian" };

const PLAIN: Record<string, string | ((details: Details) => string)> = {
  // Food rules
  DIET_VIOLATION: (d) => `${dish(d)} doesn't fit your ${DIET_NAMES[String(d?.user_diet)] ?? "chosen"} diet.`,
  ALLERGEN_VIOLATION: (d) => `${dish(d)} contains ${words(d?.conflicting_allergens) || "something"}, which you avoid.`,

  // Cart and menu
  DIFFERENT_RESTAURANT: "Your cart has food from another restaurant. One order can only come from one restaurant.",
  DISH_NOT_FOUND: "We couldn't find that dish.",
  DISH_NOT_IN_RESTAURANT: "That dish isn't on this restaurant's menu.",
  DISH_RESTAURANT_MISMATCH: "That dish isn't on this restaurant's menu.",
  RESTAURANT_NOT_FOUND: GONE_RESTAURANT,
  RESTAURANT_CLOSED: (d) => `${typeof d?.restaurant_name === "string" ? d.restaurant_name : "This restaurant"} is closed right now.`,
  OUT_OF_DELIVERY_RANGE: "This restaurant is too far away to deliver to you. Try one in your own city.",
  INVALID_QUANTITY: "You can order between 1 and 50 of each dish.",
  ITEM_NOT_IN_CART: "That dish is no longer in your cart.",
  EMPTY_CART: "There's nothing to order yet. Add a dish first.",

  // Placing and cancelling
  INVALID_CONFIRMATION_ID: REVIEW_AGAIN,
  CONFIRMATION_HASH_MISMATCH: REVIEW_AGAIN,
  CONFIRMATION_EXPIRED: "That bill is a few minutes old. Please check it once more.",
  CONFIRMATION_ALREADY_USED: "This order has already been placed. You'll find it under Orders.",
  HIGH_VALUE_CONFIRMATION_REQUIRED: "This is a large order, so please confirm the amount once more.",
  AWAITING_USER_CONFIRMATION: GENIE_NEEDS_YES,
  ALREADY_CONFIRMED: "You had already said yes to this bill, so Genie used that one.",
  CANCEL_NOT_REQUESTED: "Nothing was cancelled, because you hadn't asked for it.",
  ORDER_NOT_FOUND: "We couldn't find that order.",
  ORDER_NOT_CANCELLABLE: (d) =>
    d?.status === "CANCELLED"
      ? "This order is already cancelled."
      : d?.status === "DELIVERED"
        ? "This order has been delivered, so it can't be cancelled."
        : "The restaurant has started on your food, so this order can't be cancelled now.",
  INVALID_ADDRESS: "Please enter a full delivery address.",
  ADDRESS_NOT_FROM_USER: "To send this somewhere else, type the full address.",
  UNTRUSTED_ADDRESS: "That address isn't yours, so it was blocked. You can change your address in your profile.",

  // Account
  EMAIL_EXISTS: "There's already an account with this email. Try signing in.",
  INVALID_EMAIL: "Please enter a valid email address.",
  INVALID_CREDENTIALS: "That email or password isn't right.",
  INVALID_PROFILE: "Something in your profile isn't right. Please check it.",
  INVALID_DIET: "Please choose a diet from the list.",
  UNAUTHORIZED: "Please sign in again.",
  SESSION_REQUIRED: "Please sign in on this website to change your account.",
  TOO_MANY_TOKENS: "You've connected as many assistants as you can. Remove one first.",
  TOKEN_NOT_FOUND: "That assistant is already disconnected.",

  // Group orders
  GROUP_NOT_FOUND: "We couldn't find that group order.",
  GROUP_CLOSED: "This group order has already been placed.",
  GROUP_EXPIRED: "This group order has ended. Ask your friend to start a new one.",
  GROUP_FULL: "This group order is full.",
  HOST_ONLY: "Only the person who started this group order can place it.",
  NOT_YOUR_ITEM: "Only the person who added this dish can remove it.",

  // Chat and voice
  SESSION_NOT_FOUND: GONE_CHAT,
  INVALID_MESSAGE: "That message is too long. Please make it shorter.",
  RECORDING_TOO_LONG: "That was a bit long. Please keep it under 45 seconds.",
  BAD_RECORDING: "I couldn't hear that properly. Please try again.",
  VOICE_UNAVAILABLE: "Voice is busy right now. You can read and type for a minute.",
  LLM_UNAVAILABLE: "Genie is very busy right now. Your cart is safe. Please try again in a minute.",
  RATE_LIMITED: "That was a lot at once. Please wait a moment and try again.",
  NETWORK: "Can't reach Twiggy. Check your internet and try again.",
};

const FIELDS: Record<string, string> = {
  email: "Please enter a valid email address.",
  password: "Your password needs at least 8 characters.",
  name: "Please enter your name.",
  member_name: "Please enter your name.",
  address: "Please enter your full address.",
  city: "Please choose a city from the list.",
  diet: "Please choose a diet from the list.",
  default_budget: "Please enter your budget as a whole number of rupees.",
  quantity: "You can order between 1 and 50 of each dish.",
  message: "That message is too long. Please make it shorter.",
};

/** The message for an error code, or undefined when there is none. */
export function plainError(code: string | null | undefined, details?: Details): string | undefined {
  const entry = code && Object.hasOwn(PLAIN, code) ? PLAIN[code] : undefined;
  return typeof entry === "function" ? entry(details) : entry;
}

export function plainFieldError(field: string): string {
  return Object.hasOwn(FIELDS, field) ? FIELDS[field] : "Something you entered isn't right. Please check it and try again.";
}

export function plainStatusError(status: number): string {
  if (status === 401) return "Please sign in again.";
  if (status === 404) return "We couldn't find that.";
  if (status === 429) return "That was a lot at once. Please wait a moment and try again.";
  return "Something went wrong on our side. Please try again.";
}
