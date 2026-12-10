# fuzzy-explorer

Fuzzy search files across user-defined directories.

## Features

- **Fast fuzzy search**: Uses algorithm with smart scoring.
- **Recently used first**: keeps the entries you acted on at the top of the unfiltered list, ruled off from the rest.
- **Manual refresh**: Cache updates only when triggered by user.
- **Opening choices**: choose an opener and destination through Launcher, or open a result through the configured external application.

![Search configured directories for project files.](.github/demo.png)

## Installation

To install `fuzzy-explorer` search for it in the Install pane of the Lumine settings, or run the command `lumine --install lumine-code/fuzzy-explorer`.

## Commands

Commands available in `lumine-workspace`:

- `fuzzy-explorer:toggle`: toggle the fuzzy explorer panel,
- `fuzzy-explorer:edit`: open the configuration file,
- `fuzzy-explorer:clear-recent`: forget the recently used entries.

Commands available in `.fuzzy-explorer`:

- `fuzzy-explorer:open`: open the selected file,
- `fuzzy-explorer:open-external`: open the file in the default external program,
- `fuzzy-explorer:choose-opener`: choose how and where to open the selected file or folder,
- `fuzzy-explorer:show-in-folder`: show the file in the system file manager,
- `fuzzy-explorer:split-left/right/up/down`: open the file in a split pane,
- `fuzzy-explorer:refresh-index`: rebuild the file index,
- `fuzzy-explorer:copy-relative-path`: copy the path relative to the active editor,
- `fuzzy-explorer:copy-absolute-path`: copy the absolute path,
- `fuzzy-explorer:copy-file-name`: copy the file name,
- `fuzzy-explorer:insert-relative-path`: insert the path relative to the active editor,
- `fuzzy-explorer:insert-absolute-path`: insert the absolute path,
- `fuzzy-explorer:insert-file-name`: insert the file name,
- `fuzzy-explorer:use-default-separator`: use the platform path separator,
- `fuzzy-explorer:use-forward-slashes`: use forward slashes in inserted and copied paths,
- `fuzzy-explorer:use-backslashes`: use backslashes in inserted and copied paths,
- `fuzzy-explorer:query-selected-path`: continue the query from the selected path,
- `fuzzy-explorer:query-selection`: use the editor selection as the query,
- `fuzzy-explorer:cut-file`: cut the entry to the system clipboard,
- `fuzzy-explorer:copy-file`: copy the entry to the system clipboard,
- `fuzzy-explorer:paste-into-folder`: paste the system clipboard into the selected directory,
- `fuzzy-explorer:remove-from-recent`: drop the selected entry from the recent section, offered only while a recent one is selected.

## Configuration

Create a config file at the Lumine config path, `explorer.json`, with an array of glob patterns. Existing `explorer.cson` files are also read; `fuzzy-explorer:edit` opens the resolved configuration file:

```jsonc
["C:/Projects/**", "D:/Work/src/*.ts", "E:/Documents/**/*.md"]
```

## Services

- `background-tips.provider`: provided to explain how to search configured directories.
- `launcher`: consumed to choose an opener for the selected entry.
- `open-external`: consumed to open files with the configured external application.
- `native-clip`: consumed to cut, copy and paste files through the system clipboard.

Each provider can withdraw independently. The most recently delivered provider is used while available, with an earlier live provider restored when it withdraws.

## Customization

Resize the results panel by adding CSS to your `styles.css`:

```css
.fuzzy-explorer {
  font-size: 14px;
  .list-group {
    max-height: 20em;
  }
}
```

## Contributing

Got ideas to make this package better, found a bug, or want to help add new features? Just drop your thoughts on GitHub. Any feedback is welcome!
