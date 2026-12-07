const bodyStartDirectives = [
  /^(?:oxlint|eslint)-(?:disable|enable)(?:-line|-next-line)?(?:\s|$)/,
  /^\/\s*<(?:reference|amd-module|amd-dependency)\s/,
  /^(?:v8|c8|istanbul)\s+ignore(?:\s|$)/,
  /^(?:prettier|oxfmt)-ignore(?:-file|-start|-end)?(?:\s|$)/,
  /^(?:[#@]__(?:PURE|NO_SIDE_EFFECTS)__|@vite-ignore)$/
];

const lineStartDirectives = [
  /^@(?:ts-(?:expect-error|ignore|nocheck|check)|internal)(?:\s|$)/,
  /^@vitest-environment\s/,
  /^@jsx(?:ImportSource|Runtime|Frag)?\s/,
  /^@(?:license|preserve)(?:\s|$)/
];

function isDirective({ type, value }: { type: string; value: string }): boolean {
  if (type === "Block" && value.startsWith("!")) return true;

  const body = value.replace(/^[\s*]+/, "").trimEnd();
  const lines = value.split(/\r?\n|\r|\u2028|\u2029/).map((line) => line.replace(/^[\s*]+/, ""));

  return (
    bodyStartDirectives.some((pattern) => pattern.test(body)) ||
    lineStartDirectives.some((pattern) => lines.some((line) => pattern.test(line)))
  );
}

export function deletableComments<Comment extends { type: string; value: string }>(
  comments: readonly Comment[]
): Comment[] {
  return comments.filter(
    (comment) => (comment.type === "Line" || comment.type === "Block") && !isDirective(comment)
  );
}
