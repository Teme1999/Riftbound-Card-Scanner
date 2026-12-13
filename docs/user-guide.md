# Using Riftbound Scanner

[Download for Windows x64](https://github.com/Teme1999/Riftbound-Card-Scanner/releases/latest) · [Project overview](../README.md) · [Community help](https://github.com/Teme1999/Riftbound-Card-Scanner/discussions)

## Installation and updates

Download the **`.msi`** file under **Assets** on the latest release. The signature file, `latest.json` and source archives are for other workflows. The installer includes the scanner and card references. A first installation may need network access to set up Microsoft Edge WebView2.

Windows may display a SmartScreen or unknown publisher warning. Check that the installer came from this project's GitHub release. The built-in updater uses its own package signature. Windows publisher verification is a separate check.

Open **Settings** for three independent updates.

| Control | What it updates | Network source |
| --- | --- | --- |
| **Update Card Database** | New cards, later additions to a set and missing or empty files for previously downloaded cards still in the gallery | Riot card gallery and card image hosts |
| **Price Cache → Press to update** | Price snapshot and exchange rates | [Community price CSV](https://github.com/cristian-bravo/riftbound-prices) and European Central Bank |
| **App Updates → Check for updates → Install update** | Windows application and bundled assets | [GitHub Releases](https://github.com/Teme1999/Riftbound-Card-Scanner/releases) |

Retry a partially completed card update to fetch missing entries. A new set does not require retraining the detector. During an app update, the scanner stops capture and attempts to save your current data before installation. Windows can close the app during this step.

## Scanning and review

This guide describes the source version. If your installed release lacks the JSON controls or the separate CSV buttons below, keep the current Windows profile and export CSV before upgrading.

### Camera

1. Put the card on a plain surface in diffuse light. Keep the whole card upright inside the guide, including the bottom edge with the collector number.
2. Select **Scan → Camera → Enable Camera**. For a known stack, you can select one or more sets. For mixed cards or uncertain printings, use **All sets**. Check the filter again after restarting.
3. Turn on **Auto-scan** for continuous scanning. **Scan overlay** controls only the outline and candidate preview. A name on the camera image means the scanner has a candidate. Wait for a new **Pending** row or the acceptance sound before moving on.
4. For consecutive copies of the same printing, use **+** on the pending row. Auto-scan suppresses immediate repeats. Edit condition, language, foil and promo status before adding a batch.
5. Check the collector number against the physical card, especially for runes, alternate artwork and cards with shared illustrations. Choose individual rows or **Add all**. The trash button removes checked rows or asks to clear the whole batch when nothing is checked. **Undo last** reverses the most recent transfer or removal until the next card change or restart.
6. Use **Stop camera** when finished. Leaving the Scan tab stops the camera. Returning to Scan restarts it if the camera view was active when you left.

For a single card, turn off auto-scan and tap the preview to scan. If the result is uncertain, check the suggested candidates or use **Manual add** in the desktop side panel. Widen the window if this panel is hidden.

### Photo upload

Use **Scan → Upload** to choose or drop a photo. Leave space between cards and keep the text readable. Check each region against the original photo. Use **Select ready** to include verified matches. For an uncertain row, check the printing and choose **Confirm card** or select the correct card. Changing the quantity alone leaves that row out of bulk actions. **Add** puts selected rows directly into the collection. **CSV** exports the selected rows from the photo. Choose the set filter before uploading. To switch sets after recognition, finish the current review, choose **New** and upload the photo again with the new filter.

### When a card takes too long

| Symptom | Try this |
| --- | --- |
| Blurry or moving card | Keep the camera fixed, pause between cards and use refocus if available. |
| Bright sleeves or heavy shadows | Move the light to the side and light both halves of the card evenly. |
| The wrong printing appears | Switch to **All sets**, make the footer legible and verify the full code by hand. |
| No card detected | Leave a small margin around all edges, check the selected camera and try a photo. |
| A new card is missing | Run **Update Card Database** and check set coverage in **Settings**. |

In **Settings → Camera Input**, choose a device and capture profile. **Automatic** prefers 1080p, **Balanced** prefers 720p and **Low light** prefers 720p at 15 fps. The actual format depends on the camera. The app remembers the profile per device and uses automatic focus, exposure and white balance where available. **Settings → Scan Sound** lets you test or mute the local chime and adjust its volume.

Text recognition uses English. The language field describes a copy in your collection. Similarity scores are visual comparisons and do not give a probability of correct identification. [Technical details and validation limits](scanner-experiments.md)

## Collection and CSV

Search the collection by name or number. Check the condition, language, quantity and finish on each row. Choose **CSV · all** for the full collection or **CSV · results** for the active search. The number beside each button counts physical copies.

Select **Settings → Export Format** before exporting.

- **CardNexus / PowerTools** writes seven columns. It strips `*` from collector numbers and uses `OGNX` for promos, so distinct printings can produce identical rows. Check the warning before continuing.
- **Piltover Archive** includes variant information and preserves starred codes from the card database. Prefer this layout when checking those printings.

Inspect a few rows before importing a large batch into another tool. The receiving service may have its own rules for variant codes.

## Price snapshots

The app matches a community TCGplayer snapshot by set, collector number and compatible name. Prices are stored in USD. Other currencies use exchange rates from the European Central Bank or bundled fallback rates. **Price Cache** shows how many database printings have prices, the snapshot date, import time and rate source. **Clear price cache** removes the downloaded prices and currency rates together. You can refresh them later without losing any cards.

Conflicting or missing entries can show **No price**. A total can therefore cover only part of a collection. Foil, condition and language do not have independent prices in this source.

## Storage and backups

Use **Settings → Stored data** in the desktop app to open the folders for the current Windows user.

| Data | Location |
| --- | --- |
| Application and bundled assets | Installation folder, normally `C:\Program Files\Riftbound Scanner\` |
| Collection, pending rows and up to 12 recent scan events | IndexedDB (`riftbound-library`) in `%LOCALAPPDATA%\com.teme1999.riftboundscanner\EBWebView` |
| Preferences and original migration data | localStorage in the same WebView2 profile |
| Imported matcher data and price cache | Separate IndexedDB (`riftbound-scanner`) in the same profile |
| Additional downloaded card images | `%LOCALAPPDATA%\Teme1999\RiftboundScanner\data\cards` |

### Save and restore

1. Choose **Settings → Stored data → Download JSON backup**. Keep the file outside the app profile. It includes the collection, pending rows, recent scan history, batch defaults, export format, set filter, currency, sound and overlay preferences.
2. On the destination computer, update the card database to match your collection. Images, prices, models and device-specific paths stay on the original computer. Unknown printings keep their identifying details, but images may be unavailable.
3. Save a copy of the destination collection first. Choose **Restore JSON backup**, select the file and verify the copy counts. Confirming replaces the collection, pending queue and portable settings. **Undo last restore** works until another card change or restart. The backup limit is 32 MiB and 100,000 rows. CSV files cannot restore a session.

The first launch migrates the former lists together, reads them back and keeps the original localStorage values. Older releases do not see later changes. Never delete or move the WebView2 profile to clear a cache.

If a save fails, the screen keeps the last committed rows. Keep the window open. Choose **Back up unsaved changes** for a copy including the pending operation, then **Retry saving** after freeing space. If another window saved first, export both versions separately and reopen the app. A stale window cannot overwrite the other version. If automatic migration reports unreadable data, save the original migration data for recovery. This raw file is separate from a validated JSON backup. Startup recovery restores cards and recent scans into empty storage. To restore portable settings too, use **Settings → Stored data → Restore JSON backup** once the app is open.

The release app processes images locally. Diagnostic image exports and video recording are development tools. See [development captures](scanner-experiments.md#development-captures) before sharing any diagnostic data.
