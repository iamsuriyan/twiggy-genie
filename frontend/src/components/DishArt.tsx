import React from "react";
import { cx } from "@/components/ui";

/*
 * Every dish drawn from above on its plate. The catalogue has no photos, so the picture is worked out
 * from the dish name: a vessel, what fills it, and what sits on top.
 */

type P = [number, number];
const SCATTER: P[] = [[36, 38], [58, 34], [64, 54], [46, 62], [31, 55], [48, 46]];

const Bowl = ({ rim, fill, children }: { rim: string; fill: string; children?: React.ReactNode }) => (
  <>
    <circle cx="48" cy="50" r="42" fill="#000" opacity=".1" />
    <circle cx="48" cy="48" r="42" fill={rim} />
    <circle cx="48" cy="48" r="35" fill={fill} />
    {children}
  </>
);
const Plate = ({ children }: { children?: React.ReactNode }) => (
  <>
    <circle cx="48" cy="50" r="43" fill="#000" opacity=".1" />
    <circle cx="48" cy="48" r="43" fill="#d3e4e4" />
    <circle cx="48" cy="48" r="41" fill="#fff" />
    <circle cx="48" cy="48" r="34" fill="#dcebea" />
    {children}
  </>
);
const Leaf = ({ at: [x, y], turn = 0 }: { at: P; turn?: number }) => (
  <path d="M0-6C5-3 5 3 0 6C-5 3-5-3 0-6Z" fill="#3f9b46" transform={`translate(${x} ${y}) rotate(${turn})`} />
);
const Grains = ({ color }: { color: string }) => (
  <g stroke={color} strokeWidth="2.6" strokeLinecap="round">
    {Array.from({ length: 46 }, (_, i) => {
      const r = 5 + 27 * Math.sqrt(i / 46);
      const a = i * 2.4;
      const x = Math.round(48 + r * Math.cos(a));
      const y = Math.round(48 + r * Math.sin(a));
      const t = i % 4;
      return <path key={i} d={`M${x} ${y}l${[4, 3, 0, -3][t]} ${[0, 3, 4, 3][t]}`} />;
    })}
  </g>
);
const Chunks = ({ color, shade, square }: { color: string; shade: string; square?: boolean }) => (
  <>
    {SCATTER.map(([x, y], i) => (
      <g key={i} transform={`translate(${x} ${y}) rotate(${i * 37})`}>
        <rect x="-7" y="-5.5" width="14" height="13" rx={square ? 2 : 6} fill={shade} />
        <rect x="-7" y="-7" width="14" height="12" rx={square ? 2 : 6} fill={color} />
      </g>
    ))}
  </>
);
const Drumstick = () => (
  <g transform="translate(47 47) rotate(-38)">
    <rect x="10" y="-3" width="20" height="6" rx="3" fill="#fff4df" />
    <circle cx="30" cy="-3" r="4" fill="#fff4df" />
    <circle cx="30" cy="3" r="4" fill="#fff4df" />
    <path d="M14 0C10 13-16 17-19 1C-21-14 8-15 14 0Z" fill="#b4561d" />
    <path d="M-12-3C-9-9-2-9 2-7" stroke="#e08a43" strokeWidth="3" fill="none" strokeLinecap="round" />
  </g>
);
const EggHalf = ({ at: [x, y], turn = 0 }: { at: P; turn?: number }) => (
  <g transform={`translate(${x} ${y}) rotate(${turn})`}>
    <ellipse rx="10" ry="13" fill="#fff" />
    <circle cy="2" r="6" fill="#ffb524" />
  </g>
);
const Prawn = ({ at: [x, y], turn }: { at: P; turn: number }) => (
  <g transform={`translate(${x} ${y}) rotate(${turn})`} fill="none" strokeLinecap="round">
    <path d="M-8 5A10 10 0 1 1 8 5" stroke="#ff8a5c" strokeWidth="8" />
    <path d="M-5-4l2 5M1-7v5M7-3l-3 4" stroke="#ffc7ab" strokeWidth="2" />
    <path d="M8 5l5 4M8 5l-1 6" stroke="#e8623a" strokeWidth="3" />
  </g>
);
const Dip = ({ at: [x, y], color, r = 9 }: { at: P; color: string; r?: number }) => (
  <>
    <circle cx={x} cy={y} r={r} fill="#cfd8d6" />
    <circle cx={x} cy={y} r={r - 2.5} fill={color} />
  </>
);
const Swirl = () => (
  <path d="M30 50C32 34 60 32 63 47C65 59 45 62 43 52C42 46 51 44 53 49" stroke="#fff1dc" strokeWidth="3" fill="none" strokeLinecap="round" />
);
const Bun = ({ at: [x, y] }: { at: P }) => (
  <g transform={`translate(${x} ${y})`}>
    <rect x="-17" y="-13" width="34" height="29" rx="11" fill="#a85f1f" />
    <rect x="-17" y="-16" width="34" height="28" rx="12" fill="#e29a45" />
    <path d="M-9-9C-4-12 4-12 9-9" stroke="#f7c98a" strokeWidth="3" strokeLinecap="round" fill="none" />
  </g>
);

