---
name: update-notion-cal-event-pipeline
description: Update the Google Sheets and Notion schemas and the type-safe NotionCalEvent pipeline when a host-form or calendar database schema changes.
---

# Updating the Notion Calendar event pipeline

Use this skill when the Host Form Google Sheet headers or Notion Calendar database
properties/options have changed and the `NotionCalEvent` pipeline needs updating.
The goal is to keep the downloaded schemas, input validation, event model, and
Notion payload mapping consistent without changing behavior for unchanged form
fields.

## 1. Ask how the schemas will be provided

Before inspecting or downloading schemas, ask the user:

> Have you already downloaded the new Notion and/or Google Sheets schemas, or
> would you like me to download them?

If the user already downloaded them, use those files and ask for their paths if
they are not available in the workspace. Confirm they represent the intended
production schemas; do not download another copy unless the user asks for it.
If the user wants you to download them, continue to the production check below.
Do not choose to download on the user's behalf without asking.

## 2. Confirm production access before downloading

The schema script reads credentials and database/sheet identifiers from the
environment. **Before running it, ask the user to verify that the active
environment is configured for the production Notion database and production
Google Sheet, not test or development resources.** Ask for confirmation only;
never ask the user to paste secrets or print environment variable values.

For example:

> Before I download schemas, please confirm that the active environment uses the
> production Notion integration/database and production Google Sheets
> credentials/document/sheet (not testing or development). Do not share the
> secret values.

Wait for confirmation. If the user cannot confirm production configuration, do
not run the script; ask them to configure the correct environment or provide
verified schema files instead. Do not infer production status from variable
names or from the script's log messages.

## 3. Download and stage the schema snapshots

1. Read `get-database-props.js` to confirm its current inputs and outputs.
2. After production confirmation, run `node get-database-props.js` from the
   repository root. It fetches:
   - Notion properties using `NOTION_INTEGRATION_TOKEN` and
     `NOTION_CALENDAR_ID`, writing `notion.properties`.
   - The Google Sheet's first-row headers using `GOOGLE_SHEETS_KEY_FILE`,
     `GOOGLE_SHEETS_DOC_ID`, and `GOOGLE_SHEETS_SHEET_NAME`, writing
     `sheet.properties`.
3. Check that both outputs exist and contain the expected production schema.
   The script starts two asynchronous fetches; do not assume one success means
   both completed. Report a fetch or parse failure and resolve it before
   continuing.
4. Compare each downloaded output to its current tracked source **before**
   replacing anything:
   - `notion.properties` against `src/assets/notionCalSchema.ts`
   - `sheet.properties` against `src/assets/googleSheetSchema.ts`
5. Move/rename the downloaded schema data into the source assets by updating
   these exact tracked files:
   - `notion.properties` -> `src/assets/notionCalSchema.ts`
   - `sheet.properties` -> `src/assets/googleSheetSchema.ts`

   The `.properties` outputs are JSON; the destination files must remain
   TypeScript modules. Wrap/export the data as `notionCalSchema` and
   `googleSheetSchema`, respectively, and preserve the `as const` literal
   typing required by downstream types. Keep any existing schema
   timestamp/comment accurate. Do not commit credentials or leave the raw root
   `.properties` outputs in place of the source modules.

If the user supplies schema files directly, compare those with the tracked
modules instead; do not download another copy unless needed and confirmed.

## 4. Classify every schema difference

Make a concise inventory of additions, removals, renames, type changes, and
option changes before editing pipeline behavior. Diff the new and old schemas;
do not treat a renamed property/header as an unrelated addition and deletion.
Trace each changed item through the pipeline and decide whether it is managed
by `NotionCalEvent`.

The main code locations are:

| Concern                      | Exact location                       | What to keep in sync                                                                                                         |
| ---------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Google Form response headers | `src/assets/googleSheetSchema.ts`    | The `googleSheetSchema` array; it determines `HostFormResponse` keys.                                                        |
| Notion database snapshot     | `src/assets/notionCalSchema.ts`      | The exported `notionCalSchema` property object and its `select.options` / `multi_select.options` arrays.                     |
| Event model and property map | `src/types/notion.ts`                | `NotionCalEvent` interface (`INotionCalEvent` when imported elsewhere) and `notionFieldByProp`.                              |
| Form validation and mapping  | `src/event-notion/NotionCalEvent.ts` | `hostFormShape` / `HostFormResponseSchema`, its refinements and transform, and the class's explicit `readonly` event fields. |

