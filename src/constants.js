export const DEFAULT_KIDS = [
];

// `label` is the English source-of-truth used by the backend prompt to GPT.
// `labelKey` / `hintKey` / `descKey` are i18n keys for UI rendering.
export const LOCATIONS = [
  { id: 'inside', label: 'Inside', hint: 'Home', labelKey: 'chips.location.inside', hintKey: 'chips.location.insideHint' },
  { id: 'outside', label: 'Outside', hint: 'Yard / park', labelKey: 'chips.location.outside', hintKey: 'chips.location.outsideHint' },
  { id: 'public', label: 'Public', hint: 'Store, street', labelKey: 'chips.location.public', hintKey: 'chips.location.publicHint' },
  { id: 'car', label: 'In the car', hint: 'Moving', labelKey: 'chips.location.car', hintKey: 'chips.location.carHint' },
];

// `tint` is a semantic mood color used by the History list to give each
// entry a quick-scan accent. Keep these distinct enough to differentiate
// at a glance without being alarming.
export const MOODS = [
  { id: 'upset',   label: 'Upset',   glyph: '😣', tint: '#C97A50', labelKey: 'chips.mood.upset' },
  { id: 'anxious', label: 'Anxious', glyph: '😟', tint: '#A78A52', labelKey: 'chips.mood.anxious' },
  { id: 'angry',   label: 'Angry',   glyph: '😠', tint: '#C25A4A', labelKey: 'chips.mood.angry' },
  { id: 'tired',   label: 'Tired',   glyph: '😴', tint: '#8B91A8', labelKey: 'chips.mood.tired' },
  { id: 'happy',   label: 'Happy',   glyph: '😊', tint: '#5BA888', labelKey: 'chips.mood.happy' },
  { id: 'defiant', label: 'Defiant', glyph: '😤', tint: '#B07246', labelKey: 'chips.mood.defiant' },
];

export const INVOLVED = [
  { id: 'alone', label: 'Just us', labelKey: 'chips.involved.alone' },
  { id: 'sibling', label: 'Sibling', labelKey: 'chips.involved.sibling' },
  { id: 'coparent', label: 'Co-parent', labelKey: 'chips.involved.coparent' },
  { id: 'family', label: 'Family', labelKey: 'chips.involved.family' },
  { id: 'stranger', label: 'Stranger', labelKey: 'chips.involved.stranger' },
];

export const URGENCY = [
  { id: 'low', label: 'Low', desc: 'I have a minute', dot: '#4AAE8C', labelKey: 'chips.urgency.low', descKey: 'chips.urgency.lowDesc' },
  { id: 'med', label: 'Medium', desc: 'Escalating', dot: '#E5A64B', labelKey: 'chips.urgency.medium', descKey: 'chips.urgency.mediumDesc' },
  { id: 'high', label: 'High', desc: 'Right now', dot: '#D94A5C', labelKey: 'chips.urgency.high', descKey: 'chips.urgency.highDesc' },
];

// Fallback response used when no API key is set, or as a placeholder.
export const DEMO_RESPONSE = {
  situation: 'transitions',
  title: 'A need for control, not defiance',
  summary: 'Two-year-olds often melt down when a good moment has to end. She is likely tired and trying to hold on, not trying to disobey.',
  sections: [
    {
      kind: 'what',
      label: 'What happened',
      body: 'Leaving the park triggered a big protest. Your toddler hit the ground and refused to walk. You felt the eyes of other parents and asked her twice, then lifted her.',
    },
    {
      kind: 'why',
      label: 'Why it happened',
      body: 'At 2, fun ending, hunger, and a public setting stack up fast. Her body went into protest before she had words for it.',
    },
    {
      kind: 'try',
      label: 'What to try next time',
      items: [
        { icon: '🎯', h: 'Signal transitions early', b: 'Give two short warnings before leaving, then let her pick the last thing she does.', move: 'choice' },
        { icon: '❤️', h: 'Name the feeling first', b: '"You were having so much fun. It’s really hard to stop." Don’t fix, just name it.', move: 'name_feeling' },
        { icon: '🤝', h: 'Offer a small choice', b: '"Do you want to walk to the car holding my hand, or hopping?" Control returns, meltdown softens.', move: 'acknowledge' },
      ],
    },
    {
      kind: 'tonight',
      label: 'If you want to reconnect tonight',
      body: 'Before bed, tell her: "Today was hard at the park. I love you even when you’re having big feelings." No lecture. Just that.',
    },
  ],
};

const DEMO_RESPONSE_HE = {
  situation: 'transitions',
  title: 'צורך בשליטה, לא התרסה',
  summary: 'בגיל שנתיים התפרקות היא דבר נפוץ כשרגע טוב נגמר. הפעוטה כנראה עייפה ומנסה להיאחז, לא מנסה שלא לציית.',
  sections: [
    {
      kind: 'what',
      label: 'מה קרה',
      body: 'היציאה מהפארק עוררה מחאה גדולה. הפעוטה נפלה על הרצפה בחניון וסירבה ללכת. הרגשתם את המבטים, שאלתם אותה פעמיים, ואז הרמתם אותה.',
    },
    {
      kind: 'why',
      label: 'למה זה קרה',
      body: 'בגיל שנתיים, סוף הכיף, רעב ומקום ציבורי מצטברים מהר. הגוף עבר למחאה לפני שהיו לה מילים לזה.',
    },
    {
      kind: 'try',
      label: 'מה לנסות בפעם הבאה',
      items: [
        { icon: '🎯', h: 'סמנו מעבר מוקדם', b: 'שתי אזהרות קצרות לפני שעוזבים, ואז היא בוחרת את הדבר האחרון שעושים.', move: 'choice' },
        { icon: '❤️', h: 'קודם נותנים שם לרגש', b: '״היה לך כל כך כיף. קשה מאוד לעצור.״ בלי לתקן, רק לתת שם.', move: 'name_feeling' },
        { icon: '🤝', h: 'הציעו בחירה קטנה', b: '״רוצה ללכת לאוטו יד ביד, או לקפוץ?״ כשהשליטה חוזרת, ההתפרקות מתרככת.', move: 'acknowledge' },
      ],
    },
    {
      kind: 'tonight',
      label: 'אם רוצים להתחבר שוב הערב',
      body: 'לפני השינה אפשר לומר: ״היום היה קשה בפארק. אוהבים אותך גם כשיש רגשות גדולים.״ בלי הטפה. רק את זה.',
    },
  ],
};

export function demoResponse(lang) {
  return String(lang || '').toLowerCase().startsWith('he') ? DEMO_RESPONSE_HE : DEMO_RESPONSE;
}

// "Get to Know Your Child" intake. The questions live in
// src/questionnaire/questionnaire.json (bundled fallback of the remote file on
// Vercel Blob). Kept as an export for older imports.
export { BUNDLED_QUESTIONNAIRE as INTAKE_QUESTIONNAIRE } from './questionnaire/loader.js';
