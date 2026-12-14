/**
 * The `@` and `#` of the composer. The box shows what a person reads ("@Ana Kola", "#1042"); what is sent carries
 * erp-api's tokens (`<@uuid>`, `<!everyone>`, `<#order:uuid>`, `message-tokens.ts` `parseTokens`). The two are kept apart:
 * a pick remembers its display and its token, and the swap happens once, on send.
 */

/** A menu that is open: which character started it, where it starts in the text and what has been typed after it. */
export interface MentionTrigger {
  char: "@" | "#";
  /** Index of the `@` or `#` in the text. */
  start: number;
  query: string;
}

/** What a person picked: the text shown in the box and the token that stands for it on the wire. */
export interface PickedToken {
  shown: string;
  token: string;
}

/** The menu the caret is in: an `@` or `#` at the start of a word, with no space since. */
export function triggerAt(text: string, caret: number): MentionTrigger | null {
  const found = /(^|\s)([@#])([^\s@#]*)$/u.exec(text.slice(0, caret));
  if (!found) return null;
  const query = found[3] ?? "";
  return { char: found[2] === "#" ? "#" : "@", start: caret - query.length - 1, query };
}

/**
 * The display a pick of `token` gets: `shown`, or "@Ana Kola (2)", "(3)"… when that display already stands for
 * someone else, so two people with one name stay two mentions (`withTokens` swaps by display).
 */
export function distinctShown(picked: readonly PickedToken[], shown: string, token: string): string {
  let candidate = shown;
  for (let n = 2; picked.some((p) => p.shown === candidate && p.token !== token); n++) candidate = `${shown} (${n})`;
  return candidate;
}

const TOKEN = /<@([0-9a-fA-F-]{36})>|<!everyone>|<#order:([0-9a-fA-F-]{36})>/g;

/**
 * A sent message's text as the box shows it, for editing: "@Ana Kola" for `<@uuid>`, "@everyone", "#1042" for an
 * order with a number, each with its pick, so `withTokens` turns them back on save. A token the reader can't name (a
 * mention missing from `mentions`, an order without a number, a partner's `<#order>`) stays as it is, so saving keeps it.
 */
export function editableText(message: {
  body: string;
  mentions: readonly { user_id: string; name: string }[];
  references: readonly { id: string; number: number | null }[];
}): { text: string; picked: PickedToken[] } {
  const names = new Map(message.mentions.map((mention) => [mention.user_id.toLowerCase(), mention.name]));
  const numbers = new Map(message.references.map((reference) => [reference.id.toLowerCase(), reference.number]));
  const picked: PickedToken[] = [];
  const take = (shown: string, token: string) => {
    const display = distinctShown(picked, shown, token);
    if (!picked.some((p) => p.shown === display)) picked.push({ shown: display, token });
    return display;
  };
  const text = message.body.replace(TOKEN, (token: string, userId: string | undefined, orderId: string | undefined, at: number, body: string) => {
    // `withTokens` swaps a display back only at the start of a word and before a non-letter; elsewhere ("(<@id>)")
    // the token stays as it is, or saving would turn the mention into plain words.
    const before = at === 0 ? "" : body.charAt(at - 1);
    const after = body.charAt(at + token.length);
    if ((before !== "" && !/\s/u.test(before)) || /[\p{L}\p{N}_]/u.test(after)) return token;
    if (userId) {
      const name = names.get(userId.toLowerCase());
      return name ? take(`@${name}`, token) : token;
    }
    if (orderId) {
      const number = numbers.get(orderId.toLowerCase());
      return number === undefined || number === null ? token : take(`#${number}`, token);
    }
    return take("@everyone", token);
  });
  return { text, picked };
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The text with each picked display swapped for its token. A display the person edited away (a letter deleted from
 * the name) no longer matches and goes as plain text, so a half-edited mention never points at someone.
 */
export function withTokens(text: string, picked: readonly PickedToken[]): string {
  let out = text;
  // The longest first, so "@Ana Kola" is taken before "@Ana".
  for (const { shown, token } of [...picked].sort((a, b) => b.shown.length - a.shown.length)) {
    const whole = new RegExp(`(^|\\s)${escaped(shown)}(?![\\p{L}\\p{N}_])`, "gu");
    out = out.replace(whole, (_match, lead: string) => `${lead}${token}`);
  }
  return out;
}
