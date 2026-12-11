// 曰：諸名之配，一次而易；網址、郵址、他詞皆不犯。大小寫從其原形。

const PROTECTED = /(?:https?:\/\/|mailto:)[^\s<]+|www\.[^\s<]+|\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// 原詞大寫則新名亦大寫，原詞小寫則新名亦小寫，餘則依所配之形。
function matchCase(match, replacement) {
  if (match === match.toUpperCase()) return replacement.toUpperCase();
  if (match === match.toLowerCase()) return replacement.toLowerCase();
  return replacement;
}

export function createReplacer(pairs) {
  if (!Array.isArray(pairs) || pairs.length === 0) {
    throw new Error('createReplacer needs a non-empty array of {from,to}');
  }
  const byTerm = new Map();
  for (const { from, to } of pairs) {
    const key = String(from).toLowerCase();
    if (!byTerm.has(key)) byTerm.set(key, to);
  }
  // 長詞在前，免其為短詞所先食。
  const alternatives = [...byTerm.keys()]
    .sort((left, right) => right.length - left.length)
    .map(escapeRegExp);
  const terms = new RegExp(`(?<![A-Za-z0-9_])(?:${alternatives.join('|')})(?![A-Za-z0-9_])`, 'gi');

  function replaceCore(input) {
    let count = 0;
    const text = String(input ?? '').replace(terms, (match) => {
      const replacement = byTerm.get(match.toLowerCase());
      if (replacement === undefined) return match;
      count += 1;
      return matchCase(match, replacement);
    });
    return { text, count };
  }

  function replacePlainText(input) {
    const source = String(input ?? '');
    let count = 0;
    let cursor = 0;
    let text = '';
    // 先存鏈接與郵址，勿改其內；其餘逐段易名。
    for (const match of source.matchAll(new RegExp(PROTECTED))) {
      const start = match.index;
      const end = start + match[0].length;
      const before = replaceCore(source.slice(cursor, start));
      text += before.text + match[0];
      count += before.count;
      cursor = end;
    }
    const tail = replaceCore(source.slice(cursor));
    return { text: text + tail.text, count: count + tail.count };
  }

  return { replaceCore, replacePlainText };
}
