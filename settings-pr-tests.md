# Settings translation initialization

The Settings controller prepends its main JavaScript bundle. The bundle translates labels during startup, so the script list needs to register the Settings catalog first.

## Reproduce and verify

1. Use a disposable Nextcloud instance with a non-English user language, such as Russian.
2. Open the account menu and select Personal settings. Go to a section that uses the Settings shell.
3. Check that the Settings labels use the selected language on the first render.
4. Inspect the document's script order. The `settings/l10n/<language>` script should appear once, before `settings/js/main`.
5. Repeat with an English user language and through the administration settings route.

The regression in `PersonalSettingsControllerTest::testSettingsTranslationsLoadBeforeTheMainBundle` builds the real controller response and checks that there is exactly one Settings catalog before the prepended entry point.

## Candidate 030557dcfa

Both changed PHP files passed syntax checks on PHP 8.4. The initialization calls from the upstream parent and the candidate were executed with the actual `OCP\Util` and script sorter from that revision. The test supplied the current locale through a small service stub.

| Locale | Upstream parent | Candidate |
|---|---|---|
| Russian | Core main → Settings main → Russian catalog | Core main → Russian catalog → Settings main |
| English | Core main → Settings main → English catalog | Core main → English catalog → Settings main |

Both candidate runs produced exactly one Settings catalog. This check runs the asset-ordering code in isolation. The corresponding browser check on this revision remains pending.

## Prior evidence

The translation-order regression failed before the fix and passed afterward on the original fork. The earlier localization check used both Settings controllers and recorded four tests and seventeen assertions. The parent of the candidate branch has since moved. The previous browser and PHPUnit runs describe the original fork, with test evidence for the current candidate recorded separately.
