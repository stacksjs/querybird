# Phase 0: what was tested, and what it decided

Tested on macOS on 2026-12-29 with Bun 1.4.4. MySQL 9.2 and PostgreSQL 19 ran as real servers, over TLS, from both the source and a compiled program.

## Answers

| Question | Answer | What QueryBird does |
|---|---|---|
| Encrypted connections from a compiled app | Work for MySQL and PostgreSQL | Keeps the compiled Bun runtime |
| Exact values, MySQL and PostgreSQL | Bun's normal results lose microseconds, break `0000-00-00`, round large numbers inside JSON and merge columns with the same name. `.raw()` keeps everything | Reads every result with `.raw()` and `.columns` |
| Exact values, SQLite | Plain results round integers above 2^53 | Opens files with `safeIntegers: true` and reads with `.values()` |
| Decimals in SQLite | A `decimal` column is stored as a rounded number, so the missing digits are not in the file | Shows what is stored |
| Stopping a query, PostgreSQL | The client's own cancel stops it on the server | Uses it |
| Stopping a query, MySQL | The client's cancel does nothing. `KILL QUERY` from a second connection works | Keeps a second connection for this |
| Stopping a query, SQLite | Bun cannot interrupt one, and ending a worker does not stop it. Ending a separate process does, in 2 ms, and a half-done write is rolled back | Each SQLite connection runs in its own process, started from the same program |
| Read-only connections | MySQL and PostgreSQL refuse writes themselves | Uses the database's own read-only session |
| 100,000 rows in the real window | 60 frames a second. While scrolling, no frame took longer than 20 ms; while jumping 9,000 px at a time, 3 of 240 did, the worst 25 ms | Uses the stx grid as it is |
| Second window | Shares the session and storage, and the two can talk to each other | One session for all windows |
| Cmd+W, Cmd+R, Cmd+Z | Craft's own menu closes the window and reloads the page. With QueryBird's menu, Cmd+W closes the tab, Cmd+R no longer reloads, and Cmd+Z reaches the page | Installs its own full menu from one list of commands |
| Closing the last window | Quits by default. With `keepRunning` the Mac app stays open | `keepRunning: true`, which only affects the Mac |
| Full-text search in a compiled app | Works | Not used yet: every table comes from a model, and a model cannot declare a search table today |
| Reopening a closed window | Opening the packaged app again brings the same window back | Nothing extra |
| Packaged app with its own database | The Mac app creates its database from its own migrations, and it holds only QueryBird's tables. Pages and files load, bad input is refused, and requests without the window's session get a 401 | Uses real Stacks models inside the app |
| First model query in a packaged app | Went to a PostgreSQL server instead of the app's own file, because Stacks set up the connection too late | Fixed in Stacks 0.76.32, and tested again on it |
| Windows and Linux | Not tested. They need automated builds, and so a GitHub repository | Test before Phase 1 ends |

## Rules learned while building the shell

- A component's `componentApi` exists only after it has mounted, so ask for it in `onMount(() => nextTick(...))`.
- `useColorMode().isDark` is a plain value. Use `useDark()` where something must react to a change.
- The window's material follows the system theme. Tell the window which theme the app uses, or the sidebar's text loses contrast.
- Colour variables that replace the component library's must be in the page's own `<style>`. In the generated CSS they are layered and lose.
- The website's admin panel counts requests, so the site schema needs the framework's `Request` model before launch.
- macOS does not draw a window that opens behind others, so a screenshot of one is blank. Open the app in front before judging it.
