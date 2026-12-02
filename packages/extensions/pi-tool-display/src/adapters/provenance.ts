import type { SourceInfo } from "@earendil-works/pi-coding-agent";

const INSTALLED = "/node_modules/";

export function registeredBy(
  tool: { sourceInfo: Pick<SourceInfo, "source" | "path"> },
  packageName: string
): boolean {
  const { source, path } = tool.sourceInfo;
  if (source === "builtin" || source === "sdk") return false;
  if (source.startsWith("npm:"))
    return new RegExp(`^${packageName}(?:@[^/]+)?$`).test(source.slice("npm:".length).trim());

  const normalised = `/${path.replaceAll("\\", "/")}`;
  const installed = normalised.lastIndexOf(INSTALLED);
  const entry = `${packageName}/(?:src/)?index\\.[cm]?[jt]s$`;

  return installed === -1
    ? new RegExp(`/${entry}`).test(normalised)
    : new RegExp(`^${entry}`).test(normalised.slice(installed + INSTALLED.length));
}
