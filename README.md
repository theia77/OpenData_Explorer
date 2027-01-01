# OpenData Explorer

OpenData Explorer turns your own CSV and Excel files into interactive reports, on your own device: import tables, shape them, relate them, write measures, query them with SQL and build report pages of charts, cards, tables and slicers. It also opens a Power BI project folder (`.pbip`) and draws its report pages, with numbers and text meant to match what Power BI shows. Its visuals can be moved, resized and deleted and saved back into the folder; nothing is written until you press Save. It opens a .pbix file for its layout only, has a light and a dark theme, and lets you export a page as a PNG, the report as a PDF, or a visual's data as CSV.

You can save imported data and its report together in one `.odx` file on your computer and open it again later.

Try it: https://theia77.github.io/OpenData_Explorer/

It installs as an app on Android phones and on laptops: see [Install it as an app](#install-it-as-an-app).

**Terminal and AI agents:** build and read dashboards from a terminal, or from Claude Code and Codex over MCP. See [Terminal and MCP](docs/terminal-and-mcp.md).

## Getting started

The start page leads with a large drop zone, **Import a CSV or Excel file**: drop `.csv` or `.xlsx` files on it (or anywhere on the page), or click it to choose files. Below it are **Open a saved report** (an `.odx` file; you can also drop it on the page), **Open a project folder** (a `.pbip` project) and **Open a .pbix file** (report layout only, see below).

Inside a project, the brand name at the top left and the **Home** button at the top right both go back to the start page. The view rail on the left switches between the **Report**, **Data** and **Model** views, and, for imported data, the **SQL** view. The header has a light, dark or system theme toggle. Pages are tabs at the bottom of the Report view.

Work you haven't saved is only in the browser tab, so leaving it asks first: the Home button, the ribbon's **Start page**, and also a refresh, the browser's Back button or closing the tab. A `.pbip` project closes without asking.

## Install it as an app

Open the site in Chrome or Edge and press **Install app** at the top of the start page. If the button isn't there, use the browser's menu: on Android, "Add to Home screen" or "Install app"; on a laptop, the install icon in the address bar. On an iPhone or iPad, use Safari's Share button, then "Add to Home Screen".

The installed app has its own icon and window and updates itself from the site. The first time it runs it downloads all its parts (about 40 MB), and after that it opens and works without a connection; signing in, account reports and sharing still need one.

- **On a laptop:** `.csv`, `.xlsx` and `.odx` files can be opened with it from the file's "Open with" menu. Each file opens in its own window.
- **On Android:** share a `.csv` or `.xlsx` file from another app to OpenData Explorer to import it. The Back button asks before leaving unsaved work.

### Windows and Android programs

The folder `src-tauri` wraps the same app in a small Rust program ([Tauri](https://tauri.app)): an installer for Windows and an APK for Android. Everything is inside, so they work without a connection from the first start. With a connection they ask GitHub which version is the newest: when they start, about every hour while they are open, and when you come back to them. A newer one is offered in a message, on the start page or over an open report. **Update** downloads it; nothing is downloaded before you press it. It is installed on the start page, so an open report is never closed by it. **Later** puts it off until the next day or the next start. On Android the phone asks you to confirm. Versions before 0.3.0 can't do this: install the newer version over them once.

Press **Download the apps** at the top of the website's start page, or go to the [releases page](https://github.com/theia77/OpenData_Explorer/releases).

`.github/workflows/apps.yml` builds both on GitHub on every push to `main`. For a new release, raise the version (`npm version 0.3.0 --no-git-tag-version`), update `docs/release-notes.md` and push: the build leaves a draft release with both files, which you check and publish on GitHub. To build on your own computer, install [Tauri's prerequisites](https://v2.tauri.app/start/prerequisites/), then run `npx tauri build`, or for Android the steps in that file.

- Signing in opens your browser and returns to the app. In your own Supabase project, add `opendata-explorer://signin` under Authentication > URL Configuration > Redirect URLs, and replace the project address in `src-tauri/tauri.conf.json` and `src-tauri/capabilities/default.json`.
- An APK is signed with your key when the repository has the secrets `ANDROID_KEY_BASE64` (the keystore file) and `ANDROID_KEY_PASSWORD`. Without them each build gets a throwaway key, and Android then refuses to install a newer build over an older one.
- On Windows it is called OpenData Explorer Desktop, so that it doesn’t take over the shortcut of the app installed from the site.
- The Windows app only accepts an update signed with your update key. Make one with `npx tauri signer generate`, put the public part in `pubkey` in `src-tauri/tauri.windows.conf.json`, and add the private part and its password as the secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Without them no release is prepared. If the key is lost, installed Windows apps can't update themselves any more. In your own copy, change the addresses in `src/app/update.ts`, `src-tauri/android/MainActivity.kt` and `src-tauri/` too.
- The Windows installer is not signed by a registered publisher, so Windows warns about an unknown publisher.

## Your own data

A CSV becomes one table. For an `.xlsx` workbook you choose which sheets to load; each sheet becomes a table. The file is read in your browser and is not uploaded unless you save its report to your account. Older `.xls` files and password-protected workbooks can't be opened; save them as `.xlsx` first.

Imported data opens in the Report view, ready to build on. The title bar has **Save**, **Undo**, **Redo** and a search box that finds any command or page by name (Alt+Q). Under it is the ribbon, with a **File** menu and seven tabs:

- **Home**: **Paste**, **Cut**, **Copy** and **Format painter** for visuals; **Get data** (imports more files into the same set of tables), **Update data** (puts a newer file into a table you have) and **Enter data** (type a small table, or paste one from Excel); **Transform data**, **Merge queries**, **Append queries** and **SQL query**; **New visual** and **Text box**; **New measure** and **Quick measure**; **Export** (the page as a picture, the report as a PDF or a web page, or the selected visual's data).
- **Insert**: **New page** (blank, or a copy of this page), each visual type, and **Text box**, **Buttons**, **Shapes** and **Image**.
- **Modeling**: **Manage relationships**, **New relationship**, **New measure**, **Quick measure**, **New column**, **New table**, **Date table**, **Mark as date table**, **Time comparison** and **Default formats**.
- **Design**: the themes side by side, **Customise theme**, **Download theme**, **Import theme**, **Page size**, **Page background** and **Wallpaper**.
- **View**: see [The ribbon and the View tab](#the-ribbon-and-the-view-tab).
- **Optimize**: **Pause visuals**, **Refresh visuals**, **Apply all slicers**, **Clear all slicers** and **Performance analyzer**.
- **Help**: **Show the guide**, **Watch the video** and **Keyboard shortcuts**.

A shape, picture or button can do something when clicked, set under **Action** in the Format tab: go to a page, go back, open a web address, show a bookmark, or clear or apply the page's slicers. While you edit, a click selects it and Ctrl+click tries it. Pictures are kept inside the report and made smaller when they are large; a picture is never loaded from the internet. Reports with these open in this version of the app or newer.

**Format painter** gives the look of the selected visual to the next one you click; its title words, fields and colour rules stay its own. Copied visuals can be pasted on any page of the same report, not into other programs. **Quick measure** writes an ordinary formula you can edit later. A theme file is Power BI's own `.json` format: the colours are used, but not its fonts or its styles for single visual types. While visuals are paused, one whose numbers would be out of date says so instead of showing the old ones.

### The ribbon and the View tab

Every open report has the ribbon. **File** holds Start page, Save and the exports; `.pbip` and `.pbix` projects get fewer tabs, with only what works for them. The arrow at the right of the tabs collapses the ribbon.

**A visual's data as a file:** the **…** menu at a visual's top right has **Export data (Excel)** and **Export data (CSV)**; **Home**, **Export** has the same two for the selected visual. The file holds every row behind the visual under its current filters, also those it is too small to draw. In Excel, numbers and dates arrive as numbers and dates, text that looks like a formula stays text, and data longer than one sheet (1,048,576 rows) goes on in a second one. A whole number of more than 15 digits is written as text, because Excel would change its last digits.

**The report as a web page:** **Home**, **Export**, **Report as a web page (HTML)** writes one `.html` file that opens in any browser, without this app and without a connection. It has a tab for each page and shows them as they look now, as pictures: slicers, filters and buttons in it can't be used. Your tables are not in the file, only what the pages show. Of a long table that is the rows in view, as in the PDF. To let someone work with the report, send the `.odx` file or share it instead.

On the **View** tab: **Page view** (Fit to page, Fit to width, Actual size), **Gridlines**, **Snap to grid** (mouse moves and resizes land on a 10-pixel grid; arrow keys still move one pixel), **Lock objects**, and the panes. The zoom control at the bottom right goes from 25% to 400%. These are your own viewing choices, kept in this browser; they are not part of the report, and exports ignore them.

The **Selection** pane lists the page's visuals from front to back. For imported data you can also hide, show and reorder them there, with undo.

**Bookmarks** keeps the page as it looks now: what is picked in slicers and filters, where charts are drilled to, and which visuals show. Click a bookmark to come back, or give it to a button. Under its pencil you choose what it brings back (its data, its display, its page), rename it, or update it to the current view. If a slicer now shows another field, the bookmark leaves that slicer alone.

**Sync slicers** makes other pages follow the selected slicer. A page without that slicer gets a hidden copy, which filters it all the same; tick Visible to show it there. **Apply all slicers** (Optimize tab) adds a button to the page: picks in the page's slicers then wait until it is clicked.

**Mobile layout** lays a page out for a phone. **Arrange automatically** puts the visuals under each other, and you can move, resize or leave out any of them; the desktop page stays as it is. A phone opens a page with such a layout in it, to look at and filter. Visuals left out still filter the page.

**Simple mode** (View tab, or the File menu) leaves only the tools a first report needs: fewer tabs and buttons, the Report and Data views, and the eight most used visuals, with **Show all visuals** under them. Nothing in the report changes, and visuals of other types keep working. **Show all tools** on the Home tab brings everything back. The choice is kept in this browser.

### Numbers, money and dates

**Default formats** (Modeling tab) sets how the whole report shows its values: Indian digits (12,34,567, shortened to lakh and crore, as 12.3L and 1.2Cr) or international ones (1,234,567 and 1.2M), the currency symbol, and the date format. Undo takes it back. Tick **Use these for new reports on this device** and every new report starts that way. Until you choose, digits follow the language of the device of whoever is looking.

One column is set in the Data view: its menu has **Format**, with whole number, two decimals, percentage or currency for numbers, and a date format for dates. Only the look changes, never the values, and the Excel export carries it. A date that has a time of day keeps showing it. New measures have a currency format too. Symbols are only put before a number: the app does not convert between currencies. Reports with formats of their own open in this version of the app or newer.

### Shaping tables in the Data view

The Data view has the tables list on the left, a grid of rows in the middle, and each column's name and type in its header. Each column's menu lets you **Rename**, **Remove** or **Change type** (Whole number, Decimal number, Fixed decimal number, Text, True/False, Date/time). Every change is listed under **Applied steps** on the right, and deleting a step undoes it while the others stay. If some values can't be converted to a new type, the change is refused and the app tells you how many values are the problem. Changing to Whole number or Fixed decimal number rounds values, as Power BI does.

The same menu cleans a column:

- **Split column** makes two columns from a text one, at a comma, a space or any text you choose, such as "Pune, MH" into city and state.
- **Replace values** changes one value into another, fills blanks with a value, or empties cells such as "N/A". Capital and small letters count as different.
- **Fill down** gives each blank the value above it, for sheets that write a region only once.
- **Remove duplicates** keeps the first row for each value of the column.

Above the grid are the steps for the whole table. **Remove duplicate rows** drops rows that repeat another in every column. **Columns to rows** turns a column for each month into one column of months and one of values, which is what charts need. **Group rows** makes one row for each value of the columns you choose, with counts, sums, averages, medians, lowest and highest values. If one of these leaves repeats in a column that another table is related to, the relationship is removed and the app says so.

Renaming a column renames it in the report's visuals and filters and in measure formulas too. A visual or measure that uses a removed column shows why instead of a number, and another column can't take that name while a measure still refers to it: the app names the measure and asks you to edit or delete it first.

A CSV column loads as Text, with a note saying why, when its numbers have more digits than a number column can hold, when its dates could be read as either day/month or month/day, when it has two-digit years, or when its times have fractions of a second. A sheet with Excel error cells (such as `#N/A` or `#DIV/0!`) or formulas with no saved result is flagged with a warning.

A `.pbip` project's tables can also be browsed from the Data view, read-only.

### Changing a `.pbip` layout

In browsers that can write into a folder (Chrome and Edge), you can move, resize and delete the visuals of an opened project, with undo and redo. Grouped visuals, adding visuals, fields, formats, pages and the model are not editable.

**Save** asks first, then changes only the positions you moved, removes the visuals you deleted (and their interaction settings on the page), and leaves every other byte of the project as it was. The originals of the changed files are copied into `.opendata-backup/` inside the project folder. Close the project in Power BI Desktop before saving, or it will overwrite your changes. A public report saved this way was opened and refreshed in Power BI Desktop, with its moved visuals in their new places.

### Building a report

An empty page offers **Build your first visual** with a few quick starts. The Report view has three panes:

- **Visualizations**: the 34 visual types (column and bar charts side by side, stacked or 100% stacked; line and area charts, areas stacked or 100% stacked; line and column, ribbon, waterfall, funnel, pie, donut and scatter charts; treemap and gauge; card, multi-value card, multi-row card and KPI; table and matrix; four slicers; key influencers, decomposition tree, narrative and text box) and the selected visual's wells, such as **X axis**, **Y axis** and **Legend** for a chart. A number in a well can be summarised as Sum, Average, Min, Max, Count or Count (Distinct). The pane also sets the title, data labels, colour and sort.
- **Data**: every table's columns and measures. Tick a field to add it to the selected visual (or to a new one), drag it onto a well, the canvas or the Filters pane, or use its menu: **Add to visual filters**, **Add to page filters**, **Add to report filters**, and **Edit measure** or **Delete measure** for a measure.
- **Filters**: filters on this visual, on this page and on all pages, each with its values to tick. A visual with any of them in force has a small filter icon at its top right; point at it to see the filters. In a report you build here the icon always shows, also in pictures and PDFs (the filters themselves are not written there). Slicer selections are not listed. A filter on a visual's column can also be set to **Top N**: keep the highest or lowest few by one of the visual's values or by a measure. A visual can have one such filter.
- **Themes**, on the **Design** tab: eleven looks shown side by side, each as a small page in its own colours. A click recolours the whole report; colours you chose by hand stay. **Customise** changes single colours.
- **Trend and forecast**, in the Format tab (in the Visualizations pane, or choose **Format** in a visual's **…** menu). **Show trend line** draws the straight line that fits a line, area, column or scatter chart best; it needs dates or numbers along the bottom, in order. **Show forecast**, on a line chart with one line, continues it with a dashed line and a shaded range (**80 in 100**, **90 in 100** or **95 in 100**), worked out by exponential smoothing. It finds a yearly or weekly pattern by itself when there is enough data, or takes its length from you. A last month that isn't over can be left out. With fewer than 8 points, or with gaps, the chart says why there is no forecast instead of drawing one.
- **Small multiples**: a bar, column, line, area or line and column chart split into one small chart for each value of a field, such as one for each region. Put the field in the chart's **Small multiples** box. The small charts share one scale (the lines of a line and column chart have their own, also shared), so their heights can be compared; the Format tab can give each its own, and sets how many columns there are. At most 12 are drawn, fewer in a small space, and the chart says how many there are. They have no trend lines or forecasts, and pie and scatter charts can't be split.
- **Conditional formatting**, in the Format tab: colour the background or text of table and matrix cells, and the bars of a chart with one value and no legend, by a **Colour scale** or **Rules** (the first rule that fits is used). **Data bars** draw each number as a bar in its cell. The colour can follow another value of the same visual. Totals are not coloured, and a matrix compares each cell with those of its own row level. In an opened Power BI project, scales and rules with fixed colours and numbers are shown; percentage rules, theme colours, icons and colours from a measure are not.
- **Slicer style**, in the Format tab: a slicer can be a list, a **Dropdown**, a **Range** (dates or numbers, with two boxes and a slider) or **Relative dates** (such as the last 30 days). A new slicer on a date column starts as a range. Both ends of a range count, the whole last day too; rows with no value are left out. Relative dates count from today on the device that shows the report, "last" and "next" include today, and weeks start on Sunday. Lists and dropdowns have a search box, which can be turned off with **Search box for long lists**. A report saved with a range or relative dates opens only in versions of the app that know them.

On the canvas you move and resize visuals; a visual's menu has **Duplicate** and **Delete**. Pages can be added with **New page** and renamed or deleted from the page options (**Rename page**, **Delete page**). Report edits can be undone with **Undo** (Ctrl+Z) and redone with **Redo** (Ctrl+Y). Clicking a bar or column in a chart highlights it in the page's other visuals (Ctrl-click adds to the highlight), and slicers filter the page.

Some visuals need a word more:

- **Matrix**: fields in **Rows** nest, and the arrow beside a row opens it. **Columns** takes one field. Every subtotal is worked out from the data itself, so the total of an average is the real average. Under Format you can open all rows and turn the totals off.
- **KPI**: a value against its **Target**. With a **Trend axis** (usually a date) it shows the value at the last point of the trend, not the total, with the trend below it. Green means the target is met; choose under Format whether high or low is good.
- **Line and column chart**: the line has its own scale on the right unless you turn that off, and a **Legend** splits the columns only.

- **Waterfall chart**: each value starts where the last one ended, and the last bar is their total. It takes sums, counts and measures, not averages, which don't add up. It has no breakdown field.
- **Gauge**: without a **Maximum value** the scale ends at twice the value, as in Power BI, so the dial then only means something with a target or a maximum of your own.
- **Button slicer**, **List slicer** and **Text slicer**: tiles to press, a list where each click switches a value on or off, and a box that keeps the rows whose text contains what you type (press Enter).
- **Decomposition tree**: press + beside a value to choose the field that splits it, then pick one of its parts and split that. How far it is opened isn't saved.
- **Key influencers**: compares each group with all other rows, one field at a time. For a text target it lists the groups where a value is more likely, leaving out differences that chance could explain; for a number, where the average is higher or lower. Groups under 10 rows are left out. Power BI uses a different method, so its figures differ. It shows what goes together, not what causes it.
- **Narrative**: the total, the highest and lowest values and, for dates, the change from first to last, in sentences. It is worked out on your device, without AI.

To drill down, put several fields on a chart's axis, such as Year, Quarter and Month: it shows one at a time. The buttons at its top right go up a level (**Drill up**), show everything by the next field, or turn on **Drill down by clicking**, where a click on a column opens it. The values picked stand under the title. Where a chart stands isn't saved, and drilling it doesn't filter the other visuals.

Clicking another visual filters stacked charts, line charts and matrices; side by side bars and columns are dimmed instead.

### Measures

**New measure** opens a dialog for a DAX formula on a home table (the DAX the app supports is listed below). A measure is checked by running it once before it is saved, and appears in the Data pane under its table. Renaming a measure renames it in the report; a measure that another measure uses can't be renamed or deleted out from under it. Deleting a measure can't be undone.

**Explain measure**, in a measure's menu in the Data pane, says in plain words what a measure does and shows how its number is reached: every part of the formula with its own value, down to how many rows went into a sum. The same is in the menu of each visual that shows a measure, as **Explain** and the measure's name. The numbers can be for everything, for the filters and slicers of the page, or for one item of a column, such as one region. The words come from the formula itself and the values from running each part, so nothing is guessed: a part that is worked out again for each row says so instead of showing one value, and a part that can't be run says why.

### New columns and tables from formulas

**New column** adds a column worked out for each row from the other columns of that row, such as `[Price] * [Quantity]` or `IF([Price] > 100, "High", "Low")`. It can use IF, SWITCH, AND, OR, ISBLANK, COALESCE, DIVIDE, ABS, INT, ROUND, VALUE, FORMAT, DATE, YEAR, MONTH, DAY, QUARTER, WEEKDAY, DATEDIFF, LEFT, RIGHT, MID, LEN, UPPER, LOWER, TRIM, CONCATENATE and CONTAINSSTRING. Functions given a blank give a blank, which can differ from Power BI. It is one of the table's applied steps, so it follows the steps before it, and the pencil there changes its formula. Totals belong in a measure, and a column of another table needs **Merge queries** first.

**New table** makes a table from a DAX formula that gives rows: SUMMARIZECOLUMNS, FILTER, VALUES, DISTINCT, ALL, CALENDAR, DATATABLE, a list such as `{ ("A", 1), ("B", 2) }`, or a table's name. Unlike in Power BI, it keeps the rows as they were when it was made.

**Mark as date table** lets you use a date table of your own for time comparisons. Its date column must have every day from the first to the last once, without blanks or times. If later steps break that, the mark goes and the app says so.

### Updating a table from a newer file

**Update data** (Home tab) puts next month's file into a table and keeps the report: the applied steps, measures, relationships and visuals stay and use the new rows. Choose whether the file's rows replace those there now or are added after them. Before anything changes, the dialog shows how many rows the table will have and warns about rows that are already there, relationships the new rows would break, and tables made from this one, which don't change.

- Columns are matched by name; their order doesn't matter. For a column the file doesn't have, choose another of its columns or leave it blank. New columns are added at the end.
- A column keeps its type. If a value doesn't fit, such as "n/a" in a number column, the update is refused and nothing changes. Whole numbers that now have decimals make the column a decimal number; nothing is rounded.
- Tables made by Merge, Append, SQL or a formula can't be updated from a file. An update can't be undone.

### Merge, Append and SQL

- **Merge queries** joins two tables on matching key columns into a new table: Left outer, Right outer, Full outer, Inner, Left anti or Right anti. Text keys match only with the same case.
- **Append queries** stacks the rows of two or more tables into a new table.
- The SQL view runs one SELECT query (DuckDB SQL) over your tables. **Run** (Ctrl+Enter) shows the first 1,000 rows of the result, and **Save as table** keeps the whole result as a new table. Statements that change data or settings are refused, and queries can't read files or the network.

A table made by Merge, Append or SQL is a copy of the result when it was made: it does not change when the tables it came from change.

### Relationships in the Model view

**Date table** (Modeling tab) makes a table of every day of the years your data covers, with Year, Quarter and Month, and relates it to the date columns you choose. **Time comparison** makes measures from a value: year, quarter or month to date, the same period last year, one month before, and the change as a number or a percentage. Show them by the date table's fields. An unfinished month or year is compared with the whole one before it, and the table grows by itself when **Update data** brings dates of a new year; for dates that come another way, make a new one.

The Model view shows each table with its columns, and its relationships as lines from the many side (*) to the one side (1). Drag a column onto the matching column of another table, or use **New relationship**, to relate them. A relationship is many-to-one and filters one way; the one side's values must be unique and not blank, both columns must have the same type, and two tables can be related along one path only. The **Relationships** pane lists them, each with a delete button that asks first and names the measures that may change. A `.pbip` model is shown read-only.

### Saving and opening

**Save** (Ctrl+S) writes your tables, their applied steps, measures, relationships, report pages and slicer and filter choices to one `.odx` file. Where the browser has no save dialog, the file is downloaded. Each table is read back and compared while saving; if it would not come back the same, nothing is saved. The header shows **Saved** or **Not saved**. Open the file from the start page. Undo history is not kept. The file holds a copy of your data, so share it only with people who may see the data.

### Recovering unsaved work

While a report is not saved, the app keeps a copy of it on your device, a few seconds after each change. If the browser, the app or the computer stops, the start page shows **Recover unsaved work** next time, with **Recover** and **Discard** for each report. A recovered report counts as not saved until you save it.

The copy goes when you save, or when you leave the report through **Home** and choose **Leave**. Otherwise it is removed after 7 days, the next time the start page opens. A report with more than 4 million values (rows × columns, such as 500,000 rows of 8 columns), or 800,000 on a phone, gets no copy; the app says so when that happens. Layout changes to a `.pbip` project are not covered.

### How much data it takes

Measured with `scripts/big-file.mjs` on a laptop with 8 GB of memory, about 2 GB of it free, in Chrome. The file is a CSV of sales with 8 columns; the charts are the seven visuals of the suggested first page.

| Rows | File | Open | First charts | Save |
| --- | --- | --- | --- | --- |
| 100,000 | 6 MB | 5 s | under 1 s | 2 s |
| 1,000,000 | 57 MB | 23 s | 1 s | 19 s |
| 2,000,000 | 115 MB | 48 s | 3 s | 46 s |
| 3,000,000 | 173 MB | 64 s | 3 s | stopped: too little memory left |
| 5,000,000 | 289 MB | 107 s | 5 s | not finished when the test stopped after a minute |

So on such a laptop, up to about two million rows can be opened, charted and saved. More can be opened and charted, but may not save: saving reads each table back to compare it, which needs memory of its own. More columns or long texts lower these numbers. Phones were not measured.

## Privacy

The page people see is [Privacy](https://theia77.github.io/OpenData_Explorer/privacy.html) (`public/privacy.html`). Change it with anything that changes what is stored or sent.

Everything runs on your device. Your project files and data are not uploaded unless you choose **Save to account** (below), **Ask AI** sends only your question and column names, and the app has no analytics and no CDN. The DuckDB engine (WebAssembly) is bundled with the site.

The app stores two things in your browser's IndexedDB on your computer: a handle to a data file you located by hand (for example a CSV that lives outside the project folder), so you are not asked again, and a copy of a report you have not saved, with its rows, so it can be recovered (above). Neither leaves your machine. On a computer you share, save or leave your reports before you go, or clear the site's data in your browser.

## Accounts and sync

Signing in is optional. It is used to open the same reports on more than one device and to share them. Signed out, the app sends nothing to any account service.

- **Sign in** (with Google) opens a separate window, so work in the tab is kept.
- **Save to account** uploads one report and all its rows. It asks first. After that the account copy saves itself a few seconds after each change; **Save a copy to this computer** still makes a file.
- **In your account** on the start page lists those reports, to open or delete.
- While you have an account report open, the header shows who else has it open now (their names; people it is shared with can see yours). This works for small teams of up to about 10 people on one report.
- When someone saves a newer version, it comes in by itself if you have no unsaved changes and are not in the middle of something. Otherwise, and for reports over 10 MB, the app offers **Load it**. Updates are spaced out (at least 30 seconds, longer for bigger reports). A newer version is never overwritten; you can keep yours as a copy.
- **Version history**, in the File menu of an account report, lists up to 5 earlier versions, with when and by whom each was saved. **Restore** brings one back; what you have now goes into the history first. Several saves within 10 minutes count as one, and when there is no room the last version of each day is kept longest. They hold the rows too, take up to 50 MB together, and can be opened by the owner and editors, not by viewers.
- **Comments** open from the speech bubble in the header of an account report, or from a visual's menu. Everyone the report is shared with can write them, viewers too, on a page or on a visual (select it first), and **Reply** to each other. **Mark as done** hides a conversation; **Show done** brings it back. Each comment shows its writer's email address. The writer and the report's owner can delete it; nobody can change its words. New ones appear while the report is open; no email is sent. Comments are kept in the account, not in the `.odx` file or its copies. A report holds up to 1000.
- **Share** adds another Google account as viewer or editor. The report appears for them under **Shared with me**. No email is sent. Changes show after they are saved. Two people cannot change a report at the same time: take turns, or one of you is asked to keep a copy.
- **Profile** shows your details and the devices you are signed in on, with **Sign out all other devices** (they lose access within an hour).
- A report can be at most 50 MB. Reports are private to you and the people you share them with, but not end-to-end encrypted: whoever runs the site's database can read them.
- **Sign out** ends the session on that device.

**How to use**, in the header, plays a one-minute video of the app with captions. Pick a chapter in the list to jump to it. **Try it yourself** closes the video and points at the place in your own report where that is done; without a report, it asks you to open a file first.

Running your own copy: create a Supabase project, run `supabase/schema.sql` in its SQL editor, turn on Google sign-in, switch off "Allow public access" under Realtime > Settings, and put the project's URL and publishable key in `src/sync/config.ts`.

## Ask AI

On a dataset you imported, **Ask AI** on the Home tab turns a request such as “Total sales by region” into visuals. You need to be signed in, and each person gets 20 questions a day.

The AI receives your question and the names of your tables and columns, never your rows. The AI runs at Groq, in the US, which does not train AI on them but may keep them for up to 30 days to look into problems. It only chooses which visuals to draw and from which columns; the app calculates every number itself. If part of a request can’t be done, the app says so.

You can also ask for:

- Any kind of visual by its name: “a matrix of region by product”, “sales by month as a KPI”, “a treemap of sales by category”, “what influences the rating”. A visual that would mislead, such as a waterfall of averages, is left out with the reason.
- The highest or lowest: “top 5 products by sales”.
- Only some rows: “sales in the North region”, “orders over 1000”, “sales this year”. The filter is on the visual, in the Filters pane. “This year” becomes fixed dates, so it does not move on when the year ends. A value that isn’t in your data is reported, not drawn as an empty chart.
- Dates by month or year: “sales by month”. This adds a column such as “Order date (Month)” to the table; **Undo** removes the visuals but keeps the column.

It can’t group by week or quarter, filter on totals, work out growth, or use a target you type as a number: a KPI’s or gauge’s target has to be a column or a measure.

To set it up in your own Supabase project:

1. Run `supabase/schema.sql` in the SQL editor (running it again is harmless).
2. Create a free API key at [console.groq.com/keys](https://console.groq.com/keys). Groq’s free plan has a daily limit that everyone using your copy shares.
3. In the Supabase dashboard, under Edge Functions → Secrets, add `GROQ_API_KEY` with that key. The key stays on the server: never put it in the app or the repository.
4. Deploy `supabase/functions/ask/index.ts` as a function named `ask` (Edge Functions → Deploy a new function → Via Editor).

## Supported browsers

- Chrome and Edge: full functionality. The folder is opened with the File System Access API.
- Firefox and Safari: the folder is opened through a folder-upload input (`<input webkitdirectory>`). Reports still render, but the browser cannot remember file locations between visits.

## What the app supports

This list comes from the code (`src/ui/visuals/registry.ts`, `src/dax/compile.ts`, `src/m/toSql.ts`). It applies to imported data and to `.pbip` projects alike.

**Visual types:** `card`, `slicer`, `clusteredBarChart`, `clusteredColumnChart`, `barChart`, `columnChart` (stacked), `hundredPercentStackedBarChart`, `hundredPercentStackedColumnChart`, `lineClusteredColumnComboChart`, `lineStackedColumnComboChart`, `lineChart`, `areaChart`, `pieChart`, `donutChart`, `scatterChart`, `stackedAreaChart`, `hundredPercentStackedAreaChart`, `ribbonChart`, `waterfallChart` (without a breakdown), `funnel`, `treemap`, `gauge`, `cardVisual`, `multiRowCard`, `advancedSlicerVisual`, `listSlicer`, `textSlicer`, `keyDriversVisual`, `decompositionTreeVisual`, `aiNarratives`, `tableEx` (table), `pivotTable` (matrix, with one column field), `kpi`, `textbox`; in a `.pbip` project also its own `image`, `shape` and `actionButton`. Buttons are drawn but do nothing, and pictures from web addresses are not loaded.

**DAX:**
- Variables: `VAR … RETURN`, holding a value or rows.
- Aggregates: `SUM`, `AVERAGE`, `MEDIAN`, `MIN`, `MAX` (of a column, or of two values), `COUNT`, `COUNTA`, `COUNTROWS`, `DISTINCTCOUNT`.
- Iterators: `SUMX`, `AVERAGEX`, `MINX`, `MAXX`, `COUNTX`.
- Filter context: `CALCULATE` (with `ALL`, `ALLSELECTED`, `REMOVEFILTERS`, `ALLEXCEPT`, `KEEPFILTERS`, column comparisons and the rows of a one-column table), `CALCULATETABLE`, `FILTER`, `VALUES`, `TOPN`, `EXCEPT`, `RELATED`, `SELECTEDVALUE`, `HASONEVALUE`, `RANKX`. `ALLSELECTED` is refused in a visual filtered by a measure.
- Time: `TOTALYTD`, `TOTALQTD`, `TOTALMTD`, `DATESYTD`, `DATESQTD`, `DATESMTD`, `SAMEPERIODLASTYEAR`, `DATEADD` and `DATESINPERIOD`, over the date column of a related date table. Years that end in another month than December are not supported.
- Logic and math: `IF`, `SWITCH`, `AND`, `OR`, `NOT`, `ISBLANK`, `COALESCE`, `DIVIDE`, `ABS`, `INT`, `ROUND`, `VALUE`.
- Text and dates: `FORMAT` (days, months and years; whole numbers, decimals, percents and `$`), `DATE`, `YEAR`, `MONTH`, `DAY`, `QUARTER`, `EDATE`, `EOMONTH`, `DATEDIFF`.
- Operators: `+ - * /`, `&`, `&&`, `||`, and the comparisons `= == <> < <= > >=`.
- Measures that call other measures, and calculated columns, as long as they use only the above.

**Model format, in a `.pbip` project:** TMDL (a `definition` folder of `.tmdl` files). The older `model.bim` format can't be opened.

**Power Query (M), in a `.pbip` project:** `File.Contents`, `Csv.Document` (with `Delimiter`, `Columns`, `Encoding`, `QuoteStyle`), `Table.PromoteHeaders`, `Table.TransformColumnTypes` and `#table`. Column types: `Int64.Type`, `number`, `Number.Type`, `Currency.Type`, `decimal`, `text`, `logical`, `date`, `datetime`. A value that does not fit its declared type becomes blank, as in Power BI.

**Not supported yet:** a visual that uses anything else (another visual type, a DAX function or operator not listed, a different M step, an unsupported filter) shows the text "Not supported yet: <reason>" in place of the visual. The whole visual is replaced. The app never draws a partial chart or a number it cannot stand behind.

## The `.pbix` limitation

A `.pbix` file can be opened for its report layout only. The data model inside a `.pbix` is a compressed binary format that the app does not read, so the visuals show no data and a banner says so. Older `.pbix` files that only have `Report/Layout` (before the PBIR format) show a message explaining that they cannot be shown. To see real numbers, save the report from Power BI Desktop as a project (`.pbip`) and open that folder.

## Run it locally

You need Node.js 20 or later.

```
npm ci
npm run dev        # development server
npm test           # test suite
npm run build      # production build into dist/
npm run preview    # serve dist/ locally
```

The tests run on a made-up parcel-delivery report in `tests/fixtures`. A check against a real reference report can live in `tests/local/`, which git ignores. One test also reads a local `.pbix` and is skipped when it is not present.

## Deploying to GitHub Pages

Pushing to `main` runs `.github/workflows/pages.yml`: it installs, tests, builds and publishes `dist/`. In the repository settings, set Pages to use "GitHub Actions" as its source. The build uses relative paths, so it works under `https://<user>.github.io/<repo>/`.

## Acceptance checklist (release 1)

1. Open a Power BI project folder. Its pages match the pages in Power BI Desktop.
2. Slicers on each page work.
3. Exports open correctly.
4. Open the `.pbix`. The banner appears.
5. After pushing to GitHub (create the repository and enable Pages with the "GitHub Actions" source), the site loads at `https://<user>.github.io/<repo>/`.

## Licence

MIT. See [LICENSE](LICENSE).