const rice = (grain: string, base: string, top?: React.ReactNode) => (
  <Bowl rim="#8f4a24" fill={base}><Grains color={grain} />{top}<Leaf at={[66, 66]} turn={50} /><Leaf at={[59, 70]} turn={-10} /></Bowl>
);
const curry = (gravy: string, top: React.ReactNode, rim = "#3a3a42") => (
  <Bowl rim={rim} fill={gravy}>{top}<Leaf at={[64, 68]} turn={40} /><Leaf at={[33, 70]} turn={-30} /></Bowl>
);
const paneer = <Chunks color="#fff3d6" shade="#e3c48e" square />;
const meat = <Chunks color="#8a3d1c" shade="#5d2611" />;

const ART: [RegExp, () => React.ReactNode][] = [
  [/chicken biryani/, () => rice("#f7b733", "#fbe2a0", <Drumstick />)],
  [/egg biryani/, () => rice("#f7b733", "#fbe2a0", <><EggHalf at={[37, 45]} turn={-20} /><EggHalf at={[58, 51]} turn={25} /></>)],
  [/mutton biryani/, () => rice("#e58f2b", "#f6cf8a", meat)],
  [/paneer biryani/, () => rice("#f7b733", "#fbe2a0", paneer)],
  [/biryani/, () => rice("#f7b733", "#fbe2a0", <><Chunks color="#f0752e" shade="#c4551b" square /><Leaf at={[48, 34]} /></>)],
  [/egg fried/, () => rice("#e8a94a", "#f7dca8", <EggHalf at={[48, 47]} turn={15} />)],
  [/schezwan/, () => rice("#e4572e", "#f7a072", <Leaf at={[45, 45]} turn={70} />)],
  [/lemon rice/, () => rice("#ffd23f", "#fff0a8", <><circle cx="49" cy="46" r="12" fill="#ffe14d" stroke="#f2b705" strokeWidth="3" /><path d="M49 37v18M40 46h18" stroke="#fff7c2" strokeWidth="2" /></>)],
  [/jeera/, () => rice("#ffffff", "#f1e6d0", <g stroke="#7a4a21" strokeWidth="2" strokeLinecap="round"><path d="M36 40l4 2M55 38l3-3M47 56l4 1M62 53l2 4M34 55l3-3" /></g>)],
  [/khichdi/, () => rice("#f4c84a", "#f3b53a", <circle cx="48" cy="47" r="8" fill="#ffe98f" />)],
  [/upma/, () => rice("#fff2c7", "#f3dc9b", <Chunks color="#f0752e" shade="#c4551b" square />)],
  [/butter chicken/, () => curry("#ee7327", <><Chunks color="#c94f18" shade="#97380e" /><Swirl /></>)],
  [/butter masala/, () => curry("#f08133", <>{paneer}<Swirl /></>)],
  [/kadai/, () => curry("#cf4a1f", <>{paneer}<path d="M34 46l9 9M56 41l9 3" stroke="#3f9b46" strokeWidth="5" strokeLinecap="round" /></>)],
  [/dal/, () => curry("#6b2f1d", <Swirl />, "#b9732f")],
  [/rogan/, () => curry("#a32a17", meat, "#b9732f")],
  [/chettinad/, () => curry("#7e2d14", <Drumstick />)],
  [/kung pao/, () => curry("#b5371b", <><Chunks color="#d98236" shade="#9c4f17" /><path d="M38 52l12-6" stroke="#ff4b33" strokeWidth="5" strokeLinecap="round" /></>, "#e8e2da")],
  [/chilli paneer/, () => curry("#c23a1c", <>{paneer}<path d="M52 52l12-5M36 47l6 8" stroke="#3f9b46" strokeWidth="4" strokeLinecap="round" /></>, "#e8e2da")],
  [/manchurian/, () => curry("#8c3416", <Chunks color="#bd6428" shade="#6e2c10" />, "#e8e2da")],
  [/prawn/, () => curry("#ef8a2f", <><Prawn at={[36, 42]} turn={-20} /><Prawn at={[60, 41]} turn={40} /><Prawn at={[48, 62]} turn={170} /></>)],
  [/crab/, () => curry("#e07a2a", <g><g stroke="#d63c22" strokeWidth="4.5" strokeLinecap="round" fill="none"><path d="M34 46L22 38M34 52L20 53M36 58L25 66M62 46L74 38M62 52L76 53M60 58L71 66" /></g><circle cx="33" cy="31" r="7" fill="#e8492c" /><circle cx="63" cy="31" r="7" fill="#e8492c" /><ellipse cx="48" cy="51" rx="18" ry="13" fill="#f0563a" /><circle cx="42" cy="44" r="2.6" fill="#33130c" /><circle cx="54" cy="44" r="2.6" fill="#33130c" /></g>)],
  [/fish/, () => <Plate><path d="M20 48C32 28 58 30 68 48C58 66 32 68 20 48Z" fill="#d9822b" /><path d="M65 48L82 35V61Z" fill="#b9641c" /><path d="M42 38v20M51 38v20M34 41v14" stroke="#8f4710" strokeWidth="3" strokeLinecap="round" /><circle cx="28" cy="46" r="2.5" fill="#33130c" /><circle cx="56" cy="72" r="8" fill="#ffe14d" stroke="#f2b705" strokeWidth="2.5" /></Plate>],
  [/dosa/, () => <Plate><g transform="rotate(-24 48 44)"><rect x="8" y="35" width="80" height="21" rx="10" fill="#b86f22" /><rect x="8" y="32" width="80" height="20" rx="10" fill="#eda849" /><path d="M18 38h50M26 45h48" stroke="#c97f2c" strokeWidth="2.5" strokeLinecap="round" /></g><Dip at={[37, 73]} color="#fff" /><Dip at={[59, 69]} color="#e4572e" /></Plate>],
  [/idli/, () => <Plate>{([[36, 38], [59, 38], [48, 56]] as P[]).map(([x, y]) => <g key={y + x}><ellipse cx={x} cy={y + 2} rx="14" ry="13" fill="#d8d2c2" /><ellipse cx={x} cy={y} rx="14" ry="12.5" fill="#fffdf6" /></g>)}<Dip at={[28, 63]} color="#e08a1e" /><Dip at={[69, 63]} color="#7dbb5a" /></Plate>],
  [/medu/, () => <Plate>{([[35, 38], [60, 41], [44, 61]] as P[]).map(([x, y]) => <g key={x}><circle cx={x} cy={y} r="11" fill="none" stroke="#9a5417" strokeWidth="9" /><circle cx={x} cy={y - 1.5} r="11" fill="none" stroke="#d98a35" strokeWidth="7" /></g>)}<Dip at={[68, 65]} color="#fff" /></Plate>],
  [/thali/, () => <><circle cx="48" cy="50" r="44" fill="#000" opacity=".1" /><circle cx="48" cy="48" r="44" fill="#c3cdd0" /><circle cx="48" cy="48" r="39" fill="#e6ecee" /><Dip at={[29, 32]} color="#ee7327" r={12} /><Dip at={[55, 25]} color="#4f9a3e" r={12} /><Dip at={[73, 45]} color="#6b2f1d" r={11} /><Dip at={[67, 69]} color="#fff" r={10} /><path d="M18 58A20 20 0 0 1 54 60Z" fill="#fff" /><circle cx="42" cy="68" r="14" fill="#e6b26a" /><circle cx="38" cy="65" r="2" fill="#a8692a" /><circle cx="46" cy="71" r="2" fill="#a8692a" /></>],
  [/noodle/, () => <Bowl rim="#c5332a" fill="#8b3d1a"><g fill="none" stroke="#f6c65b" strokeWidth="4" strokeLinecap="round"><path d="M20 42C32 28 44 52 74 36M19 52C36 38 48 66 77 47M24 63C40 50 52 76 73 60M31 30C42 24 52 38 65 27M36 73C46 64 54 78 62 70" /></g><path d="M34 45l9 3M57 54l8-4" stroke="#f0752e" strokeWidth="5" strokeLinecap="round" /><Leaf at={[50, 40]} turn={60} /><Leaf at={[42, 61]} turn={-40} /></Bowl>],
  [/salad|sprouts|bowl/, () => <Bowl rim="#2f7d6d" fill="#7cc05a">{([[31, 36], [48, 27], [66, 36], [70, 55], [56, 70], [36, 68], [26, 52]] as P[]).map((p, i) => <g key={i} transform={`translate(${p[0]} ${p[1]}) rotate(${i * 50}) scale(1.7)`}><Leaf at={[0, 0]} /></g>)}<circle cx="38" cy="45" r="7" fill="#e8402f" /><circle cx="60" cy="58" r="7" fill="#e8402f" /><rect x="50" y="36" width="12" height="12" rx="2" fill="#fff3d6" /><rect x="39" y="56" width="11" height="11" rx="2" fill="#fff3d6" /></Bowl>],
  [/roll/, () => <Plate><g transform="rotate(-32 48 48)"><rect x="13" y="38" width="66" height="23" rx="11" fill="#b9782f" /><rect x="13" y="35" width="66" height="23" rx="11" fill="#f0c27c" /><circle cx="24" cy="42" r="2.5" fill="#c98b43" /><circle cx="33" cy="51" r="2.5" fill="#c98b43" /><path d="M42 33H76A11 13 0 0 1 76 60H42Z" fill="#fff" /><path d="M48 33v27M56 33v27M64 33v27" stroke="#e4572e" strokeWidth="2.5" /><circle cx="16" cy="46" r="6" fill="#4f9a3e" /></g></Plate>],
  [/pav bhaji/, () => <Plate><Dip at={[35, 53]} color="#dc4c1e" r={20} /><rect x="31" y="47" width="9" height="8" rx="2" fill="#ffe98f" /><g transform="translate(66 42) scale(.85)"><Bun at={[0, 0]} /></g></Plate>],
  [/vada pav|dabeli/, () => <Plate><path d="M20 56C20 72 76 72 76 56Z" fill="#d18a3a" /><rect x="18" y="47" width="60" height="9" rx="4.5" fill="#4f9a3e" /><rect x="22" y="42" width="52" height="11" rx="5.5" fill="#b9641c" /><path d="M20 44C20 18 76 18 76 44Z" fill="#e9a24c" /><path d="M32 32C38 27 46 25 54 26" stroke="#f9d29b" strokeWidth="4" fill="none" strokeLinecap="round" /></Plate>],
  [/pani puri/, () => <Plate>{([[32, 34], [54, 29], [68, 48], [30, 57], [50, 52]] as P[]).map(([x, y]) => <g key={x}><circle cx={x} cy={y} r="11" fill="#c98025" /><circle cx={x} cy={y - 1} r="10" fill="#efb655" /><ellipse cx={x} cy={y - 2} rx="5" ry="4" fill="#5c8a2c" /></g>)}<Dip at={[56, 73]} color="#4f8a2c" r={10} /></Plate>],
  [/bhel/, () => <Bowl rim="#e6d3a8" fill="#eec06a">{Array.from({ length: 34 }, (_, i) => { const r = 31 * Math.sqrt(i / 34); return <circle key={i} cx={Math.round(48 + r * Math.cos(i * 2.4))} cy={Math.round(48 + r * Math.sin(i * 2.4))} r="3.4" fill={["#fff3cf", "#e4572e", "#fff3cf", "#f7d27a", "#a63b5e"][i % 5]} />; })}<Leaf at={[44, 40]} turn={30} /><Leaf at={[57, 57]} turn={-50} /></Bowl>],
  [/gulab/, () => <Bowl rim="#e9dfcf" fill="#e79a35">{([[37, 39], [60, 42], [47, 60]] as P[]).map(([x, y]) => <g key={x}><circle cx={x} cy={y + 1.5} r="12" fill="#5e230f" /><circle cx={x} cy={y} r="11.5" fill="#8f3d1a" /><path d={`M${x - 6} ${y - 4}q3-4 7-3`} stroke="#d98852" strokeWidth="2.6" strokeLinecap="round" fill="none" /></g>)}</Bowl>],
  [/rasmalai/, () => <Bowl rim="#c98a2e" fill="#fff0c4">{([[37, 40], [60, 41], [48, 60]] as P[]).map(([x, y]) => <g key={x}><circle cx={x} cy={y + 1} r="12" fill="#e5c469" /><circle cx={x} cy={y} r="11" fill="#fffbea" /><path d={`M${x - 3} ${y}l5-2`} stroke="#6fae4e" strokeWidth="3" strokeLinecap="round" /></g>)}</Bowl>],
  [/custard/, () => <Bowl rim="#d6e6ea" fill="#ffe08a"><Chunks color="#ff7a59" shade="#db5638" /><circle cx="54" cy="44" r="5" fill="#8b3f77" /><circle cx="39" cy="50" r="5" fill="#7dbb5a" /></Bowl>],
  [/brownie/, () => <Plate><path d="M24 36L58 27L74 44L40 56Z" fill="#6b3820" /><path d="M24 36V52L40 72V56Z" fill="#472011" /><path d="M40 56V72L74 60V44Z" fill="#582a16" /><path d="M31 38C42 44 52 30 66 43" stroke="#fff1dc" strokeWidth="4" fill="none" strokeLinecap="round" /></Plate>],
  [/chikki/, () => <Plate><rect x="24" y="27" width="48" height="45" rx="5" fill="#a85f1f" /><rect x="24" y="24" width="48" height="45" rx="5" fill="#d98a35" />{SCATTER.map(([x, y], i) => <ellipse key={i} cx={x} cy={y} rx="6" ry="4" transform={`rotate(${i * 40} ${x} ${y})`} fill="#f9dda6" />)}</Plate>],
  [/chole/, () => <Plate><circle cx="58" cy="37" r="20" fill="#c98025" /><circle cx="58" cy="35" r="19" fill="#f3bb62" /><path d="M48 27q6-6 14-4" stroke="#ffe2ae" strokeWidth="4" fill="none" strokeLinecap="round" /><Dip at={[36, 60]} color="#7a3216" r={19} />{([[31, 55], [41, 57], [35, 66], [43, 65]] as P[]).map(([x, y]) => <circle key={y} cx={x} cy={y} r="4" fill="#dba04f" />)}</Plate>],
  [/paratha/, () => <Plate><circle cx="48" cy="48" r="30" fill="#bb7a2c" /><circle cx="48" cy="46" r="30" fill="#eebd74" />{SCATTER.map(([x, y], i) => <ellipse key={i} cx={x} cy={y - 1} rx="5" ry="3.5" fill="#b8732b" />)}<rect x="43" y="37" width="13" height="11" rx="2" fill="#fff2b0" /></Plate>],
];

