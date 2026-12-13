// Helpers for Forge LLM responses. Pure: no Forge imports.

/**
 * Message content can be a string or an array of parts (Spike E), so read both. Unknown part
 * shapes are ignored rather than trusted.
 */
export function contentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') return (part as { text: string }).text;
      return '';
    })
    .join('');
}
