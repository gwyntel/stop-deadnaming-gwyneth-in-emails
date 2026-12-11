[![Ask DeepWiki](https://deepwiki.com/badge.svg)](https://deepwiki.com/gwyntel/stop-deadnaming-gwyneth-in-emails)

# Stop Deadnaming Gwyneth In Emails

A Cloudflare Email Worker that watches mail arriving at your own domain, replaces a former name
with the current one in everything a human reads, and forwards the result on to one or more real
mailboxes.

**Author:** GwynTel
**License:** Public domain (Unlicense)

## Why

Companies do not reliably update the name on your account. Bank statements, tax notices, loyalty
mail, and every "Hi <old name>!" marketing blast keep arriving years after you told them. You
cannot fix their database from the outside — but you can fix the copy that reaches your inbox.

This Worker sits on your domain's inbound mail. Mail that never mentions the old name is forwarded
untouched. Mail that does mention it is rewritten and re-sent, so what lands in your mailbox reads
as your real name, with links, addresses, attachments, and threading intact.

## What it rewrites, and what it protects

| Rewritten | Left exactly as-is |
|---|---|
| `Subject:` (MIME encoded-words decoded, re-encoded) | URLs, `mailto:` targets, bare email addresses |
| `text/plain` body | HTML tags, attributes, `href`/`src`, CSS, JavaScript, comments |
| `text/html` visible text nodes (entities decoded, re-escaped) | Attachment bytes, attachment filenames, MIME structure |
| `From:` / `Reply-To:` display names | `To:`, `Cc:`, `Date:`, `Message-ID:`, `In-Reply-To:`, `References:`, `List-*` |

A match must be a whole word: `Alice` is replaced, `Alicesville` and `XAlice` are not. Case
follows the original (`ALICE` → `BOB`, `alice` → `bob`, `Alice` → `Bob`).

Header handling is deliberate:

- The rewritten copy is sent from an **aligned address on your own domain**
  (`MAIL_FROM`), with the original sender in `Reply-To:`. A modified body invalidates the original
  DKIM signature, and DMARC evaluates the visible `From:` domain — so presenting the original
  external `From:` would fail authentication. The display name becomes
  `<Original Sender> <VIA_LABEL>`.
- Inbound transport and authentication headers (`Received`, `Authentication-Results`,
  `DKIM-Signature`, `ARC-*`, `Return-Path`, `X-SES-*`, `X-CF-*`, …) are stripped from the resent
  copy; the `send_email` binding rejects them outright. `X-Original-From`,
  `X-Original-Recipient`, and `X-Name-Rewrite: 1` are added.
- `message.forward()` cannot accept replacement MIME, so a rewritten message goes out through the
  `send_email` binding instead. The provider may mint a new `Message-ID` on that path.

Fail-closed vs fail-open:

- A **rewrite failure** (parse error, oversize part) logs metadata and forwards the **original**, so
  mail is never lost to a parsing bug.
- A **configuration error** throws, so the sending server sees a delivery failure. A broken
  deployment is loud rather than a silent hole where mail used to be.
- Logs carry metadata only: recipient, replacement count, destination results. Never bodies,
  subjects, tokens, or raw MIME.

## Architecture

```
sender ──▶ you@yourdomain ──▶ Cloudflare Email Routing rule (worker)
                                        │
                                        ▼
                              stop-deadnaming-gwyneth-in-emails
                                        │
                     ┌──────────────────┴──────────────────┐
                     │ no match                            │ match
                     ▼                                     ▼
             message.forward()                    send_email binding
             (original raw MIME)                   (rewritten MIME)
                     │                                     │
                     └──────────▶ destinations ◀───────────┘
                              (ROUTES + DEFAULT_DESTINATIONS)
```

Email Routing rules can only forward to **one** destination per address, so fan-out to several
mailboxes has to happen inside the Worker — which is also why this Worker routes rather than
relying on the rules.

## Configuration

Everything site-specific is a Worker variable. Nothing personal lives in the code.

| Variable | Required | Meaning |
|---|---|---|
| `MAIL_FROM` | yes | Aligned address on your own domain used as the `From:` of rewritten mail. Must be in the binding's `allowed_sender_addresses`. |
| `NAME_MAP` | yes | JSON array of replacements, e.g. `[{"from":"Alice","to":"Bob"}]`. Several pairs are applied in a single pass, so `Alice→Bob` and `Bob→Carol` never chain. |
| `DEFAULT_DESTINATIONS` | yes | JSON array of mailboxes for any recipient not listed in `ROUTES`, e.g. `["owner@example.com"]`. |
| `ROUTES` | no | JSON object mapping recipient → array of destinations, e.g. `{"team@example.com":["a@example.com","b@example.com"]}`. Keys are matched case-insensitively. |
| `VIA_LABEL` | no | Display-name suffix for rewritten senders. Defaults to `via <domain of MAIL_FROM>`. |

## Setup

1. **Clone and install**

   ```bash
   git clone https://github.com/gwyntel/stop-deadnaming-gwyneth-in-emails
   cd stop-deadnaming-gwyneth-in-emails
   npm install
   npm test
   ```

2. **Write your config**

   ```bash
   cp wrangler.example.jsonc wrangler.jsonc   # gitignored
   ```

   Set `name`, the `vars` above, and the `send_email` binding. Every destination must appear in
   `allowed_destination_addresses`, and every one must already be a **verified** destination
   address in Cloudflare Email Routing — `forward()` and `send()` both refuse unverified ones.

3. **Deploy**

   ```bash
   npm run check        # syntax + unit tests
   npm run deploy:dry   # bundle only
   npm run deploy
   ```

4. **Route mail to it**

   In the zone's Email Routing rules, point the address (or the catch-all) at the Worker:

   ```json
   {"name":"Deadname rewrite","enabled":true,
    "matchers":[{"type":"literal","field":"to","value":"you@yourdomain"}],
    "actions":[{"type":"worker","value":["your-worker-name"]}]}
   ```

   `value` is the **script name**, not an address. A literal rule beats the catch-all; check the
   existing rules first so you do not orphan mail that used to land somewhere else.

5. **Prove it with real mail.** Send yourself two messages through the alias: one with no match
   (must arrive byte-identical as a forward) and one containing the old name (must arrive
   rewritten, from `MAIL_FROM`, with attachments and links intact). `npx wrangler tail` shows the
   `delivery_complete` event with its `replacements` count.

## Tests

```bash
npm test        # node --test: name, html, config, mime, handler
npm run check   # node --check src/index.js && npm test
```

The suite covers whole-word matching and case behavior, protection of URLs and addresses,
HTML text-node-only edits (including entities, `<script>`, `<style>`, comments, malformed markup),
MIME round-tripping of alternatives and attachments, header preservation and stripping, fan-out
delivery, partial-failure reporting, fail-open on rewrite errors, and fail-loud on bad config.

## Limits

- Text parts over 8 MiB or rewritten messages over 25 MiB are refused (original forwarded instead).
- Only `text/plain` and `text/html` leaves are touched; no other content type is parsed.
- A name split across inline markup (`Al<strong>ice</strong>`) is not rewritten — by design, since
  joining across elements risks corrupting the document.
- Delivered `Message-ID` is not guaranteed to be preserved on the rewritten path (provider-minted).
- Nothing is cached; each message is parsed independently.

## License

Public domain — released under the [Unlicense](LICENSE). Do whatever you want
with it; no warranty.
