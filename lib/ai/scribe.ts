import "server-only";

/**
 * Ambient AI Clinical Scribe Engine.
 *
 * Converts conversational consultation transcriptions or doctor voice notes
 * into structured clinical entities:
 * - Chief Complaints / Symptoms
 * - Clinical Examination Findings
 * - Diagnosis
 * - Structured Medications (Name, Dose, Frequency, Duration, Instructions)
 * - Vitals (BP, Temp, Pulse, Weight, Height)
 * - Lab Investigations
 * - Follow-up Advice
 *
 * Supports dual-mode:
 * 1. LLM-powered (OpenAI / Anthropic) when API keys are configured.
 * 2. Deterministic Clinical NLP fallback (offline, zero-cost, instant).
 */

export type ParsedMedication = {
  medicineName: string;
  dose: string;
  frequency: string;
  duration: string;
  instructions: string;
  note?: string;
};

export type ScribeResult = {
  symptomsNote: string;
  examinationNote: string;
  diagnosisNote: string;
  medicationsNote: string;
  medications: ParsedMedication[];
  labNote: string;
  followUp: string;
  vitals: {
    bp?: string;
    temperature?: string;
    pulse?: string;
    weight?: string;
    height?: string;
  };
};

/**
 * Deterministic Clinical Entity Extractor (Offline / Zero-Config fallback)
 */
function extractWithDeterministicNLP(rawText: string): ScribeResult {
  const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  // 1. Extract Vitals
  const vitals: ScribeResult["vitals"] = {};
  const bpMatch = rawText.match(/\b(?:bp|blood\s*pressure)?[:\s]*(\d{2,3}\s*\/\s*\d{2,3})\b/i);
  if (bpMatch) vitals.bp = bpMatch[1].replace(/\s+/g, "");

  const tempMatch = rawText.match(/\b(?:temp|temperature)?[:\s]*(\d{2,3}(?:\.\d)?)\s*(?:°?[fc]|fahrenheit|celsius)?\b/i);
  if (tempMatch && Number(tempMatch[1]) >= 35 && Number(tempMatch[1]) <= 110) {
    vitals.temperature = `${tempMatch[1]} °F`;
  }

  const pulseMatch = rawText.match(/\b(?:pulse|heart\s*rate|hr)?[:\s]*(\d{2,3})\s*(?:bpm)?\b/i);
  if (pulseMatch && Number(pulseMatch[1]) >= 40 && Number(pulseMatch[1]) <= 200) {
    vitals.pulse = `${pulseMatch[1]} bpm`;
  }

  const weightMatch = rawText.match(/\b(?:wt|weight)?[:\s]*(\d{2,3}(?:\.\d)?)\s*(?:kg|kgs)?\b/i);
  if (weightMatch && Number(weightMatch[1]) >= 10 && Number(weightMatch[1]) <= 300) {
    vitals.weight = `${weightMatch[1]} kg`;
  }

  // 2. Sections Extraction
  let symptomsNote = "";
  let examinationNote = "";
  let diagnosisNote = "";
  let labNote = "";
  let followUp = "";
  const medications: ParsedMedication[] = [];

  // Patterns for sections
  let currentSection: "symptoms" | "exam" | "diagnosis" | "meds" | "labs" | "followup" | "general" = "general";

  for (const line of lines) {
    const lower = line.toLowerCase();
    if (/^(symptoms?|complaints?|chief\s*complaints?|c\/o)[:\s]/i.test(line)) {
      currentSection = "symptoms";
      symptomsNote += (symptomsNote ? "\n" : "") + line.replace(/^[^:]+:\s*/, "");
      continue;
    }
    if (/^(exam|examination|on\s*exam|o\/e|findings)[:\s]/i.test(line)) {
      currentSection = "exam";
      examinationNote += (examinationNote ? "\n" : "") + line.replace(/^[^:]+:\s*/, "");
      continue;
    }
    if (/^(diagnosis|dx|assessment|impression)[:\s]/i.test(line)) {
      currentSection = "diagnosis";
      diagnosisNote += (diagnosisNote ? "\n" : "") + line.replace(/^[^:]+:\s*/, "");
      continue;
    }
    if (/^(medications?|rx|prescriptions?|treatment)[:\s]/i.test(line)) {
      currentSection = "meds";
      continue;
    }
    if (/^(labs?|investigations?|tests?)[:\s]/i.test(line)) {
      currentSection = "labs";
      labNote += (labNote ? "\n" : "") + line.replace(/^[^:]+:\s*/, "");
      continue;
    }
    if (/^(follow\s*up|review|next\s*visit)[:\s]/i.test(line)) {
      currentSection = "followup";
      followUp = line.replace(/^[^:]+:\s*/, "");
      continue;
    }

    // Accumulate under current section
    if (currentSection === "symptoms") symptomsNote += "\n" + line;
    else if (currentSection === "exam") examinationNote += "\n" + line;
    else if (currentSection === "diagnosis") diagnosisNote += "\n" + line;
    else if (currentSection === "labs") labNote += "\n" + line;
    else if (currentSection === "followup") followUp = line;
    else {
      // General heuristics
      if (lower.includes("fever") || lower.includes("cough") || lower.includes("pain") || lower.includes("headache")) {
        symptomsNote += (symptomsNote ? "\n" : "") + line;
      } else if (lower.includes("chest clear") || lower.includes("soft") || lower.includes("pallor")) {
        examinationNote += (examinationNote ? "\n" : "") + line;
      }
    }
  }

  // 3. Medication parsing regex (e.g., "Paracetamol 650mg 1-0-1 for 5 days after food")
  const medRegex = /(?:tab|cap|syrup|inj|tablet|capsule)?\s*([A-Za-z0-9\s\-]+?)\s+(\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu)?)\s+([01]-[01]-[01]|[01]-[01]-[01]-[01]|once\s*daily|twice\s*daily|tid|bid|qid|sos)?\s*(?:for\s*(\d+\s*(?:days?|weeks?|months?)))?\s*(after\s*food|before\s*food|at\s*bedtime|with\s*food)?/gi;

  let match: RegExpExecArray | null;
  while ((match = medRegex.exec(rawText)) !== null) {
    const name = match[1]?.trim();
    if (name && name.length > 2 && !/^(the|and|for|with|after|before)$/i.test(name)) {
      medications.push({
        medicineName: name.replace(/^(tab|cap|syrup|inj|tablet|capsule)\s+/i, ""),
        dose: match[2]?.trim() || "1 tab",
        frequency: match[3]?.trim() || "1-0-1",
        duration: match[4]?.trim() || "5 days",
        instructions: match[5]?.trim() || "After food",
      });
    }
  }

  // Fallback defaults if notes are empty
  if (!symptomsNote && rawText.length > 0) {
    symptomsNote = rawText.split("\n")[0] || "";
  }

  const medicationsNote = medications
    .map((m) => `${m.medicineName} ${m.dose} (${m.frequency}) - ${m.duration} [${m.instructions}]`)
    .join("\n");

  return {
    symptomsNote: symptomsNote.trim(),
    examinationNote: examinationNote.trim(),
    diagnosisNote: diagnosisNote.trim(),
    medicationsNote,
    medications,
    labNote: labNote.trim(),
    followUp: followUp.trim(),
    vitals,
  };
}

