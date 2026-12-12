# Terminal and MCP access

## Intent
Let a person, or an AI agent they use (Claude Code, Codex), build and check a dashboard from files on their own
computer, without an account and without the app's server, because there is none.

## Goals
- A terminal command: list a file's columns, build a department dashboard, print what a saved dashboard shows.
- An MCP server offering the same things as tools.
- The output is an ordinary `.odx` report that the web app opens and edits.
- Every number an agent is given comes with the calculation behind it (table, column, function, filters, rows counted).

## Not in this step
Controlling an open browser tab, a hosted web API, accounts, sync, PNG or PDF export from the terminal, `.pbip`
editing from the terminal, running SQL or formulas sent by the agent.

## Approaches
1. **A local Node program that writes `.odx` files (chosen).** Reuses the app's import, template and save code. No
   network, no accounts. The person opens the file in the web app to see it.
2. **A bridge to the open browser tab.** The agent's changes appear live, but it needs a local web server, pairing
   and a permission screen, and only works while the tab is open. Can be added later on top of 1.
3. **A hosted API.** Works from anywhere, but files would be uploaded, against what the app promises.

## Design
`opendata` (terminal) and `opendata mcp` (MCP over standard input and output) are one program with one set of
operations:

| Operation | Takes | Gives |
| --- | --- | --- |
| `describe` | a CSV or Excel file | tables, columns, types, row counts, and which template columns match by name |
| `build` | a file, a template (`sales`, `hr`, `inventory`) or a list of visuals, column choices, an output name | a `.odx` file, what was left off the page, and any repeated-rows warning |
| `read` | a `.odx` file | each visual's title, its numbers and how each was calculated |

A required column that does not match by name is refused with the choices listed; nothing is guessed.

## Safety and privacy
- The program reads and writes only inside one folder, named when it starts (default: the current folder).
  Paths that leave it are refused. It never overwrites a file unless told to.
- The database may read only the files the program itself imported; no extensions, no network.
- **What the program returns goes to the agent's AI provider.** It returns column names, totals and grouped
  values (at most 50 groups per visual), never raw rows. Group names, such as product or department names, are
  included. The README and the MCP tool descriptions say so.
- Text from files (column names, values) is data to the agent, never instructions; the tool descriptions say so.

## Running it
From a clone of the repository: `npm install`, `npm run build:cli`, then `node dist-cli/opendata.js`. Publishing to
npm, so it runs with `npx`, needs the owner's npm account and is a later, separate decision.

## Parts
`cli/engine.ts` (the Node database, locked down), `cli/operations.ts` (the three operations), `cli/main.ts`
(terminal), `cli/mcp.ts` (tools). New dependency: the official MCP SDK. `@duckdb/node-api` is already a
development dependency.

## Checking
Tests first, against small made-up files: each operation; a path outside the folder; an unmatched required column;
a `.odx` written by `build` opening with the app's own loader; numbers from `read` matching a direct query; an MCP
client listing and calling the tools. Then a real run from Claude Code.
