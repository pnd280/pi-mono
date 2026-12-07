import type { ExtensionAPI, SlashCommandInfo } from "@earendil-works/pi-coding-agent";
import type {
  AutocompleteItem,
  AutocompleteProvider,
  AutocompleteSuggestions
} from "@earendil-works/pi-tui";

type SuggestionOptions = Parameters<AutocompleteProvider["getSuggestions"]>[3];

const skillPrefix = "/skill:";

function getCompletableSkillNames(commands: SlashCommandInfo[]): Set<string> {
  const collisions = new Set(
    commands.filter((command) => command.source !== "skill").map((command) => command.name)
  );

  return new Set(
    commands
      .filter((command) => command.source === "skill" && !collisions.has(command.name))
      .map((command) => command.name)
  );
}

function findToken(line: string, cursorCol: number) {
  const query = line.slice(0, cursorCol).match(/\S+$/u)?.[0];

  if (query === undefined) return undefined;

  const start = cursorCol - query.length;
  const suffix = line.slice(cursorCol).match(/^\S*/u)?.[0] ?? "";

  return { start, end: cursorCol + suffix.length, query };
}

function isCommandLine(lines: string[], cursorLine: number, cursorCol: number): boolean {
  return cursorLine === 0 && (lines[0] ?? "").slice(0, cursorCol).trimStart().startsWith("/");
}

export function createSkillAutocompleteProvider(
  current: AutocompleteProvider,
  getCommands: ExtensionAPI["getCommands"]
): AutocompleteProvider {
  const ownedItems = new WeakSet<AutocompleteItem>();
  let showingSkills = false;

  async function suggestSkills(
    query: string,
    options: SuggestionOptions
  ): Promise<AutocompleteSuggestions | null> {
    const suggestions = await current.getSuggestions([query], 0, query.length, {
      ...options,
      force: false
    });

    if (options.signal.aborted || !suggestions) return null;

    const names = getCompletableSkillNames(getCommands());
    const items = suggestions.items
      .filter((item) => names.has(item.value))
      .map((item) => {
        const owned = { ...item };
        ownedItems.add(owned);

        return owned;
      });

    return items.length > 0 ? { items, prefix: query.slice(1) } : null;
  }

  async function suggest(
    lines: string[],
    cursorLine: number,
    cursorCol: number,
    options: SuggestionOptions
  ): Promise<AutocompleteSuggestions | null> {
    const line = lines[cursorLine] ?? "";
    const token = findToken(line, cursorCol);
    const query = token?.query;

    if (token?.query.startsWith(skillPrefix)) {
      const argument =
        isCommandLine(lines, cursorLine, cursorCol) && line.slice(0, token.start).trim() !== "";
      const native = argument
        ? await current.getSuggestions(lines, cursorLine, cursorCol, options)
        : null;

      return native ?? suggestSkills(token.query, options);
    }

    if (options.force) return current.getSuggestions(lines, cursorLine, cursorCol, options);

    if (isCommandLine(lines, cursorLine, cursorCol)) {
      const native = await current.getSuggestions(lines, cursorLine, cursorCol, options);
      if (native || !query?.startsWith("/")) return native;

      return suggestSkills(query, options);
    }

    if (query?.startsWith("/")) return suggestSkills(query, options);

    if (query === undefined && showingSkills) {
      const native = await current.getSuggestions(lines, cursorLine, cursorCol, options);

      return native?.prefix === "" ? null : native;
    }

    return current.getSuggestions(lines, cursorLine, cursorCol, options);
  }

  return {
    ...(current.triggerCharacters ? { triggerCharacters: current.triggerCharacters } : {}),
    async getSuggestions(lines, cursorLine, cursorCol, options) {
      const suggestions = await suggest(lines, cursorLine, cursorCol, options);

      if (!options.signal.aborted)
        showingSkills = suggestions?.items.some((item) => ownedItems.has(item)) === true;

      return suggestions;
    },
    shouldTriggerFileCompletion(lines, cursorLine, cursorCol) {
      if (findToken(lines[cursorLine] ?? "", cursorCol)?.query.startsWith(skillPrefix)) return true;

      return current.shouldTriggerFileCompletion?.(lines, cursorLine, cursorCol) ?? true;
    },
    applyCompletion(lines, cursorLine, cursorCol, item, prefix) {
      if (!ownedItems.has(item)) {
        return current.applyCompletion(lines, cursorLine, cursorCol, item, prefix);
      }

      const line = lines[cursorLine] ?? "";
      const token = findToken(line, cursorCol);

      if (!token?.query.startsWith("/") || token.query.slice(1) !== prefix) {
        return { lines, cursorLine, cursorCol };
      }

      const insertion = `/${item.value} `;
      const completed = [...lines];
      completed[cursorLine] = line.slice(0, token.start) + insertion + line.slice(token.end);

      return { lines: completed, cursorLine, cursorCol: token.start + insertion.length };
    }
  };
}
