# Scanner development and validation

Perspective correction and English text verification are enabled by default. Normal settings have no similarity slider or feature switches. Debug overlays, capture exports, session recording and model-comparison controls are available only in development builds. Production ignores stored debug preferences and excludes the native diagnostic commands.

The separate **Scan overlay** control is available in release and development builds. It displays the live outline and a compact candidate preview without diagnostic metrics or export controls. Its preference defaults to ON and is included in the user snapshot saved before an app update. Toggling it does not change recognition context, acceptance, auto-scan or debug recording. Unrefreshed tracking expires after 1.5 seconds; a late expiry cannot remove a newer observation.

## Recognition pipeline

`useCamera` captures the visible guide region at native resolution and prefers clearer recent frames. Copies of the same video frame cannot count as independent evidence. Motion, a camera or filter change, and database revisions invalidate unfinished evidence.

`yoloDetector` keeps its normal confidence threshold of `.75`. When no primary detection is inside the guide, camera recognition can try card-shaped proposals starting at `.25`. A proposal retains its actual confidence and requires independently verified geometry or text evidence; coarse artwork similarity alone cannot authorize it. Upload review retains its normal detector behavior.

The camera always tries a context scale of 0.85 first. If the detector misses the guide, it retries at native scale. After a complete miss, further frames of the same stable scene rotate the retry scale through 0.70, 0.925 and 1.0. A new scene, model change, gap over one second or in-guide proposal returns the retry to native scale. This costs at most two detector passes per frame.

On a stable auto-scan frame, the visual worker can inspect one in-guide proposal while the detector worker runs the retry. A primary detection still takes precedence. Only the exact same source and selected proposal box can reuse the inspection. OCR, tracking and publication wait for the detector decision.

The detector runs the selected local ONNX model in a worker and returns the input buffer for reuse. If worker initialization or inference fails, the same model can run on the main thread. A live scan waits for a new frame after recovery. An unchanged uploaded photo can be drawn again once. Camera restart invalidates the old stream immediately.

`cardRecognition` shares crop selection and acceptance between camera recognition and photo review. It compares the original portrait crop with supported perspective corrections. `cardPerspective` uses bounded Sobel/RANSAC edge searches and validates the quadrilateral before homography resampling. Uncertain geometry falls back to the original crop; conflicting strong interpretations require text or manual review.

`cardVisualVerifier` compares illustration keypoints and projective geometry with the offline OpenCV worker. Shared frames, symbols and text strips are excluded. A strong unique identity needs two fresh source frames before automatic acceptance. Printing rivals with the same name or near-identical reference art are checked across the full database, including hidden sets. Actual similarity scores and candidate gaps are never increased to make a decision pass.

Unique alternate rune illustrations use this visual path after all known family printings have been compared. Shared rune illustrations require two independent high-confidence readings of the complete name and set code, with geometry distinguishing that set's printing. Ambiguous same-set printings still require the full collector code. Registered pixel correlation supports the rune name/set path and is not standalone acceptance evidence.

For reflective runes the expanded upper illustration gets a small Gaussian blur and up to 850 ORB features. The ordinary and full-card views retain their original pixels. An additional homography uses ordinary matches and distinct points from the overlapping areas of the other views, all from one frame. New matches must be more than two pixels away from retained points in both images. Every same-name rival gets the same comparisons. Its strongest inlier count across views contributes to the separation check.

When both searches agree on a plausible rune below the verification threshold, it can remain a provisional suggestion requiring further evidence. On the first comparison after a locked card moves, a complete check with zero support or a weak fallback to an unrelated rune family can trigger one fresh capture. Another comparison in the same scene runs the normal fallback. Manual scans and photos do not use this retry.

The visual worker uses exact Hamming distances for 32-byte ORB descriptors. A small WebAssembly module finds the two nearest neighbors using one reusable 64 KiB page. Unsupported inputs or unavailable WebAssembly fall back to OpenCV. Both paths use the same distance and ratio tests.

Once a rune passes the artwork check, the visual worker prepares local references for up to 30 rune printings during gaps in verification. It processes one bitmap at a time and shares the existing limit of 96 cached descriptor sets. Foreground verification takes priority and loads any missing references. No additional pictures are stored on disk.

