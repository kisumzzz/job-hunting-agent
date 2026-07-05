import OpenAI from "openai";

let client: OpenAI | null = null;

const DEFAULT_BASE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1";

export function getLlmClient(): OpenAI {
  if (!client) {
    const apiKey = process.env.LLM_API_KEY ?? process.env.DASHSCOPE_API_KEY;
    if (!apiKey) {
      throw new Error("LLM_API_KEY is not set. Add it to your .env file.");
    }
    client = new OpenAI({
      apiKey,
      baseURL: process.env.LLM_BASE_URL ?? process.env.DASHSCOPE_BASE_URL ?? DEFAULT_BASE_URL,
    });
  }
  return client;
}

export const MATERIAL_GENERATOR_MODEL =
  process.env.MATERIAL_GENERATOR_MODEL ?? process.env.QWEN_MATERIAL_MODEL ?? "qwen-plus";
export const FORM_FILL_AGENT_MODEL =
  process.env.FORM_FILL_AGENT_MODEL ?? process.env.QWEN_AGENT_MODEL ?? "qwen-max";
