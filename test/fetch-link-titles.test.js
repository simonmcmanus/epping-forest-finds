const test = require("node:test");
const assert = require("node:assert/strict");
const { cleanTitle, extractTitle, wikipediaTitle, collectUrls } = require("../scripts/fetch-link-titles");

test("a Wikipedia article URL gives its title without fetching", () => {
  assert.equal(wikipediaTitle("https://en.wikipedia.org/wiki/Turpin%27s_Cave"), "Turpin's Cave - Wikipedia");
  assert.equal(wikipediaTitle("https://en.wikipedia.org/wiki/Tom_King_(highwayman)"), "Tom King (highwayman) - Wikipedia");
  assert.equal(wikipediaTitle("https://example.org/wiki/Foo"), null);
});

test("cleanTitle decodes entities, collapses whitespace and title-cases shouting", () => {
  assert.equal(cleanTitle("  Dick &amp; Tom\n  &#8211; &#x2019;s  "), "Dick & Tom – ’s");
  assert.equal(cleanTitle("EPPING FOREST GHOSTS"), "Epping Forest Ghosts");
  assert.equal(cleanTitle("BBC"), "BBC");
  assert.equal(cleanTitle("BBC NEWS"), "BBC News");
  assert.equal(cleanTitle("THE LEGEND OF DICK TURPIN"), "The Legend of Dick Turpin");
  assert.equal(cleanTitle("FOREST LEAVES—SPRING 2020"), "Forest Leaves—Spring 2020");
  assert.equal(cleanTitle("UK WW2 A12 HISTORY"), "UK WW2 A12 History");
  assert.equal(cleanTitle("OF MICE"), "Of Mice");
  assert.equal(cleanTitle("A1"), "A1");
});

test("cleanTitle rejects empty and bot or error page titles", () => {
  for (const bad of ["", "   ", "Just a moment...", "Access Denied", "404 Not Found", "Page not found", "Error", "Verifying Device", null, 5]) {
    assert.equal(cleanTitle(bad), null, String(bad));
  }
});

test("extractTitle reads the title tag, falling back to og:title", () => {
  assert.equal(extractTitle("<html><head><TITLE>\n Hello &amp; welcome </TITLE></head></html>"), "Hello & welcome");
  assert.equal(extractTitle('<head><title></title><meta content="Shared name" property="og:title"></head>'), "Shared name");
  assert.equal(extractTitle("<head><title>Just a moment...</title></head>"), null);
  assert.equal(extractTitle("<p>no title</p>"), null);
});

test("collectUrls gathers sources, source_links and external link URLs once", () => {
  const urls = collectUrls({ locations: [
    { source_links: ["https://a.test/", 5], external_links: [{ url: "https://b.test/" }, { title: "x" }] },
    { sources: ["https://a.test/", "https://c.test/"] },
  ] });
  assert.deepEqual([...urls].sort(), ["https://a.test/", "https://b.test/", "https://c.test/"]);
});

test("cleanTitle keeps apostrophes inside words, handles accents and capitalises subtitles", () => {
  assert.equal(cleanTitle("TURPIN'S CAVE"), "Turpin's Cave");
  assert.equal(cleanTitle("TURPIN\u2019S CAVE"), "Turpin\u2019s Cave");
  assert.equal(cleanTitle("CAF\u00c9 ROYAL"), "Caf\u00e9 Royal");
  assert.equal(cleanTitle("HISTORY: A GUIDE"), "History: A Guide");
  assert.equal(cleanTitle("HISTORY - A GUIDE"), "History - A Guide");
  assert.equal(cleanTitle("HISTORY \u2013 THE GUIDE"), "History \u2013 The Guide");
  assert.equal(cleanTitle("GHOSTS OF THE FOREST"), "Ghosts of the Forest");
});

test("a bot-check page never becomes a link's title", () => {
  for (const bad of ["Checking your browser...", "Please Wait...", "Verify you are human", "Verifying your browser", "Robot Check", "Security Checkpoint", "Vercel Security Checkpoint", "PLEASE WAIT", "One moment, please..."]) {
    assert.equal(cleanTitle(bad), null, bad);
    assert.equal(extractTitle(`<head><title>${bad}</title></head>`), null, bad);
  }
});
