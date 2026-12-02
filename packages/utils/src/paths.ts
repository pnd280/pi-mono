import { isAbsolute, join, relative, resolve, sep } from "node:path";

export function expandHomePath(value: string, home: string): string {
  if (value === "~") return home;
  if (value.startsWith("~/") || (sep === "\\" && value.startsWith("~\\")))
    return join(home, value.slice(2));

  return value;
}

export function windowsDrivePath(value: string): string {
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return value;
  const match = /^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/i.exec(value);
  if (!match?.[1]) return value;

  return `${match[1].toUpperCase()}:\\${match[2]?.replaceAll("/", "\\") ?? ""}`;
}

export function relativeDisplayPath(value: string, cwd: string): string {
  const absolute = resolve(cwd, value);
  const local = containsPath(cwd, absolute) ? relative(cwd, absolute) || "." : absolute;

  return local.split(sep).join("/");
}

export function containsPath(parent: string, child: string): boolean {
  const local = relative(parent, child);

  return local === "" || (!isAbsolute(local) && local !== ".." && !local.startsWith(`..${sep}`));
}
