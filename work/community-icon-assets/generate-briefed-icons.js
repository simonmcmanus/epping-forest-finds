const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "briefed");
const rankDir = path.join(root, "ranks");
const badgeDir = path.join(root, "badges");
fs.mkdirSync(rankDir, { recursive: true });
fs.mkdirSync(badgeDir, { recursive: true });

const palette = {
  forest: "#4f8b62",
  forestDeep: "#205b3c",
  tree: "#2f6f4e",
  accent: "#4fc97e",
  slate: "#2e3a46",
  gold: "#c58b00",
  halo: "#f0b83a",
  goldInk: "#5c4600",
  tint: "#fbf0c8",
  paper: "#f6f5f2",
  purple: "#7f4f9f",
  olive: "#76702f",
  rust: "#b95838",
  locked: "#8a948d",
  lockedFace: "#eef1ec",
};

const esc = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[char]));
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" fill="none" aria-hidden="true">${body}</svg>\n`;
const line = (color, width = 22) => `stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"`;
const fill = (color) => `fill="${color}"`;
const dot = (x, y, r, color) => `<circle cx="${x}" cy="${y}" r="${r}" ${fill(color)}/>`;
const leaf = (x, y, scale, color, rotation = 0) => `<path d="M${x} ${y}c${50 * scale} ${-45 * scale} ${100 * scale} ${-42 * scale} ${112 * scale} ${-38 * scale}c${-6 * scale} ${58 * scale} ${-48 * scale} ${92 * scale} ${-112 * scale} ${38 * scale}Z" transform="rotate(${rotation} ${x} ${y})" ${fill(color)}/>`;
const tick = (color, width = 24) => `<path d="m198 264 36 36 82-92" ${line(color, width)}/>`;
const treeMini = (x, y, scale, color) => `<path d="M${x} ${y + 68 * scale}v${38 * scale}" ${line(color, 12 * scale)}/><path d="M${x - 38 * scale} ${y + 70 * scale}c${-16 * scale} ${-30 * scale} ${4 * scale} ${-54 * scale} ${32 * scale} ${-54 * scale}c${-2 * scale} ${-24 * scale} ${22 * scale} ${-38 * scale} ${42 * scale} ${-24 * scale}c${22 * scale} ${15 * scale} ${24 * scale} ${43 * scale} ${4 * scale} ${68 * scale}Z" ${fill(color)}/>`;

const rankArt = {
  seedling: (c) => `<path d="M256 392V202" ${line(c.ink, 24)}/><path d="M256 224c-8-64-56-98-126-96 2 70 47 112 126 96Z" ${fill(c.ink)}/><path d="M256 286c11-54 50-81 112-79-3 59-42 89-112 79Z" ${fill(c.ink)}/><path d="M184 392c34-15 110-15 144 0" ${line(c.accent, 18)}/>`,
  sapling: (c) => `<path d="M256 406V214M256 284l-70-70M256 300l74-74M256 239l31-68" ${line(c.ink, 22)}/><path d="M180 203c27-29 63-30 93-9-4 39-38 58-93 42Z" ${fill(c.ink)}/><path d="M301 197c28-29 64-30 93-9-4 39-38 58-93 42Z" ${fill(c.ink)}/><path d="M244 163c3-34 27-56 58-58 9 32-10 57-58 58Z" ${fill(c.accent)}/><path d="M204 406c31-16 74-16 104 0" ${line(c.accent, 18)}/>`,
  woodward: (c) => `<path d="M256 400V245M256 290 204 238M256 302l59-62M256 257l4-40" ${line(c.ink, 25)}/><path d="M108 229c0-60 47-91 93-78 22-57 92-70 127-20 58-7 92 36 72 87 41 9 53 50 28 79H107c-26-18-25-51 1-68Z" ${fill(c.ink)}/><path d="M171 394c26-18 57-18 84 0 27-18 58-18 86 0" ${line(c.accent, 18)}/><path d="M112 228h286" ${line(c.accent, 13)}/>`,
  warden: (c) => `<path d="m256 55 150 60v117c0 105-60 173-150 219-90-46-150-114-150-219V115Z" ${line(c.ink, 24)}/><path d="M256 366V204M256 257l-53-55M256 273l58-58" ${line(c.ink, 21)}/><path d="M164 211c8-51 45-77 85-65-5 50-35 76-85 65ZM267 146c40-12 77 14 85 65-50 11-80-15-85-65Z" ${fill(c.accent)}/><path d="M171 183c27-30 54-30 81-8-5 37-34 50-81 39ZM260 175c25-23 56-22 81 8 0 31-28 44-81 39Z" ${fill(c.ink)}/><path d="M173 391c33-22 55-22 83 0 28-22 51-22 83 0" ${line(c.accent, 17)}/>`,
};

