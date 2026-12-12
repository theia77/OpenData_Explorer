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

```sh
node dist-cli/main.js describe sales.csv
node dist-cli/main.js build sales.csv --template sales --out sales.odx
node dist-cli/main.js read sales.odx
```

`--template` is `sales`, `hr` or `inventory`. If a required column is not recognised by its name, say which it is:
`--column revenue=amount`. For an Excel file with several sheets, add `--sheet NAME`. An existing report is replaced
only with `--overwrite`.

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

Your files stay on your computer, but **what these tools return is sent to the agent's AI provider**: file, sheet and
column names, row counts, totals, grouped values (at most 50 per visual) with their group names, such as products or
departments, and the values named in a report's filters.

Tables and slicers never return values. Neither does a chart whose groups average fewer than two rows each (salary by
employee, say), because that would be your rows. Totals over very few rows can still reveal them, so point the
program only at folders whose contents you are willing to summarise to the agent.
