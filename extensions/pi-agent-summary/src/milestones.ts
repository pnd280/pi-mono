import { z } from "zod";

export const milestoneChannel = "pi-agent-summary:milestone";

export const maxMilestones = 20;

export const milestoneSchema = z.object({ text: z.string().trim().min(1).max(200) });