const badgeArt = {
  firstCheck: (c) => `<path d="M190 430V151c0-28 20-49 46-49s46 21 46 49v279" ${line(c.ink, 30)}/><path d="M173 177h134M173 236h134M173 295h134" ${line(c.accent, 14)}/>${tick(c.ink, 26)}`,
  tenChecks: (c) => `${treeMini(125, 185, 1.05, c.ink)}${treeMini(210, 137, 1.15, c.ink)}${treeMini(300, 168, 1.1, c.ink)}${treeMini(373, 208, .85, c.ink)}${treeMini(270, 244, .82, c.accent)}${tick(c.ink, 22)}`,
  fiftyChecks: (c) => `<circle cx="256" cy="256" r="184" ${line(c.accent, 13)}/>${treeMini(157, 204, .72, c.ink)}${treeMini(220, 166, .85, c.ink)}${treeMini(294, 167, .85, c.ink)}${treeMini(355, 205, .72, c.ink)}${tick(c.ink, 28)}<path d="M140 124 154 91M372 124 358 91M110 194 76 181M402 194l34-13" ${line(c.accent, 13)}/>` ,
  secondOpinion: (c) => `<path d="M90 286c48-102 121-121 166-50-39 72-97 90-166 50ZM422 286c-48-102-121-121-166-50 39 72 97 90 166 50Z" ${fill(c.ink)}/>${tick(c.accent, 25)}`,
  treeFinder: (c) => `<path d="M178 413V247M178 276l-67-65M178 301l70-64" ${line(c.ink, 24)}/><path d="M104 211c24-31 59-34 92-12-3 43-39 61-92 48ZM218 236c27-31 61-31 91-9-5 42-39 56-91 44Z" ${fill(c.ink)}/><path d="M372 111c53 0 82 39 82 78 0 58-82 119-82 119s-82-61-82-119c0-39 29-78 82-78Z" ${fill(c.accent)}/><circle cx="372" cy="189" r="23" ${fill(c.paper)}/>` ,
  placeSpotter: (c) => `<path d="M120 407V225h240v182" ${line(c.ink, 22)}/><path d="M99 225h282M144 225v-43h192v43M154 289h56v118h-56ZM273 289h55v118h-55Z" ${line(c.ink, 18)}/><path d="M355 135c42 0 70 28 70 65 0 48-70 96-70 96s-70-48-70-96c0-37 28-65 70-65Z" ${fill(c.purple)}/><circle cx="355" cy="197" r="20" ${fill(c.paper)}/><path d="m408 250 49 49" ${line(c.purple, 20)}/>`,
  weekStreak: (c) => `<circle cx="256" cy="256" r="130" ${line(c.accent, 17)}/><path d="M256 126v-40M256 426v-40M126 256H86M426 256h-40M164 164l-28-28M348 348l28 28M348 164l28-28M164 348l-28 28" ${line(c.accent, 13)}/>${[0,1,2,3,4,5,6].map((i) => leaf(236 + Math.cos(i * Math.PI * 2 / 7) * 130, 233 + Math.sin(i * Math.PI * 2 / 7) * 130, .23, i === 3 ? c.ink : c.accent, i * 51)).join("")}`,
  loughtonPlaqueHunter: (c) => `<path d="M112 157h288v228H112Z" ${line(c.ink, 22)}/><path d="M137 132h238M137 410h238" ${line(c.accent, 18)}/><path d="M256 213c30-42 63-42 92-16-5 56-42 79-92 58-50 21-87-2-92-58 29-26 62-26 92 16Z" ${fill(c.ink)}/><path d="M256 207v139M206 346h100" ${line(c.accent, 15)}/>` ,
  eppingPlaqueHunter: (c) => `<path d="M112 157h288v228H112Z" ${line(c.ink, 22)}/><path d="M137 132h238M137 410h238" ${line(c.accent, 18)}/><path d="M155 324h202M182 324V226h148v98M168 226l88-61 88 61" ${line(c.ink, 19)}/><path d="M256 165v159" ${line(c.accent, 14)}/>` ,
  plaqueCompletist: (c) => `<path d="M135 330 92 167l145-37 43 163Z" ${line(c.ink, 19)}/><path d="m237 292 42-165 145 37-43 163Z" ${line(c.ink, 19)}/><path d="M256 98 392 151v106c0 92-54 151-136 198-82-47-136-106-136-198V151Z" ${line(c.accent, 20)}/><path d="M256 383V250M256 285l-45-45M256 297l48-52" ${line(c.ink, 18)}/><path d="M189 239c7-42 38-63 71-52-4 41-29 62-71 52ZM263 187c33-11 64 10 71 52-42 10-67-11-71-52Z" ${fill(c.ink)}/>` ,
};