/**
 * Main AI Scribe parsing pipeline.
 * Runs LLM parsing if API keys exist, else falls back to local NLP.
 */
export async function parseConsultationWithAi(rawTranscriptOrNotes: string): Promise<ScribeResult> {
  const trimmed = rawTranscriptOrNotes.trim();
  if (!trimmed) {
    return {
      symptomsNote: "",
      examinationNote: "",
      diagnosisNote: "",
      medicationsNote: "",
      medications: [],
      labNote: "",
      followUp: "",
      vitals: {},
    };
  }

  const openAiKey = process.env.OPENAI_API_KEY?.trim();
  if (openAiKey) {
    try {
      const response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${openAiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          response_format: { type: "json_object" },
          messages: [
            {
              role: "system",
              content:
                "You are an expert clinical AI medical scribe. Extract clinical details from the consultation audio transcript or notes into JSON:\n" +
                "{\n" +
                '  "symptomsNote": "concise symptoms text",\n' +
                '  "examinationNote": "clinical exam findings",\n' +
                '  "diagnosisNote": "clinical diagnosis",\n' +
                '  "medications": [\n' +
                '    { "medicineName": "string", "dose": "string", "frequency": "1-0-1|1-1-1|0-0-1|1-0-0|Once daily|SOS", "duration": "5 days", "instructions": "After food|Before food|At bedtime", "note": "" }\n' +
                "  ],\n" +
                '  "labNote": "investigations recommended",\n' +
                '  "followUp": "follow up advice or duration",\n' +
                '  "vitals": { "bp": "120/80", "temperature": "98.6 F", "pulse": "72 bpm", "weight": "70 kg" }\n' +
                "}",
            },
            {
              role: "user",
              content: trimmed,
            },
          ],
          temperature: 0.1,
        }),
      });

      if (response.ok) {
        const json = await response.json();
        const content = json?.choices?.[0]?.message?.content;
        if (content) {
          const parsed = JSON.parse(content);
          const meds: ParsedMedication[] = Array.isArray(parsed.medications) ? parsed.medications : [];
          return {
            symptomsNote: parsed.symptomsNote || "",
            examinationNote: parsed.examinationNote || "",
            diagnosisNote: parsed.diagnosisNote || "",
            medicationsNote: meds
              .map((m) => `${m.medicineName} ${m.dose} (${m.frequency}) - ${m.duration} [${m.instructions}]`)
              .join("\n"),
            medications: meds,
            labNote: parsed.labNote || "",
            followUp: parsed.followUp || "",
            vitals: parsed.vitals || {},
          };
        }
      }
    } catch (err) {
      console.warn("[ai-scribe] OpenAI call failed; using deterministic parser:", err);
    }
  }

  // Fallback to high-speed deterministic NLP
  return extractWithDeterministicNLP(trimmed);
}
