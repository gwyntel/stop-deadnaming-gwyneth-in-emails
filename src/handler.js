// 曰：無犯則原轉；有犯則自本域重送，Reply-To 歸原寄者；一投敗，餘仍投，終報之。
//     配壞則拋，寧使郵退而知之，勿默然棄之。
import { readConfig, destinationsFor } from './config.js';
import { createReplacer } from './name.js';
import { rewriteMime } from './mime.js';

export function createEmailHandler(EmailMessage, { rewrite = rewriteMime, loadConfig = readConfig } = {}) {
  // 名配之編譯，按配之文而 cache，勿每信重編。
  const replacers = new Map();
  function prepare(env) {
    const settings = loadConfig(env);
    const key = JSON.stringify(settings.pairs);
    let replacer = replacers.get(key);
    if (!replacer) {
      replacer = createReplacer(settings.pairs);
      replacers.set(key, replacer);
    }
    return { settings, replacer };
  }

  return async function email(message, env) {
    const { settings, replacer } = prepare(env);
    if (!message.canBeForwarded) {
      console.log(JSON.stringify({ event: 'not_forwardable', recipient: message.to }));
      return;
    }
    const destinations = destinationsFor(message.to, settings);
    let rewritten = null;
    let replacements = 0;
    try {
      const result = await rewrite(message.raw, {
        sender: settings.mailFrom,
        originalRecipient: message.to,
        viaLabel: settings.viaLabel,
        replacer,
      });
      if (result.replacements) {
        rewritten = result.bytes;
        replacements = result.replacements;
      }
    } catch (error) {
      console.error(JSON.stringify({
        event: 'rewrite_failed_fail_open', recipient: message.to,
        error: error instanceof Error ? error.message : String(error),
      }));
    }

    const failures = [];
    for (const destination of destinations) {
      try {
        if (rewritten) {
          const body = new Blob([rewritten]).stream();
          await env.EMAIL.send(new EmailMessage(settings.mailFrom, destination, body));
        } else await message.forward(destination);
      } catch (error) {
        failures.push(destination);
        console.error(JSON.stringify({
          event: 'destination_failed', recipient: message.to, destination,
          error: error instanceof Error ? error.message : String(error),
          code: error && typeof error === 'object' && 'code' in error ? String(error.code) : undefined,
        }));
      }
    }
    console.log(JSON.stringify({
      event: 'delivery_complete', recipient: message.to, replacements,
      destinations: destinations.length, failures: failures.length,
    }));
    if (failures.length) throw new Error(`Delivery failed for ${failures.length} destination(s)`);
  };
}
