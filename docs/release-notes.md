OpenData Explorer turns CSV and Excel files into interactive reports, on your own device. You can also use it without installing anything, at https://theia77.github.io/OpenData_Explorer/

## Download

- **Windows 10 or 11 (64-bit):** `OpenData-Explorer-Windows.exe`
- **Android phones (64-bit ARM, which nearly all current phones are):** `OpenData-Explorer-Android.apk`

**Windows:** run the file. Windows may say "Windows protected your PC", because the installer is not signed by a registered publisher. If you downloaded it from this page, choose **More info**, then **Run anyway**.

**Android:** open the file on your phone. Android asks you to allow your browser or file app to install apps; you can turn that off again afterwards. Only if you have a test version from before 0.2.0, uninstall it first: that deletes the reports kept in the app, so save them as files before.

If you already have 0.2.0 or later, install this version over it, without uninstalling. From 0.3.0 on, the app tells you when there is a newer version and can install it.

## What's new in 0.4.4

- **Small multiples**: split a bar, column, line or area chart into one small chart for each value of a field, such as one for each region. Put the field in the chart's **Small multiples** box, under **Build**. They share one scale, so they can be compared.

## Fixed

- **Export PNG** and **Export SVG** of a single visual could give a picture that was shifted, with its right and bottom edges cut off.

A report with small multiples doesn't open in 0.4.3 or earlier. Coming from 0.4.2 or earlier? See also [what was new in 0.4.3](https://github.com/theia77/OpenData_Explorer/releases/tag/v0.4.3) and [in 0.4.2](https://github.com/theia77/OpenData_Explorer/releases/tag/v0.4.2).

## Good to know

- Your files stay on your device unless you save a report to your account. Comments are kept in the account. Ask AI sends your question and the names of your tables and columns, not your rows.
- Everything except signing in, account reports, sharing and Ask AI works without a connection.
- When it starts, and about every hour while it is open, the app asks GitHub which version is the newest. Nothing about you or your files is sent, and nothing is downloaded until you press Update.
