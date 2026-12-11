import { z } from "zod";
import { modelFor, REASONING_OPTIONS, reasoningOptionsFor } from "./models";
const id = z.uuid();
const version = z.number().int().positive();
const title = z.string().trim().min(1).max(120);
const instructions = z.string().max(40000);
const starter = z.string().max(20000);
export const model = z.string().refine((v) => !!modelFor(v), "Choose a configured model.");
export const actionSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("prompt_save"),
      id: id.optional(),
      version: version.optional(),
      title,
      instructions,
      starter,
    })
    .refine((prompt) => prompt.id === undefined || prompt.version !== undefined, {
      path: ["version"],
      message: "Prompt updates require the current version.",
    }),
  z.object({ action: z.literal("prompt_archive"), id, archived: z.boolean() }),
  z.object({ action: z.literal("conversation_create"), prompt_id: id, model }),
  z.object({
    action: z.literal("conversation_update"),
    conversation_id: id,
    version,
    prompt_id: id.optional(),
    model: model.optional(),
    title: title.optional(),
  }),
  z.object({ action: z.literal("rewind"), conversation_id: id, version, message_id: id }),
  z.object({
    action: z.literal("message_edit"),
    conversation_id: id,
    version,
    message_id: id,
    content: z.string().trim().min(1).max(100000),
  }),
  z.object({ action: z.literal("cancel"), generation_id: id }),
]);
export const turnSchema = z
  .object({
    conversation_id: id,
    version,
    request_id: id,
    model,
    reasoning: z.enum(REASONING_OPTIONS).optional(),
    content: z.string().trim().min(1).max(100000).optional(),
  })
  .superRefine((turn, ctx) => {
    if (turn.reasoning !== undefined && !reasoningOptionsFor(turn.model).includes(turn.reasoning))
      ctx.addIssue({
        code: "custom",
        path: ["reasoning"],
        message: "Choose a supported reasoning option for this model.",
      });
  })
  .transform((turn) => ({
    ...turn,
    reasoning: turn.reasoning ?? reasoningOptionsFor(turn.model)[0],
  }));
const time = z.iso.datetime({ offset: true });
const money = z
  .string()
  .regex(/^\d+(\.\d{1,12})?$/)
  .max(35);
export const backupSchema = z
  .object({
    format: z.literal("multichat-v1"),
    data: z.object({
      prompts: z
        .array(
          z.object({
            id,
            kind: z.enum(["chat", "base"]).default("chat"),
            title,
            instructions,
            starter,
            version,
            archived: z.boolean(),
          }),
        )
        .max(500),
      revisions: z
        .array(
          z.object({ id, prompt_id: id, version, title, instructions, starter, created_at: time }),
        )
        .max(5000),
      conversations: z
        .array(
          z.object({
            id,
            title,
            prompt_id: id,
            model: z.string().min(1).max(150),
            created_at: time,
            updated_at: time,
          }),
        )
        .max(2000),
      messages: z
        .array(
          z.object({
            id,
            conversation_id: id,
            seq: z.number().int().positive(),
            role: z.enum(["user", "assistant"]),
            content: z.string().max(500000),
            generation_id: id.nullable(),
            created_at: time,
          }),
        )
        .max(30000),
      generations: z
        .array(
          z.object({
            purpose: z.enum(["chat", "title"]).optional(),
            id,
            conversation_id: id,
            model: z.string().min(1).max(150),
            prompt_revision_id: id,
            base_revision_id: id.nullable().optional(),
            status: z.enum([
              "pending",
              "streaming",
              "completed",
              "interrupted",
              "failed",
              "cancelled",
            ]),
            created_at: time,
          }),
        )
        .max(15000),
      usage: z
        .array(
          z.object({
            generation_id: id,
            cost: money.nullable(),
            reserved: money,
            tokens: z.record(z.string(), z.unknown()).nullable(),
            created_at: time,
          }),
        )
        .max(15000),
    }),
  })
  .superRefine(({ data: d }, ctx) => {
    const all = [
      ...d.prompts,
      ...d.revisions,
      ...d.conversations,
      ...d.messages,
      ...d.generations,
    ].map((x) => x.id);
    if (new Set(all).size !== all.length)
      ctx.addIssue({ code: "custom", message: "Backup contains duplicate IDs." });
    const p = new Set(d.prompts.map((x) => x.id)),
      r = new Set(d.revisions.map((x) => x.id)),
      c = new Set(d.conversations.map((x) => x.id)),
      g = new Map(d.generations.map((x) => [x.id, x.conversation_id]));
    const chatIds = new Set(d.prompts.filter((x) => x.kind !== "base").map((x) => x.id));
    const bases = d.prompts.filter((x) => x.kind === "base");
    if (bases.length > 1)
      ctx.addIssue({ code: "custom", message: "Backup contains more than one Base prompt." });
    if (
      bases.some((x) => x.title !== "Base" || x.archived || x.starter !== "") ||
      d.revisions.some(
        (x) => bases.some((b) => b.id === x.prompt_id) && (x.title !== "Base" || x.starter !== ""),
      ) ||
      d.conversations.some((x) => !chatIds.has(x.prompt_id)) ||
      d.generations.some((x) => x.base_revision_id != null && !r.has(x.base_revision_id))
    )
      ctx.addIssue({ code: "custom", message: "Backup contains an invalid Base prompt." });
    if (
      d.revisions.some((x) => !p.has(x.prompt_id)) ||
      d.conversations.some((x) => !p.has(x.prompt_id)) ||
      d.generations.some((x) => !c.has(x.conversation_id) || !r.has(x.prompt_revision_id)) ||
      d.messages.some(
        (x) => !c.has(x.conversation_id) || (x.generation_id !== null && !g.has(x.generation_id)),
      ) ||
      d.usage.some((x) => !g.has(x.generation_id)) ||
      d.prompts.some(
        (x) => !d.revisions.some((y) => y.prompt_id === x.id && y.version === x.version),
      )
    )
      ctx.addIssue({ code: "custom", message: "Backup contains missing references." });
    if (
      d.messages.some((message) => {
        const conversation = message.generation_id && g.get(message.generation_id);
        return conversation && conversation !== message.conversation_id;
      })
    )
      ctx.addIssue({
        code: "custom",
        message: "Backup contains a generation linked to a message in another conversation.",
      });
  });
