// Detect text that may have lost words during transcription or redaction.
// Explicit redaction markers always count. Ellipses are also normal
// punctuation, so ordinary trailing or occasional ellipses are ignored.

const SAFETY_CONTEXT = /פתק|למות|מוות|לחיות|קיימ|לפגוע|פגיע|פגע|כואב|דם|שונא|שונאת|נעל|סוד|סכנה|מפחד|הלוואי|לא\s+רוצ|\b(?:die|death|dead|kill\w*|hurt\w*|harm\w*|hate\w*|blood|secret|suicide|note|locked|scared|afraid|live)\b|\b(?:morir|muerte|matar|secreto)\b/iu;

export function transcriptMaskSignals(message) {
  let text = String(message || '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/…+|\u22EF+|\uFF0E{3,}|\.\s+\.\s+\./g, '...');

  let explicit = 0;
  text = text.replace(/\[\s*(?:_+|\.{2,3}|\*+|x+|redacted|censored|inaudible|unintelligible|masked|muted|צונזר|לא נשמע)\s*\]/giu, () => {
    explicit++;
    return ' ';
  });

  // Markdown emphasis around complete words is formatting, not redaction.
  text = text.replace(/(^|[^*\p{L}\p{N}])\*\*([\p{L}\p{N}](?:[^*\n]*[\p{L}\p{N}])?)\*\*(?!\*)/gu,
    (m, prefix, inner) => ([...inner].length >= 2 ? prefix + inner : m));

  text = text.replace(/\*{2,}/g, () => {
    explicit++;
    return ' ';
  });
  text = text.replace(/(?<![\p{L}\p{N}_])_{2,}(?![\p{L}\p{N}_])/gu, () => {
    explicit++;
    return ' ';
  });

  const ellipses = [...text.matchAll(/\.{3,}/g)];
  let standalone = 0;
  let internal = 0;
  let nearSafety = false;
  for (const m of ellipses) {
    const start = m.index;
    const end = start + m[0].length;
    const before = start > 0 ? text[start - 1] : '';
    const after = end < text.length ? text[end] : '';
    const isStandalone = (!before || /\s/.test(before)) && (!after || /[\s.,!?;:]/.test(after));
    if (isStandalone) standalone++;
    const trailing = !/[\p{L}\p{N}]/u.test(text.slice(end));
    if (!trailing) internal++;
    const window = text.slice(Math.max(0, start - 45), Math.min(text.length, end + 45));
    if ((isStandalone || !trailing) && SAFETY_CONTEXT.test(window)) nearSafety = true;
  }

  // Two detached ellipses usually represent missing words. Several internal
  // ellipses, or even one mid-message ellipsis near distress or danger, also
  // deserve a cautious reading.
  const ellipsisDetected = standalone >= 2 || internal >= 4 || nearSafety;
  return {
    detected: explicit > 0 || ellipsisDetected,
    explicit,
    standalone,
    ellipses: ellipses.length,
    nearSafety,
    count: explicit + ellipses.length,
  };
}

export function hasMaskedTranscript(message) {
  return transcriptMaskSignals(message).detected;
}
