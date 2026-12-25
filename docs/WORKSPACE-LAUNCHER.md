# Open datavibes at a local browser address

Use the launcher if you want to come back to datavibes in the same browser profile and let it remember approved local connections. It serves the single offline workspace at [http://datavibes.localhost:41731/](http://datavibes.localhost:41731/). You choose what to remember inside the app.

## Start from a download

1. Install [Node.js](https://nodejs.org/en/download) 24 or newer. Use a current desktop version of Edge or Chrome.
2. Put [`workspace.cjs`](../scripts/workspace.cjs) and [`datavibes.html`](https://github.com/fenerty/datavibes/releases) together in a dedicated folder you control. On GitHub use **Download raw file** for the script and the matching release asset for the app. Keep both filenames unchanged. Use trusted copies of both files. The launcher runs as your operating system user.
3. Open a terminal in that folder. On Windows, right-click the folder and choose **Open in Terminal**. On macOS or Linux, open Terminal, type `cd` followed by a space, drag the folder into the terminal and press Enter.
4. Run the following command. No package installation or server configuration is needed.

```sh
node workspace.cjs
```

## Start from a repository checkout

With Node.js 24 and the [workspace built](../README.md#development), run this from the repository root. The launcher reads `dist/datavibes.html` once at startup. Restart it after a rebuild.

```sh
node scripts/workspace.cjs
```

## Open and return

- Wait for the terminal to print **Open http://datavibes.localhost:41731/**. Open the link or paste it into your browser. Keep the terminal open. Bookmark the page with **Ctrl+D** or **⌘D**.
- Use a regular browser profile and choose whether to remember the workspace and its inputs. Keep your original data and a separate project file. Browser permission may expire, and clearing site data can remove remembered work.
- When you finish, save your project, close the tab and press **Ctrl+C** in the terminal. Next time, run the same command, wait for the ready message and use the bookmark in the same profile. If you make a desktop shortcut, point it to Node with the full path to `workspace.cjs` as its argument.
- If the terminal says the port is in use, check what is running before opening the bookmark. Only use this address with a launcher you trust. Another program serving the same address could access its browser storage. Keep this address dedicated to datavibes.

## What stays local

The launcher listens only on `127.0.0.1`. It accepts a page request at the exact hostname, port and root path above. It has no project, file upload, query or job API. It does not choose a browser profile, log requests or grant file access. Browser controls handle your data and permissions. Native Python and dbt require the separate [Jobs window](LAUNCHER.md).

Browsers treat [local addresses ending in `.localhost`](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts) as potentially trustworthy. The exact protocol, hostname and port identify a [browser origin](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Same-origin_policy). A direct file download, the hosted app and the local address have separate browser storage. To bring an existing project over, save the full workspace, open the project at the new address and reconnect your inputs.

If local addresses or file pickers are unavailable in your browser, open the trusted `datavibes.html` directly and select files manually. See [privacy and limits](../SECURITY.md) before using personal data.