export function DishArt({ name, className }: { name: string; className?: string }) {
  const key = name.toLowerCase();
  const draw = ART.find(([pattern]) => pattern.test(key))?.[1] ?? (() => curry("#ee7327", paneer));
  return (
    <svg viewBox="0 0 96 96" className={cx("shrink-0", className)} aria-hidden>
      {draw()}
    </svg>
  );
}

const CUISINE_DISHES: Record<string, string[]> = {
  "South Indian": ["Masala Dosa", "Idli Sambar", "Medu Vada"],
  Healthy: ["Quinoa Salad", "Millet Khichdi", "Sprouts Chaat"],
  Chinese: ["Veg Hakka Noodles", "Veg Manchurian", "Schezwan Fried Rice"],
  "North Indian": ["Butter Chicken", "Aloo Paratha", "Dal Makhani"],
  Seafood: ["Prawn Curry", "Fish Fry", "Crab Masala"],
  "Street Food": ["Vada Pav", "Pani Puri", "Bhel Puri"],
  Biryani: ["Hyderabadi Chicken Biryani", "Egg Biryani", "Veg Dum Biryani"],
  Desserts: ["Gulab Jamun", "Chocolate Brownie", "Rasmalai"],
};
/** The same cuisine without meat, fish or egg, for people who eat none. */
const VEG_CUISINE_DISHES: Record<string, string[]> = {
  "North Indian": ["Paneer Butter Masala", "Aloo Paratha", "Dal Makhani"],
  Seafood: ["Veg Thali", "Lemon Rice", "Jeera Rice"],
  Biryani: ["Veg Dum Biryani", "Paneer Biryani", "Jeera Rice"],
  Desserts: ["Gulab Jamun", "Fruit Custard", "Rasmalai"],
};

export function cuisineDishes(cuisine: string, veg: boolean): string[] {
  return (veg && VEG_CUISINE_DISHES[cuisine]) || CUISINE_DISHES[cuisine] || ["Veg Thali", "Masala Dosa", "Veg Hakka Noodles"];
}
