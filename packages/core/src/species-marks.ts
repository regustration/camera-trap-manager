// How a report sorts and marks species: by class (哺乳類 / 鳥類 / 其他), with short badges for the conservation level
// (I, II, III: Taiwan Wildlife Conservation Act) and for alien species (外).

export type SpeciesGroup = "mammal" | "bird" | "other";
export type ProtectedLevel = "I" | "II" | "III";

export const SPECIES_GROUPS: ReadonlyArray<{ key: SpeciesGroup; label: string }> = [
  { key: "mammal", label: "哺乳類" },
  { key: "bird", label: "鳥類" },
  { key: "other", label: "其他" },
];

/** The group of a TaiCOL class name; anything else (reptiles, amphibians, unknown) is 其他. */
export const speciesGroup = (className: string | null | undefined): SpeciesGroup =>
  className === "Mammalia" ? "mammal" : className === "Aves" ? "bird" : "other";

export const protectedLevel = (v: unknown): ProtectedLevel | null => (v === "I" || v === "II" || v === "III" ? v : null);

export interface SpeciesMarked {
  group?: SpeciesGroup;
  protectedLevel?: ProtectedLevel | null;
  alien?: boolean;
}

export interface SpeciesBadge {
  kind: "protected" | "alien";
  text: string;
  /** What the short text stands for, for tooltips and screen readers. */
  title: string;
}

export function speciesBadges(s: SpeciesMarked): SpeciesBadge[] {
  const out: SpeciesBadge[] = [];
  if (s.protectedLevel) out.push({ kind: "protected", text: s.protectedLevel, title: `保育類 ${s.protectedLevel} 級` });
  if (s.alien === true) out.push({ kind: "alien", text: "外", title: "外來種" });
  return out;
}

export const BADGE_LEGEND = "I／II／III：保育類等級　外：外來種";

/** Every badge is a square about as wide as one Chinese character of the name beside it, whatever it says. */
export const BADGE_SIZE = 14;

/** The outline and text of one badge with its top left corner at (x, y): the one drawing that charts and tables share. */
export const badgeShape = (b: SpeciesBadge, x: number, y: number, color: string): string =>
  `<rect x="${x}" y="${y}" width="${BADGE_SIZE}" height="${BADGE_SIZE}" rx="3" fill="transparent" stroke="${color}"/>` +
  // the Roman numerals are a little smaller so that III stays inside the square
  `<text x="${x + BADGE_SIZE / 2}" y="${Math.round((y + (b.kind === "alien" ? 10.7 : 10.3)) * 10) / 10}" font-size="${b.kind === "alien" ? 10 : 9}" font-weight="700" text-anchor="middle" fill="${color}">${b.text}</text>`;

/** One badge on its own, for HTML: one em square, in the colour of the element around it. */
export const badgeSvg = (b: SpeciesBadge): string =>
  // half a unit of margin on every side keeps the outline from being clipped
  `<svg width="1em" height="1em" viewBox="-0.5 -0.5 ${BADGE_SIZE + 1} ${BADGE_SIZE + 1}" aria-hidden="true" focusable="false">${badgeShape(b, 0, 0, "currentColor")}</svg>`;

/**
 * Rows split by class, keeping their order inside each group; empty groups are left out. Statistics saved before the
 * class was recorded have no group on any row: they come back as one section without a label.
 */
export function bySpeciesGroup<T extends SpeciesMarked>(rows: readonly T[]): Array<{ label: string | null; rows: T[] }> {
  if (!rows.some((r) => r.group)) return rows.length ? [{ label: null, rows: [...rows] }] : [];
  return SPECIES_GROUPS.map((g) => ({ label: g.label, rows: rows.filter((r) => (r.group ?? "other") === g.key) })).filter((g) => g.rows.length > 0);
}
