# OpenData Explorer

OpenData Explorer opens a Power BI project folder (`.pbip`) in your browser and draws its report pages. The numbers and text are meant to match what Power BI shows. It is a read-only viewer in release 1: it never writes to your project files.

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
