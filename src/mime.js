// 曰：分 MIME 之流，唯易文字與主題；附檔、鏈接、結構、標頭皆守。
import * as MimeStream from '@portable/mime-stream';
import * as MimeHeaders from '@portable/mime-headers';
import * as Base64 from '@portable/base64';
import * as QuotedPrintable from '@portable/quoted-printable';
import { rewriteHtml } from './html.js';

const MAX_MESSAGE_BYTES = 25 * 1024 * 1024;
const MAX_TEXT_PART_BYTES = 8 * 1024 * 1024;
const MAX_HEADER_BYTES = 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const DROP_ROOT = new Set([
  'return-path', 'sender', 'dkim-signature', 'arc-seal',
  'arc-message-signature', 'arc-authentication-results', 'content-length',
  'received', 'received-spf', 'authentication-results', 'x-cf-spamh-score',
  'feedback-id', 'x-ses-outgoing', 'x-ses-source-arn', 'x-ses-receipt',
  'x-ses-dkim', 'x-original-to', 'delivered-to', 'x-forwarded-to',
  'x-forwarded-for', 'x-name-rewrite', 'x-original-recipient',
  'x-original-from',
]);

const concat = (chunks) => {
  const size = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const output = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; }
  return output;
};
const header = (part, name) => part.headers.find((h) => h.name.toLowerCase() === name)?.value;
const isRoot = (part) => !part.parent;

function isTextBody(part) {
  if (!['text/plain', 'text/html'].includes(part.contentType)) return false;
  const disposition = header(part, 'content-disposition');
  if (disposition) {
    const value = MimeHeaders.parseValue(disposition);
    if (value.value.toLowerCase() === 'attachment' || value.params.filename !== undefined) return false;
  }
  const contentType = header(part, 'content-type');
  if (contentType && MimeHeaders.parseValue(contentType).params.name !== undefined) return false;
  return true;
}

function charsetFor(part) {
  const contentType = header(part, 'content-type');
  return (contentType && MimeHeaders.parseValue(contentType).params.charset) || 'utf-8';
}

function decodeBody(bytes, encoding) {
  if (encoding === 'base64') return Base64.decode(bytes, { mode: 'mime' });
  if (encoding === 'quoted-printable') return QuotedPrintable.decode(bytes);
  if (['7bit', '8bit', 'binary'].includes(encoding)) return bytes;
  throw new Error(`Unsupported Content-Transfer-Encoding: ${encoding}`);
}

function rewriteAddresses(value, replacer) {
  const addresses = MimeHeaders.parseAddresses(value);
  let count = 0;
  const rewritten = addresses.map((entry) => {
    if ('group' in entry) {
      const name = replacer.replaceCore(entry.name);
      count += name.count;
      const group = entry.group.filter((mailbox) => mailbox.address).map((mailbox) => {
        const display = replacer.replaceCore(mailbox.name);
        count += display.count;
        return { ...mailbox, name: display.text };
      });
      return { ...entry, name: name.text, group };
    }
    const display = replacer.replaceCore(entry.name);
    count += display.count;
    return { ...entry, name: display.text };
  }).filter((entry) => 'group' in entry || entry.address);
  return { text: count ? MimeHeaders.formatAddresses(rewritten) : value, count };
}

function firstMailbox(value) {
  return MimeHeaders.parseMailboxes(value).find((entry) => entry.address) ?? null;
}

function finishHeaders(lines) {
  return encoder.encode(lines.map((line) => MimeHeaders.fold(line)).join('\r\n') + '\r\n\r\n');
}

function rewriteRootHeaders(bytes, options, bodyChanged) {
  const { replacer, viaLabel } = options;
  const parsed = MimeHeaders.parseHeaders(decoder.decode(bytes), { maxLength: MAX_HEADER_BYTES });
  const originalFrom = parsed.find((h) => h.name.toLowerCase() === 'from')?.value ?? '';
  const originalReplyTo = parsed.find((h) => h.name.toLowerCase() === 'reply-to')?.value ?? '';
  const mailbox = firstMailbox(originalFrom);
  const display = replacer.replaceCore(mailbox?.name ?? 'Original sender');
  let count = display.count;
  const fromValue = MimeHeaders.formatAddresses([{
    name: `${display.text || mailbox?.address || 'Original sender'} ${viaLabel}`,
    address: options.sender,
  }]);
  const reply = rewriteAddresses(originalReplyTo || originalFrom, replacer);
  count += reply.count;
  const lines = [];
  let sawFrom = false;
  let sawContentType = false;
  let sawTransferEncoding = false;

  for (const field of parsed) {
    const name = field.name.toLowerCase();
    if (DROP_ROOT.has(name)) continue;
    if (name === 'from') {
      sawFrom = true;
      lines.push(`From: ${fromValue}`);
      if (mailbox) lines.push(`X-Original-From: ${mailbox.address}`);
      if (!originalReplyTo && reply.text) lines.push(`Reply-To: ${reply.text}`);
      continue;
    }
    if (name === 'reply-to') { lines.push(`Reply-To: ${reply.text}`); continue; }
    if (name === 'subject') {
      const subject = replacer.replacePlainText(MimeHeaders.decodeWords(field.value));
      count += subject.count;
      lines.push(`${field.name}: ${subject.count ? MimeHeaders.encodeWords(subject.text) : field.value}`);
      continue;
    }
    if (name === 'content-type') {
      sawContentType = true;
      if (bodyChanged) {
        const value = MimeHeaders.parseValue(field.value);
        value.params.charset = 'utf-8';
        lines.push(`${field.name}: ${MimeHeaders.formatValue(value)}`);
      } else lines.push(`${field.name}: ${field.value}`);
      continue;
    }
    if (name === 'content-transfer-encoding') {
      sawTransferEncoding = true;
      lines.push(`${field.name}: ${bodyChanged ? 'quoted-printable' : field.value}`);
      continue;
    }
    // To/Cc、Date、Message-ID、thread、List-* 原樣留之。
    lines.push(`${field.name}: ${field.value}`);
  }
  if (!sawFrom) {
    lines.unshift(`From: ${fromValue}`);
    if (mailbox) lines.push(`X-Original-From: ${mailbox.address}`);
    if (!originalReplyTo && reply.text) lines.push(`Reply-To: ${reply.text}`);
  }
  if (bodyChanged && !sawContentType) lines.push('Content-Type: text/plain; charset=utf-8');
  if (bodyChanged && !sawTransferEncoding) lines.push('Content-Transfer-Encoding: quoted-printable');
  lines.push(`X-Original-Recipient: ${options.originalRecipient}`);
  lines.push('X-Name-Rewrite: 1');
  return { bytes: finishHeaders(lines), count };
}

