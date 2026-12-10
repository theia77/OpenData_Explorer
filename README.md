# OpenData Explorer

OpenData Explorer opens a Power BI project folder (`.pbip`) in your browser and draws its report pages. The numbers and text are meant to match what Power BI shows. It is read-only: it never writes to your files. It also opens a .pbix file for its layout only, has a light and a dark theme, and lets you export a page as a PNG, the report as a PDF, or a visual's data as CSV.

Try it: https://theia77.github.io/OpenData_Explorer/ - click **Try the sample report**.

The sample uses about 20,000 flights from December 2015. A few figures on the Delay Propagation page are fixed values from the full dataset.

![The landing page with four cards: Try the sample report, Import Excel or CSV, Open a project folder and Open a .pbix file](docs/screenshots/landing.jpg)

![A report page in light mode, with page tabs at the bottom and the Filters pane on the right](docs/screenshots/report-light.jpg)

Dark mode, from the theme toggle in the header:

![The same report page in dark mode](docs/screenshots/report-dark.jpg)

## Opening a report

The landing page has four cards: **Try the sample report** (a built-in example), **Import Excel or CSV** (your own data, see below), **Open a project folder** (a `.pbip` project) and **Open a .pbix file** (report layout only, see below). You can also drop `.xlsx` or `.csv` files anywhere on the landing page. In the report view, pages are tabs at the bottom, the Filters pane on the right collapses, and the header has a light, dark or system theme toggle.

## Your own data

Click **Import Excel or CSV**, or drop files on the page. A CSV becomes one table. For an `.xlsx` workbook you choose which sheets to load; each sheet becomes a table. The file is read in your browser and is never uploaded. Older `.xls` files and password-protected workbooks can't be opened; save them as `.xlsx` first.

Your tables open in the **Data view**: the tables list on the left, a grid of rows in the middle, and each column's name and type in its header. **Add data** imports more files into the same set of tables.

![The Data view: the tables list, the grid of a sales table, and three applied steps on the right](docs/screenshots/data-view.jpg)

Each column's menu lets you **Rename**, **Remove** or **Change type** (Whole number, Decimal number, Fixed decimal number, Text, True/False, Date/time). Every change is listed under **Applied steps** on the right, and deleting a step undoes it while the others stay. If some values can't be converted to a new type, the change is refused and the app tells you how many values are the problem. Changing to Whole number or Fixed decimal number rounds values, as Power BI does.

A column loads as Text, with a note saying why, when its numbers have more digits than a number column can hold or when its dates could be read as either day/month or month/day. A sheet with Excel error cells (such as `#N/A` or `#DIV/0!`) or formulas with no saved result is flagged with a warning.

Building report pages from your own data is not available yet. It is the next step, and for now imported data can be explored in the Data view. A `.pbip` project's tables can also be browsed from the Data view, read-only.

## Privacy

Everything runs in your browser. Your project files and data are not uploaded anywhere, and the app has no analytics and no CDN. The DuckDB engine (WebAssembly) is bundled with the site.

The one thing the app stores is, in your browser's IndexedDB on your computer, a handle to a data file you located by hand (for example a CSV that lives outside the project folder), so you are not asked again. It never leaves your machine, and you can clear it by clearing the site's data in your browser.

## Supported browsers

- Chrome and Edge: full functionality. The folder is opened with the File System Access API.
- Firefox and Safari: the folder is opened through a folder-upload input (`<input webkitdirectory>`). Reports still render, but the browser cannot remember file locations between visits.

## What release 1 supports

This list comes from the code (`src/ui/visuals/registry.ts`, `src/dax/compile.ts`, `src/m/toSql.ts`).

**Visual types:** `card`, `slicer`, `clusteredBarChart`, `clusteredColumnChart`, `lineChart`, `tableEx` (table), `textbox`.

**DAX:**
- Aggregates: `SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT`, `COUNTROWS`, `DISTINCTCOUNT`.
- Iterators: `SUMX`, `AVERAGEX`, `MINX`, `MAXX`, `COUNTX`.
- Filter context: `CALCULATE` (with `ALL`, `REMOVEFILTERS`, `ALLEXCEPT`, `KEEPFILTERS` and column comparisons), `FILTER`, `VALUES`, `RELATED`, `SELECTEDVALUE`, `RANKX`.
- Logic and math: `IF`, `SWITCH`, `AND`, `OR`, `NOT`, `ISBLANK`, `COALESCE`, `DIVIDE`, `ABS`, `INT`, `ROUND`, `VALUE`.
- Text and dates: `FORMAT`, `DATE`.
- Operators: `+ - * /`, `&`, `&&`, `||`, and the comparisons `= == <> < <= > >=`.
- Measures that call other measures, and calculated columns, as long as they use only the above.

**Power Query (M):** `File.Contents`, `Csv.Document` (with `Delimiter`, `Columns`, `Encoding`, `QuoteStyle`), `Table.PromoteHeaders`, `Table.TransformColumnTypes` and `#table`. Column types: `Int64.Type`, `number`, `Number.Type`, `Currency.Type`, `decimal`, `text`, `logical`, `date`, `datetime`. A value that does not fit its declared type becomes blank, as in Power BI.

**Not supported yet:** a visual that uses anything else (another visual type, a DAX function or operator not listed, a different M step, an unsupported filter) shows the text "Not supported yet: <reason>" in place of the visual. The whole visual is replaced. The app never draws a partial chart or a number it cannot stand behind.

## The `.pbix` limitation

A `.pbix` file can be opened for its report layout only. The data model inside a `.pbix` is a compressed binary format that release 1 does not read, so the visuals show no data and a banner says so. Older `.pbix` files that only have `Report/Layout` (before the PBIR format) show a message explaining that they cannot be shown. To see real numbers, save the report from Power BI Desktop as a project (`.pbip`) and open that folder.

## Run it locally

You need Node.js 20 or later.

```
npm ci
npm run dev        # development server
npm test           # test suite
npm run build      # production build into dist/
npm run preview    # serve dist/ locally
```

Some tests use the reference flight-delay data (an 80 MB CSV) and a local `.pbix`. They are skipped when those files are not present. To point the test at the CSV elsewhere, set `OPENDATA_FLIGHT_CSV`.

## Deploying to GitHub Pages

Pushing to `main` runs `.github/workflows/pages.yml`: it installs, tests, builds and publishes `dist/`. In the repository settings, set Pages to use "GitHub Actions" as its source. The build uses relative paths, so it works under `https://<user>.github.io/<repo>/`.

## Acceptance checklist (release 1)

1. Open `C:\Users\HP\flight-delay-diagnostic`. All 3 pages match the screenshots.
2. Slicers on each page work.
3. Exports open correctly.
4. Open the `.pbix`. The banner appears.
5. After pushing to GitHub (create the repository and enable Pages with the "GitHub Actions" source), the site loads at `https://<user>.github.io/<repo>/`.

## Licence

MIT. See [LICENSE](LICENSE).
