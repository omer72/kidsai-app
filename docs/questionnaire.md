# Remote questionnaire (שאלון מרחוק)

The "Get to know your child" questionnaire is a JSON file. The app downloads it
from a fixed URL on kidsit.ai, so wording, options and new statements can change
without an app-store release. The website reads the file from Vercel Blob;
storage can change later without updating the app.

## Where it lives

| What | Where |
| --- | --- |
| Bundled fallback (in the app and in `guidance.js`) | `src/questionnaire/questionnaire.json` |
| JSON Schema | `src/questionnaire/questionnaire.schema.json` |
| Validator (app rules + cross-field checks) | `src/questionnaire/validate.js`, CLI `scripts/validate-questionnaire.mjs` |
| Upload script | `scripts/upload-questionnaire.mjs` |
| Blob store | `kidsit-blog-audio` (connected to the Vercel project `kidsit-ai`), host `https://kzkqlmkjzjrtpqmf.public.blob.vercel-storage.com` |
| Production pathname (intended) | `app-questionnaire/questionnaire.json` |
| Production URL (app and guidance server) | `https://kidsit.ai/app-questionnaire/questionnaire.json` |
| Preview/test pathname | `app-questionnaire/preview/questionnaire.json` |
| Preview/test URL | `https://kidsit.ai/app-questionnaire/preview/questionnaire.json` |
| History copies of replaced production files | `app-questionnaire/history/questionnaire-v<version>-<timestamp>.json` |

The production file has not been uploaded yet; that waits for Omer's approval.
Until it exists, or while the website route is not deployed yet, the kidsit.ai
URL returns 404 and every client uses its cached or bundled copy. Neither the
app nor the guidance server fetches the Blob directly.

A build can point at another file with `VITE_QUESTIONNAIRE_URL` (app) — for
example the preview copy. The guidance function reads `QUESTIONNAIRE_URL` if
set, otherwise the production URL. Neither is required.

## How the app loads it

1. First render: the last good cached copy (`localStorage` key
   `kidai.questionnaire.v1`), if it is valid and not older than the bundled
   version; otherwise the bundled copy.
2. In the background the app downloads the remote file (6 s timeout). If it is
   valid JSON, passes validation and its version is not lower than the cached
   or bundled copy, it replaces the current questionnaire and is cached. An
   older file is ignored and the cache is left unchanged.
3. No network, HTTP error, invalid JSON or failed validation: keep the cached
   copy, or the bundled copy if there is no valid cache.

`guidance.js` does the same on the server (cached for 10 minutes per function
instance, 2.5 s timeout) and falls back to the bundled copy.

## File format

```jsonc
{
  "schema": "kidsit-questionnaire/1",   // format id; the app rejects other values
  "version": 2,                          // bump when questions are added or changed
  "sections": [
    {
      "id": "child",
      "layout": "steps",                 // one question per screen
      "title": { "he": "...", "en": "...", "es": "..." },
      "questions": [
        {
          "id": "frustration",           // stable id: never rename or reuse
          "type": "scale",               // single | multi | scale | text
          "required": true,
          "since": 2,                    // version in which it was added
          "title": { "he": "...", "en": "..." },
          "guidanceLabel": "English label used in the guidance prompt",
          "scale": { "min": 1, "max": 5, "minLabel": { "he": "...", "en": "..." }, "maxLabel": { "he": "...", "en": "..." } }
        }
      ]
    },
    {
      "id": "parenting",
      "layout": "group",                 // all statements on one screen
      "optional": true,
      "title": { "he": "...", "en": "..." },
      "instruction": { "he": "...", "en": "..." },
      "scale": { "min": 1, "max": 5, "minLabel": {...}, "maxLabel": {...} },
      "questions": [ /* scale statements; add more here */ ]
    }
  ],
  "retired": [ /* questions no longer shown; saved answers are kept and still sent to guidance */ ]
}
```

Choice questions (`single`, `multi`) have `options`: `{ "id", "text": {he,en}, "guidance", "other"?, "since"? }` and `max`.
Text questions have an optional `placeholder`. Every text needs `he` and `en`; `es` is optional and falls back to English.
`{{name}}` in a title is replaced by the child's name.

## Editing rules

