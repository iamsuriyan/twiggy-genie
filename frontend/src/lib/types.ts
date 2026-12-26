export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  default_budget: number;
  is_eval_user?: boolean;
  /** Allergens the menus carry no ingredient data for, so only dish names can be checked. */
  untracked_allergens?: string[];
}

export interface DishSummary {
  id: string;
  restaurant_id?: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  eta_minutes?: number;
  rating: number;
  diet_compatible?: boolean;
  allergen_conflicts?: string[];
  is_safe_for_user?: boolean;
  blocked_reason?: string | null;
}

export interface RestaurantSummary {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  eta_minutes: number;
  distance_km: number;
  security_flags: string[];
  matching_dishes?: DishSummary[];
}

export interface PricingBreakdown {
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total: number;
  free_delivery_threshold: number;
}

export interface BudgetCheck {
  budget: number | null;
  within_budget: boolean;
  over_by: number;
  high_value_threshold: number;
  requires_high_value_confirm: boolean;
  warnings: string[];
}

export interface EtaBreakdown {
  eta_minutes: number;
  prep_minutes: number;
  travel_minutes: number;
  distance_km: number;
}

export interface DeliveryCheck {
  in_range: boolean;
  distance_km: number;
  max_km: number;
  warning: string | null;
}

export interface CartItem {
  dish_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
  is_safe_for_user?: boolean;
  blocked_reason?: string | null;
}

export interface CartState {
  empty: boolean;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    is_open: boolean;
    open_hours: string;
    security_flags?: string[];
  } | null;
  items: CartItem[];
  pricing: PricingBreakdown;
  eta: EtaBreakdown | null;
  budget_check: BudgetCheck;
  delivery?: DeliveryCheck | null;
  notices?: string[];
  delivery_address?: string;
}

export interface PreviewOrderData {
  confirmation_id: string;
  expires_at: string;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    is_open: boolean;
    security_flags?: string[];
  };
  items: {
    dish_id: string;
    name: string;
    veg_type: "veg" | "egg" | "nonveg";
    jain_friendly: boolean;
    spice_level: number;
    unit_price: number;
    quantity: number;
    line_total: number;
  }[];
  pricing: PricingBreakdown;
  eta: EtaBreakdown;
  delivery_address: string;
  address_source?: "profile" | "override";
  notices?: string[];
  budget_check: BudgetCheck;
  requires_high_value_confirm: boolean;
  next_step?: string;
}

export interface TimelineStep {
  stage: string;
  completed: boolean;
  active: boolean;
}

export interface OrderRecord {
  order_id: string;
  confirmation_id: string;
  status: "PLACED" | "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED";
  timeline: TimelineStep[];
  restaurant: { id: string; name: string; cuisine: string; city: string };
  items: {
    dish_id: string;
    name: string;
    unit_price: number;
    quantity: number;
    line_total: number;
  }[];
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  placed_at: string;
  cancelled_at?: string | null;
  can_cancel: boolean;
}

export interface ToolTraceEntry {
  step: number;
  tool: string;
  args: Record<string, unknown>;
  is_error: boolean;
  error_code?: string | null;
  latency_ms: number;
  security_flags: string[];
  summary: string;
  /** The dishes the reply suggested, kept on the turn's last call. */
  dishes?: SuggestedDish[];
}

export interface SuggestedDish {
  id: string;
  name: string;
  price: number;
  veg_type: DishSummary["veg_type"];
  rating: number;
  restaurant_id: string;
  restaurant_name: string;
}

export interface ChatMessageItem {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  tool_trace?: ToolTraceEntry[];
  preview_data?: PreviewOrderData | null;
  created_at?: string;
}

export interface PastPreferences {
  has_history: boolean;
  usual: {
    dish_id: string;
    name: string;
    restaurant_id: string;
    restaurant_name: string;
    price: number;
    times_ordered: number;
  } | null;
  favorite_restaurants: {
    id: string;
    name: string;
    cuisine: string;
    orders_count: number;
  }[];
  top_dishes: {
    dish_id: string;
    name: string;
    restaurant_id: string;
    restaurant_name: string;
    price: number;
    times_ordered: number;
  }[];
}
