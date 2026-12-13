## Riftbound Scanner 2026.12.13.1

Windows x64 · App and MSI version `26.12.1301`

### Before you update

Finish the current batch and export your collection to CSV. Older versions do not have a full JSON backup. Keep the same Windows account and WebView2 profile so the scanner can find your saved cards.

After updating, check the collection and pending copy counts. Open **Settings → Stored data → Download JSON backup** and keep the file outside the app folder. CSV exports are for other tools and cannot restore a session.

### Scanning

- The scanner starts matching artwork while the detector checks another crop. It can reuse a recent frame when the card stays still.
- Rune recognition compares several areas of the artwork, including a wider region for reflective alternate printings. It still checks similar printings outside the selected sets.
- A late camera result is discarded after a mode change. Cancelling a photo also stops pending detection work.
- The bundled database covers 1,408 printings across six sets. This refresh updates 80 reference images and their matching data.

A name in the preview is a suggestion. Wait for the acceptance sound or a new Pending entry before moving the card. Glare and fast changes can still delay or prevent acceptance. Check the collector number for alternate printings.

### Your collection

The first launch migrates the collection, pending cards and recent scans together into IndexedDB. The original lists remain in the Windows profile. Older builds cannot see changes made after migration.

- JSON backups include pending cards, recent scans and portable settings. Review copy counts before restoring because a restore replaces the current lists.
- If a scan changes a row while you are reviewing it, the scanner keeps that row for a second look.
- If saving fails, keep the app open. Choose **Back up unsaved changes** before retrying.
- In the collection, choose **CSV · all** for every card or **CSV · results** for the current search.

### Installation

Use the built-in updater or download **RiftboundScanner_2026.12.13.1_x64_en-US.msi** from this release. The other files support automatic updates. A first installation may need network access for WebView2. Windows may show an unknown publisher warning. The scanner verifies its own updater signature separately.

[User guide](https://github.com/Teme1999/Riftbound-Card-Scanner/blob/v2026.12.13.1/docs/user-guide.md) · [Report a problem in Discussions](https://github.com/Teme1999/Riftbound-Card-Scanner/discussions)
