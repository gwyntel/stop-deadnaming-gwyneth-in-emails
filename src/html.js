// 曰：只易文中字，不動標籤、屬性、鏈接；實體先解後易，再以數碼實體護之。
import { parseFragment } from 'parse5';

const SKIPPED = new Set(['script', 'style']);

function escapeText(text) {
  let output = '';
  for (const character of text) {
    const point = character.codePointAt(0);
    if (character === '&') output += '&amp;';
    else if (character === '<') output += '&lt;';
    else if (character === '>') output += '&gt;';
    else if (point > 0x7e) output += `&#${point};`;
    else output += character;
  }
  return output;
}

export function rewriteHtml(html, replacer) {
  if (!replacer || typeof replacer.replaceCore !== 'function') {
    throw new Error('rewriteHtml needs a replacer from createReplacer()');
  }
  const fragment = parseFragment(html, { sourceCodeLocationInfo: true });
  const edits = [];

  function walk(node, skipped = false) {
    const ignore = skipped || SKIPPED.has(node.tagName);
    if (node.nodeName === '#text' && !ignore && node.sourceCodeLocation) {
      // 文中之鏈接與郵址亦守之：以 replacePlainText，勿僅 replaceCore。
      const result = replacer.replacePlainText(node.value);
      if (result.count) {
        edits.push({
          start: node.sourceCodeLocation.startOffset,
          end: node.sourceCodeLocation.endOffset,
          text: escapeText(result.text),
          count: result.count,
        });
      }
    }
    for (const child of node.childNodes ?? []) walk(child, ignore);
    if (node.content) walk(node.content, ignore);
  }

  walk(fragment);
  edits.sort((a, b) => b.start - a.start);
  let text = html;
  let count = 0;
  // 由後向前代換，舊位移不亂。
  for (const edit of edits) {
    text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
    count += edit.count;
  }
  return { text, count };
}
