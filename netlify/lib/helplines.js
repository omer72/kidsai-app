// Single source of truth for Israeli helpline numbers.
// Numbers were checked against gov.il. PENDING NAAMA'S APPROVAL:
// do not treat these as finally approved by the parenting-methodology lead.
// Set HELPLINE_CONFIG.enabled to false to revert every language to wording
// without phone numbers.
export const HELPLINE_CONFIG = Object.freeze({
  enabled: true,
  approval: 'pending Naama\'s approval',
  languages: Object.freeze(['he']),
});

export const HELPLINES = Object.freeze({
  police: Object.freeze({ number: '100', he: 'משטרה', en: 'the police', es: 'la policía' }),
  medical: Object.freeze({ number: '101', he: 'מד״א', en: 'local emergency medical services', es: 'los servicios médicos de emergencia locales' }),
  eran: Object.freeze({ number: '1201', he: 'ער״ן', en: 'a crisis support line', es: 'una línea de ayuda en crisis' }),
  welfare: Object.freeze({ number: '118', he: 'מוקד משרד הרווחה', en: 'local child protection or social services', es: 'los servicios locales de protección infantil' }),
});

export function helplineNumbersEnabled(language) {
  return HELPLINE_CONFIG.enabled && HELPLINE_CONFIG.languages.includes(language);
}

export function serviceName(id, language = 'en') {
  const h = HELPLINES[id];
  if (!h) throw new Error('unknown helpline ' + id);
  if (language === 'he') return helplineNumbersEnabled(language) ? h.he + ' ' + h.number : h.he;
  return language === 'es' ? h.es : h.en;
}
