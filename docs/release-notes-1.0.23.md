# Kidsit AI 1.0.23 release notes

Paste-ready store text only. Checked against questionnaire v2 in `src/questionnaire/questionnaire.json` and `docs/questionnaire.md` (PR #35, `a827279`).

Character counts are JavaScript string length (UTF-16 code units), which is how both stores count. Limits: App Store 4000, Play 500.

Play upload reads the Play sections from `release-notes/play/en-US.txt` and `release-notes/play/he-IL.txt`. Those files are the text below, with no extra heading.

## App Store (English)

4000 character limit. This text is 245 characters.

```
We've updated the questionnaire that helps us get to know your child, so our guidance can better fit your family.

- New questions about frustration, independence and your parenting.
- The questionnaire now updates without needing an app update.
```

## App Store (Hebrew)

4000 character limit. This text is 180 characters.

```
עדכנו את שאלון ההיכרות עם הילדים שלכם, כדי שההכוונה שתקבלו תתאים לכם עוד יותר.

- שאלות חדשות על תסכול, על עצמאות ועל ההורות שלכם.
- מעכשיו השאלון מתעדכן גם בלי לעדכן את האפליקציה.
```

## Google Play (English)

500 character limit. This text is 201 characters.

```
We've updated the questionnaire that helps us get to know your child, with new questions about frustration, independence and your parenting. The questionnaire now updates without needing an app update.
```

## Google Play (Hebrew)

500 character limit. This text is 135 characters.

```
עדכנו את שאלון ההיכרות עם הילדים שלכם. נוספו שאלות על תסכול, על עצמאות ועל ההורות שלכם. מעכשיו השאלון מתעדכן גם בלי לעדכן את האפליקציה.
```
