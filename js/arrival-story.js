// Arrival stories: the one or two true lines about where someone is standing, for a plaque, a veteran tree
// or a walk stop (spec/spec-native.md "Tree alerts"). Pure: "" means there is nothing true to say.

const ARRIVAL_STORY_MAX = 140;
// A sentence cut keeping less than this says too little ("Royal Gunpowder Mills."), so words are kept instead.
const ARRIVAL_STORY_MIN_SENTENCES = 60;
// A full stop after one of these, or after initials ("W. W."), does not end a sentence.
const ARRIVAL_STORY_ABBREVIATION = /(?:^|[\s("'‘“])(?:(?:[A-Z]\.)*[A-Z]|St|Mr|Mrs|Dr|Rev|Revd|Sir|Lt|Col|Capt|Gen|Prof|Mt|Jr|Sr|Co|Ltd|No|c|ca)\.$/;

// Where the sentences of a text end: the index just past each closing mark.
function arrivalStorySentenceEnds(text) {
  const ends = [];
  for (const match of text.matchAll(/[.!?]+["'’”)]*(?=\s|$)/g)) {
    const end = match.index + match[0].length;
    const next = text.slice(end).trimStart();
    if (next && (/^[a-z]/.test(next) || ARRIVAL_STORY_ABBREVIATION.test(text.slice(0, match.index + 1)))) continue;
    ends.push(end);
  }
  return ends;
}

// At most ARRIVAL_STORY_MAX characters: whole sentences where enough of them fit, else whole words and "…".
function capArrivalStory(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  if (text.length <= ARRIVAL_STORY_MAX) return /[.!?…]["'’”)]*$/.test(text) ? text : `${text}.`;
  const end = arrivalStorySentenceEnds(text).filter((at) => at <= ARRIVAL_STORY_MAX).pop();
  if (end >= ARRIVAL_STORY_MIN_SENTENCES) return text.slice(0, end);
  const cut = text.slice(0, ARRIVAL_STORY_MAX);
  const space = cut.lastIndexOf(" ");
  return `${(space > 0 ? cut.slice(0, space) : cut.slice(0, ARRIVAL_STORY_MAX - 1)).replace(/[\s,;:(–—-]+$/, "")}…`;
}

function plaqueArrivalStory(place) {
  return capArrivalStory(place?.plaqueDetails?.inscription || place?.folkloreSummary);
}

// The register spells a form many ways ("Veteran_Pollard", "Veteran _ Multistem_pollard").
function arrivalStoryTreeForm(treeForm) {
  const form = String(treeForm || "").replace(/_/g, " ").replace(/\s+/g, " ").trim().replace(/^(?:veteran|v)\b\s*/i, "").toLowerCase();
  if (form === "maiden" || form === "remnant") return `${form} tree`;
  return form;
}

// `namedStory` is the named-tree registry's entry for this tree, when it has one. Never states an age.
// A girth under a metre is not credible for a veteran tree, so it is left out.
function treeArrivalStory(tree, namedStory) {
  const history = namedStory?.historicalSignificance;
  const told = String((Array.isArray(history) ? history[0] : history) || "").trim();
  if (told) {
    const first = told.slice(0, arrivalStorySentenceEnds(told)[0] || told.length);
    const name = String(namedStory.name || "").trim();
    return capArrivalStory(!name || first.toLowerCase().includes(name.toLowerCase()) ? first : `${name}. ${first}`);
  }
  const form = arrivalStoryTreeForm(tree?.treeForm);
  const metres = Number(tree?.girthMetres);
  const girth = Number.isFinite(metres) && metres >= 1 ? Math.round(metres * 10) / 10 : 0;
  if (!form && !girth) return "";
  const noun = form || "veteran tree";
  const facts = `${/^[aeiou]/.test(noun) ? "An" : "A"} ${noun}${girth ? `, ${girth} m round` : ""}.`;
  if (girth < 3) return facts;
  // About 1.7 m of trunk to each pair of outstretched arms.
  const people = Math.max(2, Math.floor(girth / 1.7));
  return `${facts} It takes ${people} or ${people + 1} people to reach round it.`;
}

// Legend and folklore read as such only with their caveat, so they are never shortened.
const ARRIVAL_STORY_LEGEND = /legend|folklore|tradition|ghost|myth|rumour/i;

// A stop's fact is only told when the walk's own data puts no part of it low, and a legend only whole.
function walkStopArrivalStory(stop) {
  const confidence = String(stop?.confidence || "");
  if (/\blow\b/i.test(confidence)) return "";
  const fact = String(stop?.fact || "").replace(/\s+/g, " ").trim();
  const legend = ARRIVAL_STORY_LEGEND.test(`${stop?.kind || ""} ${confidence} ${fact}`);
  return legend && fact.length > ARRIVAL_STORY_MAX ? "" : capArrivalStory(fact);
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { capArrivalStory, plaqueArrivalStory, treeArrivalStory, walkStopArrivalStory };
}
