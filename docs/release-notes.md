OpenData Explorer turns CSV and Excel files into interactive reports, on your own device. You can also use it without installing anything, at https://theia77.github.io/OpenData_Explorer/

## Download

- **Windows 10 or 11 (64-bit):** `OpenData-Explorer-Windows.exe`
- **Android phones (64-bit ARM, which nearly all current phones are):** `OpenData-Explorer-Android.apk`

**Windows:** run the file. Windows may say "Windows protected your PC", because the installer is not signed by a registered publisher. If you downloaded it from this page, choose **More info**, then **Run anyway**.

**Android:** open the file on your phone. Android asks you to allow your browser or file app to install apps; you can turn that off again afterwards. Only if you have a test version from before 0.2.0, uninstall it first: that deletes the reports kept in the app, so save them as files before.

If you already have 0.2.0 or later, install this version over it, without uninstalling. From 0.3.0 on, the app tells you when there is a newer version and can install it.

## What's new in 0.4.1

- **Ask AI can make the newer visuals**: matrix, KPI, gauge, treemap, funnel, waterfall, ribbon, stacked and combined charts, cards, slicers, key influencers, decomposition tree and narrative. When one would mislead, it is left out and you are told why.

## Fixed

- Pictures, PDFs and web pages exported from a report could come out empty on a device without a graphics chip.
- Opening one report straight after another tries again when the first one's memory is not free yet, instead of saying the file is too large.
- Reports that a phone saved as `.odx.zip` can be opened.

Coming from 0.3.0 or earlier? [What was new in 0.4.0](https://github.com/theia77/OpenData_Explorer/releases/tag/v0.4.0) is a much longer list. Reports that use the features new in 0.4.0 don't open in 0.3.0, so update the app on all your devices.

## Good to know

- Your files stay on your device unless you save a report to your account. Ask AI sends your question and the names of your tables and columns, not your rows.
- Everything except signing in, account reports, sharing and Ask AI works without a connection.
- When it starts, the app asks GitHub which version is the newest. Nothing about you or your files is sent, and nothing is downloaded until you press Update.
