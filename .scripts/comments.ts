type ParsedComment = {
  type: string;
  value: string;
  start: number;
  end: number;
};

type SourceComment = ParsedComment & { type: "Line" | "Block" };

type DirectiveKind =
  | "lint-suppression"
  | "typescript-pragma"
  | "triple-slash-directive"
  | "vitest-environment"
  | "coverage-ignore"
  | "bundler-annotation"
  | "jsx-pragma"
  | "formatter-ignore"
  | "licence-banner";

type CommentKind = "line" | "block" | "jsdoc";

export type CommentBlock = {
  comments: SourceComment[];
  start: number;
  end: number;
  kind: CommentKind;
  directive: DirectiveKind | undefined;
  ownLine: boolean;
};

type DirectivePattern = readonly [DirectiveKind, RegExp];

const bodyStartPatterns: readonly DirectivePattern[] = [
  ["lint-suppression", /^(?:oxlint|eslint)-(?:disable|enable)(?:-line|-next-line)?(?:\s|$)/],
  ["triple-slash-directive", /^\/\s*<(?:reference|amd-module|amd-dependency)\s/],
  ["coverage-ignore", /^(?:v8|c8|istanbul)\s+ignore(?:\s|$)/],
  ["formatter-ignore", /^(?:prettier|oxfmt)-ignore(?:-file|-start|-end)?(?:\s|$)/]
];

const lineStartPatterns: readonly DirectivePattern[] = [
  ["typescript-pragma", /^@(?:ts-(?:expect-error|ignore|nocheck|check)|internal)(?:\s|$)/],
  ["vitest-environment", /^@vitest-environment\s/],
  ["jsx-pragma", /^@jsx(?:ImportSource|Runtime|Frag)?\s/],
  ["licence-banner", /^@(?:license|preserve)(?:\s|$)/]
];

const wholeBodyPatterns: readonly DirectivePattern[] = [
  ["bundler-annotation", /^(?:[#@]__(?:PURE|NO_SIDE_EFFECTS)__|@vite-ignore)$/]
];

function matchingKind(
  patterns: readonly DirectivePattern[],
  texts: readonly string[]
): DirectiveKind | undefined {
  return patterns.find(([, pattern]) => texts.some((text) => pattern.test(text)))?.[0];
}

function isSourceComment(comment: ParsedComment): comment is SourceComment {
  return comment.type === "Line" || comment.type === "Block";
}

function directiveKind(comment: SourceComment): DirectiveKind | undefined {
  if (comment.type === "Block" && comment.value.startsWith("!")) return "licence-banner";

  const body = comment.value.replace(/^[\s*]+/, "").trimEnd();
  const lines = comment.value
    .split(/\r?\n|\r|\u2028|\u2029/)
    .map((line) => line.replace(/^[\s*]+/, ""));

  return (
    matchingKind(bodyStartPatterns, [body]) ??
    matchingKind(lineStartPatterns, lines) ??
    matchingKind(wholeBodyPatterns, [body])
  );
}

export function deletableComments<Comment extends ParsedComment>(
  comments: readonly Comment[]
): Array<Comment & SourceComment> {
  return comments
    .filter((comment): comment is Comment & SourceComment => isSourceComment(comment))
    .filter((comment) => directiveKind(comment) === undefined);
}

function commentKind(comment: SourceComment): CommentKind {
  if (comment.type === "Line") return "line";

  return comment.value.startsWith("*") ? "jsdoc" : "block";
}

function occupiesWholeLines(text: string, start: number, end: number): boolean {
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const nextNewline = text.indexOf("\n", end);
  const lineEnd = nextNewline === -1 ? text.length : nextNewline;

  return /^\s*$/.test(text.slice(lineStart, start)) && /^\s*$/.test(text.slice(end, lineEnd));
}

function continuesLineRun(text: string, block: CommentBlock, next: CommentBlock): boolean {
  return (
    block.kind === "line" &&
    next.kind === "line" &&
    block.directive === undefined &&
    next.directive === undefined &&
    block.ownLine &&
    next.ownLine &&
    /^[ \t]*\r?\n[ \t]*$/.test(text.slice(block.end, next.start))
  );
}

export function commentBlocks(text: string, comments: readonly ParsedComment[]): CommentBlock[] {
  const blocks: CommentBlock[] = [];

  for (const comment of comments.filter(isSourceComment)) {
    const single: CommentBlock = {
      comments: [comment],
      start: comment.start,
      end: comment.end,
      kind: commentKind(comment),
      directive: directiveKind(comment),
      ownLine: occupiesWholeLines(text, comment.start, comment.end)
    };
    const previous = blocks.at(-1);

    if (previous && continuesLineRun(text, previous, single)) {
      previous.comments.push(comment);
      previous.end = comment.end;
    } else {
      blocks.push(single);
    }
  }

  return blocks;
}
