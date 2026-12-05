const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  copy: '©',
  reg: '®',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  bull: '•',
  euro: '€',
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, ent: string) => {
    if (ent[0] === '#') {
      const code =
        ent[1].toLowerCase() === 'x'
          ? parseInt(ent.slice(2), 16)
          : parseInt(ent.slice(1), 10);
      return Number.isFinite(code) && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return NAMED_ENTITIES[ent.toLowerCase()] ?? match;
  });
}

/**
 * Lightweight HTML-to-text for email bodies that have no text/plain part.
 * Keeps paragraph/line structure and link targets; not a full renderer.
 */
export function htmlToText(html: string): string {
  return (
    decodeEntities(
      html
        .replace(/<(head|style|script|title)[^>]*>[\s\S]*?<\/\1>/gi, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(
          /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
          (_m, href: string, label: string) => {
            const text = label.replace(/<[^>]+>/g, '').trim();
            return href.startsWith('mailto:') || !text || text === href
              ? text || href
              : `${text} (${href})`;
          },
        )
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<li\b[^>]*>/gi, '\n• ')
        .replace(/<\/(p|div|tr|h[1-6]|li|ul|ol|table|blockquote)>/gi, '\n')
        .replace(/<(td|th)\b[^>]*>/gi, ' ')
        .replace(/<[^>]+>/g, ''),
    )
      // Invisible characters marketing emails use to pad the preview text.
      .replace(/[\u034f\u00ad\u200b-\u200d\u2060\ufeff]/g, '')
      .replace(/[ \t\u00a0]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );
}

/** Gmail returns part bodies as base64url. */
export function decodeBase64Url(data: string): Buffer {
  return Buffer.from(data, 'base64url');
}

export function formatSize(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}
