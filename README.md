[![Ask DeepWiki](https://deepwiki.com/badge.svg)](https://deepwiki.com/gwyntel/stop-deadnaming-gwyneth-in-emails)

# stop-deadnaming-gwyneth-in-emails!

I changed my name a while ago, and email didn't get the memo. 🏳️‍⚧️

This is a Cloudflare Email Worker that acts as a mailbox filter, examining and transforming all forwardable incoming mail. It scans all forwardable incoming email, looking for legitimate uses of my previous name (subject lines, display names, plain text and HTML parts of the message), replaces them with my current name, and sends the transformed mail on. It's intentionally on the conservative side, because a broken name transformer is worse than a name transformer that doesn't exist at all.

## How it works

The mail worker fully parses the MIME structure of the incoming email, rather than doing a naive byte-search/replace.

It will only transform the text it should:

- It transforms the content of plain text parts.
- It parses HTML parts with parse5 and transforms only the text nodes. This ensures HTML tags, attributes, link targets, and recognized inline URLs are not transformed. For example, deadnames in the text of hyperlinks won't be broken.
- It makes sure recognized URLs and email addresses in the transformed content are not broken.
- It transforms subject lines, and display name headers (From, Reply-To), because deadnames like to hide out in both places (`From: "Old Name" <someone@...>`).
- It transforms all-caps or all-lowercase matches to the same case as found in the source text.
- It only transforms inline `text/plain` and `text/html` parts (those without `Content-Disposition: attachment` or filename parameters).

The worker transforms the mail and resends it via the Email Service send binding. This is because Cloudflare mail workers can only send mail from addresses on an onboarded Email Service domain. As such, the transformed mail is resent, with `X-Original-From` set to the address in the original `From` header, `X-Original-Recipient` set to the original recipient, and `Reply-To` retaining the original reply addresses or using the original `From` address if no `Reply-To` is present (so replies go back to the original reply address, not the worker).

Signature headers (DKIM, ARC, Received, etc) are stripped from the transformed mail, because they'd be broken anyway. If the mail doesn't need to be transformed, it's just passed through, untouched, via `forward()`.

If the transform script throws for some reason, it will log the error, then forward the original mail. I prefer to just forward the original mail rather than drop mail. If any destination delivery fails, mail will still be sent to all destinations that succeed. The worker throws at the end, so the failures will be seen in logs.

## Config

All configuration is done via env vars. If the configuration is bad, the script will throw when processing a message, rather than making incorrect assumptions.

```json
{
  "MAIL_FROM": "no-reply@example.com",
  "VIA_LABEL": "via example.com",
  "NAME_MAP": "[{\"from\":\"Old Name\",\"to\":\"New Name\"}]",
  "ROUTES": "{\"team@example.com\":[\"a@example.com\",\"b@example.com\"]}",
  "DEFAULT_DESTINATIONS": "[\"owner@example.com\"]"
}
```

- `MAIL_FROM` is the sender address the worker resends mail from.
- `NAME_MAP` is an array of `{from, to}` pairs. This is ordered so longer strings get matched first, meaning a full name will be matched over a nickname.
- `ROUTES` is a map from incoming recipient address to a list of destinations. This means you can set different aliases to different destination addresses.
- `DEFAULT_DESTINATIONS` is an array of default addresses to forward all unmapped addresses to.

## Getting Started

```bash
git clone https://github.com/gwyntel/stop-deadnaming-gwyneth-in-emails.git
cd stop-deadnaming-gwyneth-in-emails
npm install
cp wrangler.example.jsonc wrangler.jsonc   # then edit the vars
npm run check
wrangler deploy
```

Set the Cloudflare Email Routing rules to send mail to the worker, and ensure `DEFAULT_DESTINATIONS` and the destination lists in `ROUTES` are verified destinations in your Email Routing settings. Requires Node 24+ locally, and Workers env with `cloudflare:email` module.

## Why this repo and script are so bluntly named

Because the problem this mitigates is also bluntly blunt. Trans people shouldn't have to manually fix people's data about ourselves, one uncomfortable email at a time. I'd rather this email worker quietly rewrite it so I can move on. 

Thank you to Deepseek 4.1 Flash and Hermes Agent for turning a prompt into a successfully granted wish. Unlicense, do whatever you need it to do.