- **Never change or reuse an `id`** of a question or option. Answers are saved
  and read by id, so wording can change freely but an id change detaches saved
  answers.
- To remove a question, move it to `retired` (keep its option ids and
  `guidance`). Its saved answers stay and are still described to guidance.
- To add a question, give it a new id and `"since": <new version>`, and bump
  `version`. Existing users who already completed the questionnaire are then
  offered, once, to answer only the questions added since they last answered
  (optional; "Not now" dismisses it for that version).
- Keep `guidanceLabel` and option `guidance` in English: they go into the prompt.
- A question whose meaning changes completely should get a new id, and the old
  one should be retired (as with `emotions` → `frustration`).

## Update in practice

1. Edit `src/questionnaire/questionnaire.json` (and bump `version` if questions were added or changed).
2. Validate:
   ```
   npm run questionnaire:validate
   npm test
   ```
   `npm test` runs the questionnaire tests and then the validator, so any CI job that runs `npm test` checks the file. The upload script also validates and refuses an invalid file.
3. Try it on the preview copy:
   ```
   npm run questionnaire:upload -- --dry-run
   npm run questionnaire:upload            # uploads to app-questionnaire/preview/questionnaire.json
   node scripts/validate-questionnaire.mjs --url https://kidsit.ai/app-questionnaire/preview/questionnaire.json
   ```
   To see the preview copy in the app, build or run with `VITE_QUESTIONNAIRE_URL=https://kidsit.ai/app-questionnaire/preview/questionnaire.json`.
4. Publish to production (only after approval):
   ```
   npm run questionnaire:upload -- --target production --confirm-production
   node scripts/validate-questionnaire.mjs --url https://kidsit.ai/app-questionnaire/questionnaire.json
   ```
   The script first saves the current production file under `app-questionnaire/history/`.
   Blob may serve the previous copy for up to 60 seconds (`cache-control-max-age 60`). The website
   caches its response for 60 seconds, with up to 60 more seconds of stale-while-revalidate.
   The upload needs the store's read-write token in `BLOB_READ_WRITE_TOKEN`, or a
   Vercel CLI logged in and linked to `kidsit-ai`. Never commit the token.
5. Commit the edited JSON too, so the bundled fallback matches production in the next app release.

## Rollback

- Fastest: re-upload the previous file.
  ```
  vercel blob get app-questionnaire/history/<file>.json > previous.json    # or take it from git history
  npm run questionnaire:validate -- previous.json
  npm run questionnaire:upload -- --file previous.json --target production --confirm-production
  ```
- Or delete the production blob (`vercel blob del app-questionnaire/questionnaire.json`): clients that
  never cached it use the bundled copy; clients that cached the bad copy keep it until a valid file is published,
  so prefer re-uploading a good file.
- Before uploading, set the rolled-back file's `version` to the current published version plus 1 (or keep it
  equal). The app and the guidance function ignore a remote file whose version is lower than their cached copy
  or the bundled copy, so a rollback with an old, lower version would not reach them.

## Existing users

- Answers are stored by id, so unchanged questions keep their answers.
- The old question "how the child usually manages emotions" (`emotions`) was replaced by the frustration
  scale (`frustration`). Old `emotions` answers stay saved and are still described to guidance as
  "(earlier questionnaire)".
- Birth date was removed from the add/edit child form. Birth dates already saved stay stored and are still
  used for the child's age.
- A parent who completed the questionnaire sees a card on the Kids screen offering to answer only the new
  questions (frustration, independence, part B). It is optional and dismissed for that questionnaire version
  as soon as the parent opens it. Pressing Back to leave the update without finishing, "Not now", switching
  tabs, or reloading after opening it all leave the card dismissed, so it does not return on every visit.
  Previously saved answers are kept. The parent can still open the full questionnaire from the child's edit
  form. If the parent has neither opened nor dismissed the card, it remains visible. A later questionnaire
  version that adds questions offers the card again.

## Scale keyboard controls

The scale is an ARIA radio group with one Tab stop: the selected value, or the first value if none is selected.
Arrow keys move and select (left and right follow the reading direction, so they are flipped in Hebrew), and
Home and End go to the first and last value. Enter and Space select the focused value and never clear it.
Optional questions have a separate "Clear answer" button.
