import OpenAI from "openai";

let client: OpenAI | null = null;

// Qwen via Alibaba Cloud DashScope's OpenAI-compatible endpoint. If your
// DashScope key is registered on the international console instead of the
// mainland one, set DASHSCOPE_BASE_URL to
// https://dashscope-intl.aliyuncs.com/compatible-mode/v1 in .env — the two
// regions' keys are not interchangeable, so a 401 here usually means this is
// the wrong region for your key.
const DEFAULT_BASE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1";

export function getLlmClient(): OpenAI {
  if (!client) {
    const apiKey = process.env.DASHSCOPE_API_KEY;
    if (!apiKey) {
      throw new Error("DASHSCOPE_API_KEY is not set. Add it to your .env file.");
    }
    client = new OpenAI({
      apiKey,
      baseURL: process.env.DASHSCOPE_BASE_URL ?? DEFAULT_BASE_URL,
    });
  }
  return client;
}

export const MATERIAL_GENERATOR_MODEL = process.env.QWEN_MATERIAL_MODEL ?? "qwen-plus";
export const FORM_FILL_AGENT_MODEL = process.env.QWEN_AGENT_MODEL ?? "qwen-max";
