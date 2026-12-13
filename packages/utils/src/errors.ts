export function hasErrorCode<const Code extends string>(
  error: unknown,
  ...codes: readonly Code[]
): error is { code: Code } {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string" &&
    (codes as readonly string[]).includes(error.code)
  );
}

export function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