function rewritePartHeaders(bytes) {
  const parsed = MimeHeaders.parseHeaders(decoder.decode(bytes), { maxLength: MAX_HEADER_BYTES });
  const lines = [];
  let sawContentType = false;
  let sawTransferEncoding = false;
  for (const field of parsed) {
    const name = field.name.toLowerCase();
    if (name === 'content-type') {
      sawContentType = true;
      const value = MimeHeaders.parseValue(field.value);
      value.params.charset = 'utf-8';
      lines.push(`${field.name}: ${MimeHeaders.formatValue(value)}`);
    } else if (name === 'content-transfer-encoding') {
      sawTransferEncoding = true;
      lines.push(`${field.name}: quoted-printable`);
    } else lines.push(`${field.name}: ${field.value}`);
  }
  if (!sawContentType) lines.push('Content-Type: text/plain; charset=utf-8');
  if (!sawTransferEncoding) lines.push('Content-Transfer-Encoding: quoted-printable');
  return finishHeaders(lines);
}

export async function rewriteMime(raw, options) {
  if (!options?.sender || !options?.originalRecipient) throw new Error('sender and originalRecipient are required');
  if (!options.replacer || typeof options.replacer.replaceCore !== 'function') {
    throw new Error('replacer from createReplacer() is required');
  }
  const replacer = options.replacer;
  let replacements = 0;
  let pending = null;

  async function flushPart(controller) {
    if (!pending) return;
    const originalBody = concat(pending.body);
    const decoded = decodeBody(originalBody, pending.part.encoding);
    const originalText = new TextDecoder(charsetFor(pending.part)).decode(decoded);
    const result = pending.part.contentType === 'text/html'
      ? rewriteHtml(originalText, replacer)
      : replacer.replacePlainText(originalText);
    const bodyChanged = result.count > 0;
    let headers;
    if (isRoot(pending.part)) {
      const root = rewriteRootHeaders(pending.header.bytes, options, bodyChanged);
      replacements += root.count;
      headers = root.bytes;
    } else headers = bodyChanged ? rewritePartHeaders(pending.header.bytes) : pending.header.bytes;
    replacements += result.count;
    controller.enqueue({ bytes: headers });
    controller.enqueue({ bytes: bodyChanged
      ? encoder.encode(QuotedPrintable.encode(result.text))
      : originalBody });
    pending = null;
  }

  const transformed = raw
    .pipeThrough(new MimeStream.DecoderStream({
      maxHeaderBytes: MAX_HEADER_BYTES, maxBoundaryLineBytes: 1000, maxParts: 1000,
    }))
    .pipeThrough(new TransformStream({
      async transform(chunk, controller) {
        if (pending && (chunk.type !== 'body' || chunk.part !== pending.part)) {
          await flushPart(controller);
        }
        if (chunk.type === 'headers' && isTextBody(chunk.part)) {
          pending = { part: chunk.part, header: chunk, body: [], size: 0 };
          return;
        }
        if (chunk.type === 'body' && pending?.part === chunk.part) {
          pending.size += chunk.bytes.length;
          if (pending.size > MAX_TEXT_PART_BYTES) throw new Error('Text MIME part exceeds 8 MiB safety limit');
          pending.body.push(chunk.bytes);
          return;
        }
        if (chunk.type === 'headers' && isRoot(chunk.part)) {
          const root = rewriteRootHeaders(chunk.bytes, options, false);
          replacements += root.count;
          controller.enqueue({ bytes: root.bytes });
          return;
        }
        controller.enqueue(chunk);
      },
      async flush(controller) { await flushPart(controller); },
    }))
    .pipeThrough(new MimeStream.EncoderStream());

  const bytes = new Uint8Array(await new Response(transformed).arrayBuffer());
  if (replacements && bytes.length > MAX_MESSAGE_BYTES) throw new Error('Rewritten message exceeds 25 MiB');
  return { bytes, replacements };
}
