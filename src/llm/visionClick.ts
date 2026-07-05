export interface VisionClickTargetResult {
  x: number;
  y: number;
  reasoning: string;
}

export async function resolveVisionClickTarget(_input: {
  screenshotDataUrl: string;
  companyHint?: string | null;
  linkedinTitle?: string | null;
}): Promise<VisionClickTargetResult> {
  throw new Error("Vision click is not available in the current build");
}
