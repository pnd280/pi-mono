export function parseFlags<Values extends Record<string, unknown>>(
  tokens: string[],
  spec: { [Flag in keyof Values]: (value: string) => Values[Flag] },
  usage: string
): Partial<Values> {
  const result: Partial<Values> = {};
  const known = (flag: string | undefined): flag is Extract<keyof Values, string> =>
    flag !== undefined && Object.hasOwn(spec, flag) && !Object.hasOwn(result, flag);

  for (let index = 0; index < tokens.length; index += 2) {
    const flag = tokens[index];
    const value = tokens[index + 1];
    if (!known(flag) || value === undefined) throw new Error(usage);
    result[flag] = spec[flag](value);
  }

  return result;
}