During auto-scan, a rune awaiting text confirmation needs a primary detection before it can reuse coordinates once. The normal window is 750 ms. It can reach 1,000 ms for a rune when the guide fingerprint differs by less than 0.025 and the new capture is at most 150 ms old. For an already verified rune with the same stable fingerprint, the buffer can supply an independent capture up to 350 ms old, taken within one second of the first frame. The new image must independently support the same printing against its rivals. If it does not, the detector runs again. Motion invalidates the region and cancels outstanding OCR, including work for frames that already left the buffer. After an automatic lock, an almost identical view can skip detection for up to 350 ms from the last real match. Camera sampling continues during that interval.

Rune footer OCR tries a horizontally widened grayscale image and the original width before the narrower layouts. Both use the native vertical resolution for the glyph-size check. A high-confidence, unambiguous collector ID for a different card or printing vetoes the set-only decision. This matters when another card is visible under the one being scanned.

`cardTextReader` uses pinned Tesseract.js 7.0.0 and English integerized language data. Worker, WASM and language files are bundled for offline use. Name and collector tokens require confidence 90, which is a heuristic rather than a correctness probability. Both fields come from the same source frame. Alternatives cannot combine partial fields or count as independent camera frames. Full codes retain suffixes, stars, prefixes and readable denominators; missing characters are not inferred.

`cardTextVerification` runs at most one OCR job plus the latest waiting observation, with a bounded reading deadline. Strong unique visual evidence can qualify without waiting for OCR. Text may corroborate supported artwork below the coarse similarity threshold; trusted contradictions and unusable quality block automatic acceptance. Unreadable text can fall back only to independently eligible artwork. Worker failures fail closed or return to the original path as appropriate.

`scanAcceptance` owns the shared evidence rules; `useAutoScan` requires independent sources and preserves the consecutive same-card lock. A different card must be accepted before that ID can be automatically added again. Uncertain manual scans offer explicit candidate review without automatically adding the candidate.

### Fallback and cancellation

Even when the verifier is unavailable, the artwork fallback checks for unresolved competing printings across all sets. A complete high-confidence reading for a different identity vetoes the current artwork leader. A different camera identity still needs two independent readings. Photo batch selection accepts verified printings or an explicit choice of that printing.

Ordinary visual comparisons yield to fallback processing after 1,500 ms. Rune comparisons use 1,000 ms. A late reply frees the worker without updating the decision. An unresponsive comparison terminates the worker after 4,000 ms. An active OCR call has 250 ms to drain after cancellation. Camera sampling selects only frames newer than the last processed frame.

## Development captures

Run `npm run desktop:dev` and enable **Debug overlay**. This runs real auto-scan and adds accepted cards to Pending. Each acceptance saves the exact native ROI, an annotated PNG and JSON evidence under `%LOCALAPPDATA%\Teme1999\RiftboundScanner\data\debug-scans`. Capture failure retains the queued card and supports capture-only retry. A bounded background queue prevents unlimited retained frames.

**Save native frame** explicitly saves the current ROI and a JSON sidecar under `data\native-frames`, including rejected observations. Its source can differ from an earlier detection; frame IDs distinguish them. Browser previews use an explicit download fallback.

**Start scan recording** streams camera video without audio and a synchronized `.jsonl` timeline to `data\debug-recordings`. Recording ends when stopped, after five minutes, when the camera/debug view closes, or when scan settings change. A supported desktop WebView is required. Start with an empty view and remove the final card before stopping. Recording adds encoding overhead; measure speed with recording off too.

Session-only **Diagnostic overrides** independently disable perspective or text verification for comparisons. Both reset to ON when debug closes or the app restarts. Release builds do not save camera images or video automatically.

## Reproducible checks

