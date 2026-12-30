// Human-friendly names for live cattle. The collar serial remains the stable technical key;
// this deterministic assignment means the same collar gets the same name on every device and
// after every refresh. Keeper-confirmed serial-to-name overrides can be added to the map below
// without changing any of the display code.
const COW_DISPLAY_NAMES = Object.freeze([
  "Mabel",
  "Elsie",
  "Bessie",
  "Maud",
  "Nellie",
  "Hilda",
  "Pearl",
  "Ada",
  "Edith",
  "Agnes",
  "Ethel",
  "Dora",
  "Ivy",
  "Winnie",
  "Vera",
  "Florence",
  "Beatrice",
  "Cora",
  "Olive",
  "Ruby",
  "Gladys",
  "Millicent",
  "Winifred",
  "Alma",
  "Clara",
  "Lottie",
  "Minnie",
  "Violet",
  "Sybil",
  "Eliza",
]);

// Keep this as the single place to add confirmed collar assignments. Unknown IDs use the stable
// fallback below so a newly issued collar is never shown without a human-friendly name.
const COW_NAME_OVERRIDES = Object.freeze({});

function cowNameKey(cowOrSerialNo) {
  const cow = cowOrSerialNo && typeof cowOrSerialNo === "object" ? cowOrSerialNo : null;
  const serialNo = cow ? cow.serialNo : cowOrSerialNo;
  const key = String(serialNo ?? "").trim().toLowerCase();
  if (key) return key;
  if (cow && Number.isFinite(Number(cow.latitude)) && Number.isFinite(Number(cow.longitude))) {
    return `position:${Number(cow.latitude).toFixed(5)},${Number(cow.longitude).toFixed(5)}`;
  }
  return "unknown-cow";
}

function cowNameIndex(serialNo) {
  let hash = 2166136261;
  for (const character of cowNameKey(serialNo)) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % COW_DISPLAY_NAMES.length;
}

function cowDisplayName(cowOrSerialNo) {
  const key = cowNameKey(cowOrSerialNo);
  return COW_NAME_OVERRIDES[key] || COW_DISPLAY_NAMES[cowNameIndex(key)];
}
