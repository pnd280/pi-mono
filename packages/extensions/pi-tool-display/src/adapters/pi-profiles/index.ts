import { formatNoticeRefs, profileNoticeSchema } from "pi-profiles/notice";

export function profileNoticeText(details: unknown): string | undefined {
  const notice = profileNoticeSchema.safeParse(details).data;
  if (!notice) return undefined;

  switch (notice.kind) {
    case "switched": {
      const { from, to } = formatNoticeRefs(notice.from, notice.to);

      return `${from} \u2192 ${to}`;
    }

    case "set":
      return notice.to.name;

    case "cleared":
      return `cleared (was ${notice.from.name})`;

    case "unavailable":
      return `unavailable (was ${notice.from.name})`;
  }
}
