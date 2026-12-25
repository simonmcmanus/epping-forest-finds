// The one table of invite names, run through all three copies of the name rule: the server (test/beta-access.test.js),
// the invite page (test/e2e/56-beta-access.spec.js) and the app's welcome (test/e2e/69-beta-handoff.spec.js).
const GOOD_NAMES = ["J.R.", "J. R. Smith", "Mary-Jane", "Mary\u2010Jane", "Mary\u2011Jane", "O'Brien", "O\u2019Brien", "Smith Jr."];
const BAD_NAMES = ["evil.example.com", "evil.example", "St.John", "a.bc", "\u092a.\u092a\u094d\u0930", "O\u2018Brien", "Mary\u2013Jane", "\u2010\u2011", ".'-", "\u115F", "\u1160", "\u3164", "\uFFA0", "Sam\u3164",
  // Other characters that draw nothing, which would also hide a web address from the rule.
  "evil.\u034Fexample", "evil.\uFE0Fexample", "evil.\u17B4example", "Sam\u034F", "Sam\uFE0F", "Sam\u{E0100}", "Sam\u17B4"];

module.exports = { GOOD_NAMES, BAD_NAMES };
