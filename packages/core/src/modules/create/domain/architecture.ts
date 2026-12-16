import type { ArchitectureName, FitAnswers } from "./types.js";

export interface ArchitectureRecommendation {
  architecture: ArchitectureName;
  reason: string;
}

export const EXPLICIT_ARCHITECTURE_REASON = "Selected by the user.";

export const ARCHITECTURE_REASONS: Record<ArchitectureName, string> = {
  microservices:
    "Selected automatically: independent scaling, release or data ownership, or isolation needs, with a team of at least 8 and operational maturity for tracing, contract tests and on-call.",
  "event-driven":
    "Selected automatically: an event-driven core plus operational maturity for tracing, contract tests and on-call.",
  "web-queue-worker":
    "Selected automatically: event/queue needs without operational maturity, so a queue and workers are used instead of an event-driven platform.",
  "modular-monolith":
    "Selected automatically: multiple capabilities fit one deployable with module boundaries; extract services when ownership and operational maturity justify it.",
  layered:
    "Selected automatically: a small team and no distributed or isolation constraints fit a layered application.",
};

/** Exact first-match fit precedence documented in docs/cli/create.md. */
export function recommendArchitecture(teamSize: number, fit: FitAnswers): ArchitectureRecommendation {
  if ((fit.services || fit.isolation) && fit.ops && teamSize >= 8) {
    return { architecture: "microservices", reason: ARCHITECTURE_REASONS.microservices };
  }
  if (fit.events && fit.ops) {
    return { architecture: "event-driven", reason: ARCHITECTURE_REASONS["event-driven"] };
  }
  if (fit.events) {
    return { architecture: "web-queue-worker", reason: ARCHITECTURE_REASONS["web-queue-worker"] };
  }
  if (fit.isolation) {
    return {
      architecture: "modular-monolith",
      reason:
        "Selected automatically: isolation needs enforced module and data boundaries now, with extraction only when team size and operational maturity justify it.",
    };
  }
  if (teamSize <= 5 && !fit.services && !fit.events && !fit.isolation) {
    return { architecture: "layered", reason: ARCHITECTURE_REASONS.layered };
  }
  return { architecture: "modular-monolith", reason: ARCHITECTURE_REASONS["modular-monolith"] };
}
