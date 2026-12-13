<p align="center">
  <img src="public/images/riftboundscanner.png" width="96" height="96" alt="">
</p>

<h1 align="center">Riftbound Scanner</h1>

<p align="center">
  <strong>A Riftbound TCG card scanner and collection manager for Windows.</strong><br>
  Scan a stack with a webcam or import a photo of a binder page. Export your collection to CSV.
</p>

<p align="center">
  <a href="https://github.com/Teme1999/Riftbound-Card-Scanner/releases/latest"><img src="https://img.shields.io/github/v/release/Teme1999/Riftbound-Card-Scanner?label=release&amp;color=237653" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/Windows-x64-2563eb" alt="Windows x64">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-956b15" alt="MIT License"></a>
</p>

<p align="center">
  <a href="https://github.com/Teme1999/Riftbound-Card-Scanner/releases/latest"><strong>Download for Windows</strong></a> ·
  <a href="docs/user-guide.md">User guide</a> ·
  <a href="https://github.com/Teme1999/Riftbound-Card-Scanner/discussions">Discussions</a> ·
  <a href="CONTRIBUTING.md">Build from source</a>
</p>

![Riftbound Scanner identifying Seraphine with three cards in the Pending queue](docs/images/scanner-preview.png)

*Camera view with simulated webcam input and local card images.*

## Quick start

On the [latest release](https://github.com/Teme1999/Riftbound-Card-Scanner/releases/latest) page, find **Assets** and download the **`.msi`** file. Run it to install the scanner. The installer includes the card database and recognition models. You can scan offline without an account.

Windows may show an unknown publisher warning. The first installation may need internet access for WebView2. [Installation guide](docs/user-guide.md#installation-and-updates)

### Scan a stack with a webcam

1. Open **Scan → Camera**, select **Enable Camera** and allow camera access.
2. Turn on **Auto-scan**. Hold one card upright inside the guide with the collector number visible. Leave **All sets** selected for a mixed stack.
3. Wait for the card to appear in **Pending**. Use **+** for consecutive copies of the same printing.
4. Check the set, collector number and finish. Select **Add all** to move the reviewed batch into **Collection**.

> [!TIP]
> The camera preview shows a suggestion. If a reflective rune is hard to read, move the light to one side. When two printings share artwork, check the collector number. [More scanning tips](docs/user-guide.md#when-a-card-takes-too-long)

### Scan several cards from a photo

Leave a little space between cards when taking the photo. Choose **Scan → Upload**, drop in the photo and review each match. Add selected cards directly to your collection or export them to CSV.

## Manage your collection

| Task | What to do |
| --- | --- |
| Track printings | Search by name or number. Track quantity, foil and promo status, condition and language for each printing. |
| Check prices | Refresh the [community price snapshot](docs/user-guide.md#price-snapshots) for TCGplayer prices. Some printings have no price. |
| Export CSV | Choose **CardNexus / PowerTools** or **Piltover Archive** in **Settings → Export Format**, then export from **Collection**. Piltover Archive preserves starred collector numbers. |
| Back up your cards | If available, choose **Settings → Stored data → [Download JSON backup](docs/user-guide.md#save-and-restore)** to save your collection, pending cards, recent scans and portable settings. |

**Upgrading from an older release?** If your version only offers CSV, export your collection first and keep your Windows profile intact. CSV files cannot restore a session.

## Privacy and offline use

- **On your PC** — Camera frames and photos are processed locally. The installed app does not automatically record video or save scan images. Your collection and settings stay in your [Windows profile](docs/user-guide.md#storage-and-backups).
- **Online** — The app checks GitHub Releases for updates at startup. You can refresh card data, prices and exchange rates in Settings. Scanning works offline after installation.

## About the developer

Riftbound Scanner is developed and maintained by [**Teme1999**](https://github.com/Teme1999), a software developer with a Master of Science (MSc) degree.

### AI usage disclosure

Teme1999 uses **OpenAI Codex** to help write and review code, investigate missed scans, run tests and draft documentation.

[Card recognition](docs/scanner-experiments.md#recognition-pipeline) runs on your PC. A YOLO model locates cards in the image. The scanner compares artwork with the card database and reads English card text with Tesseract OCR. No cloud AI service or API key is required.

## Support and contributing

- [Ask a question or report a bug in GitHub Discussions](https://github.com/Teme1999/Riftbound-Card-Scanner/discussions). Include the app version, scan mode and steps to reproduce. For a missed match, include the printed card code. Leave out personal photos and collection files.
- [Build from source and contribute](CONTRIBUTING.md). The app uses React, Tauri and Rust. Open pull requests against `develop`.

## License and credits

The source code is available under the [MIT License](LICENSE). Portions of the code are based on work by **Nekoraru22**. See [NOTICE.md](NOTICE.md) for attribution and third-party licenses.

Riftbound Scanner is an unofficial fan project. Riot Games does not sponsor or endorse it. Riftbound, League of Legends, card artwork and related marks belong to their respective owners.