Install the runtime card and model assets in the [development setup guide](../CONTRIBUTING.md#windows-development-setup) before running the checks.

```sh
npm run check
python -m unittest discover -s tests -p test_cards_scraper.py
```

Use the Python environment containing the model dependencies for the second command. `npm run check` runs frontend and installed-asset regressions, builds the UI, and checks/tests the Rust shell. Real OpenCV tests also exercise the CSP adapter with JavaScript code generation disabled. These checks do not measure physical-camera accuracy or locking speed.

For [browser validation](../CONTRIBUTING.md#verification), keep the basic reference-image regression separate from the full camera workflow. The historical regression uses a 0.68 similarity floor. A separate shadow check uses the current artwork fallback at 0.90 without OCR or keypoint geometry. Auto-scan needs multiple frames. The fixture cannot establish an automatic acceptance rate for the app.

The public test suite uses generated data and synthetic reference values. The offline OCR check renders its own text in memory, and native export tests generate their own PNG bytes. Camera captures, capture-derived descriptors, OCR case recordings and personal replay tools are not required by the public checks.

Keep local investigation material under ignored `tests/local/`, and generated captures, browser profiles and reports under ignored `src-tauri/target/`. Neither directory belongs in a public commit. Local case tests must remain optional and independent of `npm run check`.

See [release notes](release-2026.10.30.1.md) for the current changes and pre-release checks. Synthetic transformations and finite negative tests do not establish physical-camera accuracy or a general false-positive rate.

### Repeatable camera playback

Run `npm run test:playback` with local runtime assets and Microsoft Edge installed. It creates a separate production-mode build under `src-tauri/target/scan-playback` with a diagnostic listener. Each run uses a temporary browser context, blocks external requests and substitutes a canvas stream for the webcam. It checks migration, JSON recovery and stream shutdown, then scans the same five RAD printings twice with the quantized model and once with the normal model.

Times are reported in milliseconds. Display starts on the first frame drawn with the printing. The candidate is the first matching `observation`. Lock is `accepted` and commit is `queued`, emitted after the IndexedDB transaction completes. Compare like-for-like runs on an idle machine. The clear digital references do not test glare, camera autofocus or movement. Use physical scans to measure those cases separately.

### Local camera recording replay

When a webcam is unavailable, you can rerun a previously recorded scanner session with Microsoft Edge and the installed runtime assets.

```powershell
npm run test:recording -- "D:\private\session.webm" 60
```

Supply a WebM or MP4 video and its matching `.jsonl` journal with the same base name in the same folder. On Windows you can also pass the numeric session ID of a WebM file in the default debug recordings folder. The optional duration starts at the beginning of the video and defaults to 60 seconds, up to 300. Keep recordings outside the repository. This command is separate from the public checks and release workflow.

The test opens a temporary Edge context and sends only the video track through the camera API. It uses the original model and set filter with current recognition defaults. It checks the source region against the journal, blocks external requests and writes to the temporary collection. The old card IDs are only used for comparison after playback.

Playback defaults to normal speed. Append `0.5` after the duration to give the scanner twice as long with each card. This can help investigate missed scans. The duration and match window use video time. Confirmation delays use elapsed time and cannot be compared across playback speeds.

- **matchedCount** counts identical printing IDs in the same order within two seconds of the original media time. The medians measure elapsed time from the first observation of that ID since the previous acceptance until lock. A missing observation contributes no timing.
- **sequenceCount** compares the ID order without a time window. A faster lock can be outside the two-second window. The sequence medians use only pairs with a measured delay in both runs. Repeated cards may align with another appearance, so check the per-card table.
- **missing** and **extras** are differences from a previous run. A card already visible when recording started might have been locked in the original app. The replay starts with an empty lock.

The test reports OCR outcomes and auto-scan decisions. It fails on processing errors, OCR errors and mismatches between accepted and saved IDs. Differences from the old journal are diagnostic. The historical scanner output cannot establish the correct printing. Compression, desktop load and frame scheduling can change both acceptance and speed. A recording captures existing blur and reflections, but it cannot exercise a new device, camera permissions or autofocus control.

### Measuring time from card presentation

For an independent check, watch the recording before reviewing any scanner output. Identify each exact printing from the printed code and mark the first frame where the card is fully in view, plus the first frame where it leaves. Use a consistent convention for all cards. Keep your UTF-8 JSON labels outside the repository. Each interval includes its start and excludes its end. Times are milliseconds on the video timeline. Keep intervals sorted without overlap. The following values illustrate the file format.

```json
[
  { "id": "rad-096-167", "startMs": 1000, "endMs": 3200 },
  { "id": "rad-027-167", "startMs": 3500, "endMs": 6100 }
]
```

```powershell
npm run test:recording -- "D:\private\session.webm" 60 1 --labels "D:\private\labels.json"
```

Only the local reporting script reads the labels. The historical journal comparison runs separately. Use normal speed and report the number of samples for each video-clock measurement.

| Metric | What it measures |
| --- | --- |
| `firstSuggestionMedianMs` and `wrongFirstSuggestionCount` | Delay until any printing is first suggested and number of windows where that first ID was wrong. A result from a previous view can arrive just after the boundary. |
| `firstSuggestionSources` | Correct and wrong first suggestions grouped by source capture. The video clock at sampling precedes the marked start (`earlier`), falls inside the window (`current`), or cannot be paired reliably (`unknown`). Every published mistake still counts. |
| `candidateMedianMs` and `candidateP95Ms` | From the marked start until the scanner first publishes an observation with the exact printing ID, including cards never accepted |
| `candidateToLockMedianMs` | From that observation to the first correct acceptance in the same window, using only pairs with both events in order |
| `medianMs` and `p95Ms` | From the marked start to the first correct acceptance in each successful window |

An earlier wrong suggestion, an internal ranking and a later observation after acceptance cannot start the confirmation clock. The p95 uses nearest rank. A window counts once if its expected printing was accepted, even when another printing was accepted first. Review wrong IDs, missed windows and duplicate acceptances separately. Acceptances outside complete windows are unscored. When coverage changes, compare the same windows across runs as well as the overall counts. Use the same labels on each run and include the uncertainty of the manually chosen start times.

### Reading the timing diagnostics

The replay prints mean detector, artwork and total processing times for observations with timings. When the two workers overlap, detector time includes the retry and artwork time covers the remaining wait and processing. The replay counts reused inspections and reports one-frame deferrals under `swap-retry`. The two groups use the scanner's proposed card type. Rejected frames without a candidate are counted separately. OCR durations cover completed reads only. Check timeouts and discards before interpreting the mean.

When two consecutive OCR observations finish over 1,500 ms apart, the replay also reports the interval between their source captures, how long the latest frame took to process, and whether both belonged to the same uninterrupted camera view. A change of motion or camera invalidates prior evidence even when the picture looks similar again.

A rune can finish on the second visual frame if a matching second text read completes within 350 ms of submission and before the original OCR deadline. During this brief wait the camera continues sampling motion. If the read stalls, the detector resumes without counting the pending result. The count of confirmations on the completing frame measures OCR decisions, which still pass through the usual acceptance, duplicate and storage checks.

## Fixed-frame comparison

Use the same recording and journal as for `test:recording`. Install `opencv-python-headless` in the repository's `.venv` or in the Python environment on PATH when no local virtual environment exists. Run the first command before editing the scanner, then run the second after the change. Keep the same runtime assets and machine for both.

```powershell
npm run test:frames -- --tag before "D:\private\session.webm" > "$env:TEMP\scanner-before.log"
npm run test:frames -- --tag after --compare "$env:TEMP\scanner-before.log" "D:\private\session.webm"
```

By default the decoder selects the first video frame at or after each of the first 20 acceptance timestamps in the journal. Append a single argument such as `"1500,3500,6500"` to both commands to sample up to 32 increasing timestamps in milliseconds. Use this option for missed cards, motion and empty views too. No individual camera frames are written to disk. Logs contain local card IDs and timings, so keep them private.

The tool builds separate test bundles under `src-tauri/target`. Add `--run-only` to repeat either build without rebuilding. Reverse the order on a second pass to help expose load and cache effects. For two saved logs use `node scripts/compare-recording-frames.mjs before.log after.log`.

The paired report checks decoded pixels, frame IDs, media timestamps and recorded settings. It lists changed candidates and evidence separately. Timing pairs require the same candidate and evidence with a completed visual worker measurement on both sides. Each stage reports its own medians and the median of the individual differences in milliseconds. `totalMs` covers detection through artwork verification. Decoding, OCR, automatic acceptance and persistence are outside that measurement. Run `test:recording` separately to assess the full camera workflow.