const makePalette = (locked) => locked
  ? { ink: palette.locked, accent: palette.locked }
  : { ink: palette.ink || palette.goldInk, accent: palette.accent || palette.gold };

const ranks = [
  ["seedling", "Seedling"], ["sapling", "Sapling"], ["woodward", "Woodward"], ["warden", "Warden"],
];
const badges = [
  ["first-check", "First check", "firstCheck"], ["ten-checks", "Ten checks", "tenChecks"], ["fifty-checks", "Fifty checks", "fiftyChecks"],
  ["second-opinion", "Second opinion", "secondOpinion"], ["tree-finder", "Tree finder", "treeFinder"], ["place-spotter", "Place spotter", "placeSpotter"],
  ["week-streak", "Week streak", "weekStreak"], ["loughton-plaque-hunter", "Loughton plaque hunter", "loughtonPlaqueHunter"], ["epping-plaque-hunter", "Epping plaque hunter", "eppingPlaqueHunter"],
  ["plaque-completist", "Plaque completist", "plaqueCompletist"],
];

for (const [id, name] of ranks) {
  const rankColors = {
    seedling: { ink: palette.slate, accent: palette.forest },
    sapling: { ink: "#25663f", accent: palette.forest },
    woodward: { ink: palette.goldInk, accent: palette.gold },
    warden: { ink: "#3f2f00", accent: palette.gold },
  }[id];
  fs.writeFileSync(path.join(rankDir, `${id}.svg`), svg(rankArt[id](rankColors)));
}

for (const [id, name, art] of badges) {
  fs.writeFileSync(path.join(badgeDir, `${id}.svg`), svg(badgeArt[art]({ ink: palette.goldInk, accent: palette.gold })));
  fs.writeFileSync(path.join(badgeDir, `${id}-locked.svg`), svg(badgeArt[art]({ ink: palette.locked, accent: palette.locked })));
}

fs.writeFileSync(path.join(root, "manifest.json"), `${JSON.stringify({ ranks: ranks.map(([id, name]) => ({ id, name, file: `ranks/${id}.svg` })), badges: badges.map(([id, name]) => ({ id, name, file: `badges/${id}.svg`, lockedFile: `badges/${id}-locked.svg` })), colors: palette, notes: "Transparent centre art for the app's existing medal wrappers; no text is embedded." }, null, 2)}\n`);
