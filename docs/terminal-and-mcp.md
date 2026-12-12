# Terminal and MCP

Build and read dashboards from files on your own computer, from a terminal or with an AI agent such as Claude Code or
Codex. No account and no server. The reports are ordinary `.odx` files that the web app opens.

## Setup

Needs Node 22 or newer.

```sh
git clone https://github.com/theia77/OpenData_Explorer.git
cd OpenData_Explorer
npm install
npm run build:cli
```

## Terminal

From the folder that holds your data:

```sh
node /full/path/OpenData_Explorer/dist-cli/main.js describe sales.csv
node /full/path/OpenData_Explorer/dist-cli/main.js build sales.csv --template sales --out sales.odx
node /full/path/OpenData_Explorer/dist-cli/main.js read sales.odx
```

`--template` is `sales`, `hr` or `inventory`. If a required column is not recognised by its name, say which it is:
`--column revenue=amount`. For an Excel file with several sheets, add `--sheet NAME`. An existing report is replaced
only with `--overwrite`. The first row of a file must name its columns.

The program reads and writes only inside `--folder` (default: the folder you are in).

## Claude Code

```sh
claude mcp add opendata -- node /full/path/OpenData_Explorer/dist-cli/main.js mcp --folder /full/path/to/your/data
```

## Codex

```sh
codex mcp add opendata -- node /full/path/OpenData_Explorer/dist-cli/main.js mcp --folder /full/path/to/your/data
```

Then ask, for example: "Describe sales.csv, build a sales dashboard from it and tell me what stands out."

Over MCP the agent can also lay out its own visuals, not only the three templates.

## What your AI provider sees

Your files stay on your computer, but **what these tools return is sent to the agent's AI provider**:

- file, sheet and column names, and row counts;
- totals, averages and counts, with the group names they belong to, such as products or departments (at most 50 per
  visual);
- the calculation behind each number, including measure formulas and the values named in a report's filters.

Held back, so that single rows are not sent:

- any total or group covering fewer than 3 rows, and enough other groups that it can't be worked out from the total;
- minimum, maximum and median, and the result of any measure;
- the contents of tables and slicers.

This limits what one report gives away; it is not a guarantee against someone comparing many reports. Column names
come from the first row of your file: a file without a header row is refused when that can be detected, but a file of
text only may not be, and its first row would then be sent. Point the program only at folders whose contents you are
willing to summarise to the agent.