Important details:

- `googleSheetSchema` is the array of form header strings. Adding, removing,
  or renaming a header changes the `HostFormResponse` type in
  `src/types/googleSheet.ts`; update every corresponding use in
  `HostFormResponseSchema`, its refinements, and its transform.
- The Notion schema is an object, not an array. Its option lists are arrays
  nested under the relevant property. In `src/types/notion.ts`, exported lists
  such as `eventTypes`, `studentOrgs`, `eventLocations`, and
  `fundingStatuses` are derived from those options; update the source schema
  rather than duplicating derived choices.
- `notionFieldByProp` maps Notion property names (keys) to `NotionCalEvent`
  model fields (values). Add or update a mapping only for properties the
  pipeline manages. Remove a mapping only when the property is intentionally no
  longer managed.
- `notionLocationTag` in `src/types/notion.ts` is a manually maintained
  venue-choice-to-Notion-location mapping. Review it when either form venue
  answers or Notion `Location` choices change. `EventLocationType` is also
  manual and represents the form's location answers; it is not derived from
  Notion schema options.
- In `src/event-notion/NotionCalEvent.ts`, the
  `hostFormShape satisfies Record<keyof HostFormResponse, z.ZodTypeAny>` check
  requires the validation shape to match the sheet headers. The transform
  produces `INotionCalEvent`, and the class's explicit `readonly` fields
  implement that event model. Resolve type errors by aligning these contracts
  and mappings, not by weakening types or adding unsafe casts.

## 5. Resolve form-validation questions before changing behavior

For every added, renamed, removed, or materially changed form question, identify
what is not specified: whether it is required, accepted values, parsing or
coercion, defaults, conditional requirements, handling of old/blank responses,
and which Notion event field(s) it populates. Ask the user targeted questions
for every ambiguity and wait for answers **before** choosing validation or
mapping behavior. Do not guess, silently use a fallback, or change behavior
because a new header looks similar to an old one.

This is especially important when editing `HostFormResponseSchema`: preserve
the existing validation of every unchanged field, including its defaults,
coercions, enum behavior, and `superRefine` conditions. Do not reformat or
rewrite unchanged validation as part of this update. If a changed question
affects a condition involving other fields, ask whether that rule should change
and what the intended cases are.

Ask before removing an existing managed Notion field or dropping a form answer
from the output. Confirm whether it is intentionally retired, where existing
submissions should map, and whether the corresponding event-model field should
remain. Do not silently discard submitted information.

## 6. Update the pipeline and type contracts

Apply the confirmed schema changes through the relevant paths:

1. Update `googleSheetSchema` and/or `notionCalSchema` from the verified
   snapshots.
2. In `src/types/notion.ts`, update the `NotionCalEvent` interface and
   `notionFieldByProp` together so every managed Notion property maps to a
   compatible model field. Update manual venue mappings if applicable. Review
   derived enum types and guards for new/removed Notion options.
3. In `src/event-notion/NotionCalEvent.ts`, update only the affected
   `hostFormShape` entries, relevant refinements, and the transform to produce
   the confirmed `INotionCalEvent` values. Keep unchanged validation intact.
   Update the class's explicit `readonly` fields when the event interface
   changes.
4. If a Notion property type changes, check whether it is supported by
   `ValueByType`, `PayloadByType`, and `builders` in the relevant files. Ask
   about intended semantics if the new type or conversion is unclear; do not
   force it through an unrelated existing type.
5. Update directly related documentation when the pipeline's behavior or
   assumptions change.

Do not modify generated build output or unrelated pipeline behavior.

## 7. Verify and report

Before finishing:

- Review the final diff against the schema-difference inventory. Confirm that
  every intended schema addition, change, and removal is reflected in the
  appropriate pipeline location, and that unchanged field validation did not
  change.
- Run `yarn build` to verify the type-safe schema, interface, mapping,
  transform, and class contracts.
- Run formatting and lint checks on changed TypeScript files, following the
  repository's Prettier and ESLint configuration.
- Report the schema differences, the files and pipeline behavior changed, the
  questions answered by the user, and the validation results. Call out any
  schema or behavior changes that remain blocked or unverified.
