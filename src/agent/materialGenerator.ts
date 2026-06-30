import { getLlmClient, MATERIAL_GENERATOR_MODEL } from "../llm/client.js";
import type { Profile } from "../types.js";

export interface GeneratedMaterials {
  resumeSummary: string;
  resumeBullets: string[];
  coverLetter: string;
  screeningAnswers: Array<{ question: string; answer: string }>;
}

const SUBMIT_MATERIALS_TOOL = {
  type: "function" as const,
  function: {
    name: "submit_materials",
    description: "Submit the tailored application materials drafted for this specific job.",
    parameters: {
      type: "object" as const,
      properties: {
        resumeSummary: {
          type: "string",
          description: "A 2-4 sentence summary tailoring the candidate's background to this role.",
        },
        resumeBullets: {
          type: "array",
          items: { type: "string" },
          description:
            "3-6 resume bullets, drawn from the candidate's real work history, reordered/reworded to foreground what's most relevant to this job. Do not invent experience not present in the profile.",
        },
        coverLetter: {
          type: "string",
          description:
            "A cover letter, in the voice/structure of the candidate's template, tailored to this job and company.",
        },
        screeningAnswers: {
          type: "array",
          items: {
            type: "object",
            properties: {
              question: { type: "string" },
              answer: { type: "string" },
            },
            required: ["question", "answer"],
          },
          description:
            "Draft answers to the specific screening questions found in the job posting text (e.g. 'Why do you want to work here?', work authorization, years of experience). Use the candidate's default answers where applicable. If a question asks for something not knowable from the profile (e.g. salary expectation, a fact not in the resume), write a clearly marked placeholder like '[TODO: confirm]' rather than inventing an answer.",
        },
      },
      required: ["resumeSummary", "resumeBullets", "coverLetter", "screeningAnswers"],
    },
  },
};

export async function generateMaterials(
  profile: Profile,
  job: { title: string | null; company: string | null; description: string | null },
): Promise<GeneratedMaterials> {
  const client = getLlmClient();

  const prompt = `You are helping a real candidate draft application materials for one specific job. Only use facts present in their profile below — never fabricate employers, dates, degrees, or skills that aren't there.

# Candidate profile
Name: ${profile.fullName}
Email: ${profile.email}
Phone: ${profile.phone}

Work history / skills / education (JSON):
${JSON.stringify(profile.resumeData, null, 2)}

Cover letter template/voice to follow:
${profile.coverLetterTemplate || "(no template provided — use a concise, professional tone)"}

Default answers to common screening questions (reuse verbatim when a question matches):
${JSON.stringify(profile.defaultAnswers, null, 2)}

# Job
Title: ${job.title ?? "(unknown)"}
Company: ${job.company ?? "(unknown)"}

Full scraped job posting page text (includes the job description AND the literal screening question labels from the application form — extract the actual questions from this text):
${job.description ?? "(no description scraped)"}

Draft the materials now via the submit_materials tool.`;

  const response = await client.chat.completions.create({
    model: MATERIAL_GENERATOR_MODEL,
    messages: [{ role: "user", content: prompt }],
    tools: [SUBMIT_MATERIALS_TOOL],
    tool_choice: { type: "function", function: { name: "submit_materials" } },
  });

  const toolCall = response.choices[0]?.message.tool_calls?.[0];
  if (!toolCall || toolCall.type !== "function") {
    throw new Error("Qwen did not return the expected submit_materials tool call");
  }

  return JSON.parse(toolCall.function.arguments) as GeneratedMaterials;
}
