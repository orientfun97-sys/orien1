import OpenAI from "openai";

/* =====================
   LIGHT SESSION MEMORY
   (best-effort, serverless-safe)
===================== */
const sessionCache = new Map();

const ALLOWED_TRAITS = [
  "analysis",
  "risk",
  "impulse",
  "control",
  "confidence"
];

const FALLBACK_QUESTIONS = [
  {
    question: "Your phone battery is at 5% and you are expecting an important call.",
    options: [
      { text: "Reduce usage and preserve battery.", trait: "analysis" },
      { text: "Continue using normally.", trait: "impulse" }
    ]
  },
  {
    question: "You are late and traffic suddenly increases.",
    options: [
      { text: "Stay on the known route.", trait: "control" },
      { text: "Try an unfamiliar shortcut.", trait: "risk" }
    ]
  }
];

export default async function handler(req, res) {
  /* =====================
     BASIC HEADERS
  ===================== */
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    if (!process.env.OPENAI_API_KEY) {
      throw new Error("OPENAI_API_KEY missing");
    }

    const { sessionId, count = 6 } = req.body || {};

    if (!sessionId) {
      return res.status(400).json({ error: "sessionId required" });
    }

    const usedQuestions = sessionCache.get(sessionId) || [];

    const openai = new OpenAI({
      apiKey: process.env.OPENAI_API_KEY
    });

    const prompt = `
Generate ${count} UNIQUE real-world intelligence questions.

Rules:
- Daily life situations only
- EXACTLY 2 options per question
- Simple modern language
- Avoid repeating similar situations
- Do NOT mention psychology terms
- Return ONLY valid JSON array

Format:
[
  {
    "question": "string",
    "options": [
      { "text": "string", "trait": "analysis|risk|impulse|control|confidence" },
      { "text": "string", "trait": "analysis|risk|impulse|control|confidence" }
    ]
  }
]
`;

    const response = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      temperature: 0.6,
      messages: [{ role: "user", content: prompt }]
    });

    const raw = response.choices?.[0]?.message?.content;
    if (!raw) throw new Error("Empty OpenAI response");

    const start = raw.indexOf("[");
    const end = raw.lastIndexOf("]");
    if (start === -1 || end === -1) {
      throw new Error("Invalid JSON from OpenAI");
    }

    const parsed = JSON.parse(raw.slice(start, end + 1));

    if (!Array.isArray(parsed)) {
      throw new Error("Response is not an array");
    }

    const validated = parsed.filter(q =>
      typeof q.question === "string" &&
      Array.isArray(q.options) &&
      q.options.length === 2 &&
      q.options.every(
        o =>
          typeof o.text === "string" &&
          ALLOWED_TRAITS.includes(o.trait)
      )
    );

    if (validated.length === 0) {
      throw new Error("No valid questions generated");
    }

    sessionCache.set(sessionId, [
      ...usedQuestions,
      ...validated.map(q => q.question)
    ]);

    return res.status(200).json({
      success: true,
      questions: validated.slice(0, count)
    });

  } catch (err) {
    console.error("🔥 ORIEN API ERROR:", err.message);

    return res.status(200).json({
      success: false,
      fallback: true,
      questions: FALLBACK_QUESTIONS
    });
  }
}
