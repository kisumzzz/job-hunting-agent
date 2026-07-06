// The fixed action vocabulary available to the form-filling agent loop.
// Deliberately, there is no "submit" tool — see submitClassifier.ts for why
// that, not a prompt instruction, is what actually prevents auto-submission.

export const AGENT_TOOLS = [
  {
    type: "function" as const,
    function: {
      name: "click",
      description:
        "Click a button/link to advance the form (e.g. a 'Next' or 'Continue' button on a multi-page application). Terminal submit buttons are blocked server-side regardless of what you pass here — if blocked, the run ends and a human reviews and submits manually.",
      parameters: {
        type: "object",
        properties: { agentId: { type: "string", description: "data-agent-id from the latest snapshot" } },
        required: ["agentId"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "type_text",
      description: "Type text into a text input or textarea.",
      parameters: {
        type: "object",
        properties: {
          agentId: { type: "string" },
          text: { type: "string" },
        },
        required: ["agentId", "text"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "select_option",
      description:
        "Select an option in a dropdown — use this for native <select> elements, custom dropdown widgets (fields where the snapshot shows isCombobox: true), AND Yes/No question toggles (fields where the snapshot shows isYesNoToggle: true / tag: 'yesno'). For native selects, pass the option's value from the snapshot's options list. For comboboxes, pass the visible option text you want (e.g. 'United States', 'Yes') — this will open the dropdown and click the matching option for you. For Yes/No toggles, pass 'Yes' or 'No'. Never use type_text or click on a field where isCombobox or isYesNoToggle is true; typing alone does not commit a value for comboboxes, and clicking a Yes/No toggle's button directly will be blocked.",
      parameters: {
        type: "object",
        properties: {
          agentId: { type: "string" },
          value: {
            type: "string",
            description: "Native <select>: the option's value. Combobox: the visible option text to match.",
          },
        },
        required: ["agentId", "value"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "upload_file",
      description: "Attach a file to a file-upload field. fileKey must be one of the candidate's own stored files — you cannot specify an arbitrary path.",
      parameters: {
        type: "object",
        properties: {
          agentId: { type: "string" },
          fileKey: { type: "string", enum: ["resume", "coverLetter"] },
        },
        required: ["agentId", "fileKey"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "check_radio",
      description: "Set a radio button's checked state.",
      parameters: {
        type: "object",
        properties: { agentId: { type: "string" }, checked: { type: "boolean" } },
        required: ["agentId", "checked"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "check_checkbox",
      description: "Set a checkbox's checked state.",
      parameters: {
        type: "object",
        properties: { agentId: { type: "string" }, checked: { type: "boolean" } },
        required: ["agentId", "checked"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "scroll",
      description: "Scroll the page, either to bring a specific field into view or generally up/down.",
      parameters: {
        type: "object",
        properties: {
          agentId: { type: "string", description: "Optional: scroll this element into view" },
          direction: { type: "string", enum: ["up", "down"] },
        },
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "screenshot",
      description: "Capture a screenshot for visual disambiguation when the DOM snapshot isn't enough to understand the page.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "report_blocker",
      description:
        "Stop and hand off to the human. Use this immediately if you see a CAPTCHA, two-factor/verification challenge, an unexpected page (e.g. redirected to login), or a field you genuinely cannot fill. Never try to solve a CAPTCHA or work around a verification challenge yourself.",
      parameters: {
        type: "object",
        properties: {
          reason: {
            type: "string",
            enum: ["captcha", "two_factor", "unexpected_page", "unsupported_field", "other"],
          },
          details: { type: "string" },
        },
        required: ["reason", "details"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "done",
      description:
        "Call this once the form is fully filled out and there is nothing left for you to do before a human reviews and submits it themselves. Do not call this until every visible required field has been addressed.",
      parameters: {
        type: "object",
        properties: { summary: { type: "string", description: "Brief summary of what was filled in and anything left for the human to double-check" } },
        required: ["summary"],
      },
    },
  },
];
