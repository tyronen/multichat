export interface Prompt {
  id: string;
  kind: "chat" | "base";
  title: string;
  instructions: string;
  starter: string;
  version: number;
  archived: boolean;
  created_at: string;
  updated_at: string;
}
export interface Revision {
  id: string;
  prompt_id: string;
  version: number;
  title: string;
  instructions: string;
  starter: string;
  created_at: string;
}
export interface Conversation {
  id: string;
  title: string;
  prompt_id: string;
  model: string;
  version: number;
  created_at: string;
  updated_at: string;
}
export type GenerationStatus =
  "pending" | "streaming" | "completed" | "interrupted" | "failed" | "cancelled";
export interface Generation {
  purpose?: "chat" | "title";
  id: string;
  conversation_id: string;
  model: string;
  prompt_revision_id: string;
  base_revision_id: string | null;
  status: GenerationStatus;
  provider_id: string | null;
  error: string | null;
  imported: boolean;
  created_at: string;
}
export interface Message {
  id: string;
  conversation_id: string;
  seq: number;
  role: "user" | "assistant";
  content: string;
  generation_id: string | null;
  created_at: string;
}
export interface Usage {
  generation_id: string;
  cost: string | null;
  reserved: string;
  tokens: Record<string, unknown> | null;
  created_at: string;
}
export interface State {
  prompts: Prompt[];
  revisions: Revision[];
  conversations: Conversation[];
  messages: Message[];
  generations: Generation[];
  usage: Usage[];
}
export const EMPTY: State = {
  prompts: [],
  revisions: [],
  conversations: [],
  messages: [],
  generations: [],
  usage: [],
};
