import { useEffect, useState } from 'react';
import { initialQuestionnaire, refreshQuestionnaire } from './loader.js';

let current = null;
const listeners = new Set();

export function getQuestionnaire() {
  if (!current) current = initialQuestionnaire().doc;
  return current;
}

function setCurrent(doc) {
  if (doc === current) return;
  current = doc;
  listeners.forEach((fn) => fn(doc));
}

let started = false;
export function startQuestionnaireSync() {
  if (started) return;
  started = true;
  refreshQuestionnaire().then((r) => { if (r?.doc) setCurrent(r.doc); }).catch(() => {});
}

export function useQuestionnaire() {
  const [doc, setDoc] = useState(getQuestionnaire);
  useEffect(() => {
    listeners.add(setDoc);
    setDoc(getQuestionnaire());
    startQuestionnaireSync();
    return () => { listeners.delete(setDoc); };
  }, []);
  return doc;
}
