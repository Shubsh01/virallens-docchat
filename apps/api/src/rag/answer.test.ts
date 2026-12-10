import { describe, expect, it } from "vitest";
import { finalizeAnswer, NOT_FOUND_MESSAGE, retrievalQuery } from "./answer.js";
import type { RetrievedChunk } from "./retrieve.js";

const src = (i: number): RetrievedChunk => ({
  id: `c${i}`,
  documentId: `d${i}`,
  versionId: `v${i}`,
  documentName: `Doc ${i}.pdf`,
  version: 1,
  pageNumber: i,
  kind: "text",
  section: null,
  content: `content ${i}`,
  similarity: 0.8,
  keywordHit: true,
  score: 1,
});
const sources = [src(1), src(2), src(3)];

describe("finalizeAnswer", () => {
  it("keeps valid citations and renumbers them in order of first use", () => {
    const a = finalizeAnswer("Annual leave is 21 days [3]. Sick leave is 12 days [1][3].", sources);
    expect(a.status).toBe("answered");
    expect(a.content).toBe("Annual leave is 21 days [1]. Sick leave is 12 days [2][1].");
    expect(a.citations.map((c) => [c.n, c.chunkId])).toEqual([
      [1, "c3"],
      [2, "c1"],
    ]);
  });

  it("drops citation numbers that point at no source", () => {
    const a = finalizeAnswer("It is 21 days [2] and costs $5 [7].", sources);
    expect(a.content).toBe("It is 21 days [1] and costs $5 .");
    expect(a.citations).toHaveLength(1);
  });

  it("refuses an answer with no valid citation at all", () => {
    expect(finalizeAnswer("It is probably 21 days.", sources)).toEqual({
      status: "not_found",
      content: NOT_FOUND_MESSAGE,
      citations: [],
    });
    expect(finalizeAnswer("It is 21 days [9].", sources).status).toBe("not_found");
  });

  it("maps NOT_FOUND and empty replies to a refusal", () => {
    expect(finalizeAnswer("NOT_FOUND", sources).status).toBe("not_found");
    expect(finalizeAnswer("   ", sources).status).toBe("not_found");
  });

  it("flags partial answers", () => {
    const a = finalizeAnswer("Annual leave is 21 days [1]. The documents don't say how it is paid out.", sources);
    expect(a.status).toBe("partial");
  });
});

describe("retrievalQuery", () => {
  const history = [
    { role: "user" as const, content: "How many days of annual leave do I get?" },
    { role: "assistant" as const, content: "21 days [1]." },
  ];
  it("adds the previous question to short follow-ups", () => {
    expect(retrievalQuery("and sick leave?", history)).toContain("annual leave");
  });
  it("leaves standalone questions alone", () => {
    const q = "What is the price of Oolong tea in the East region?";
    expect(retrievalQuery(q, history)).toBe(q);
  });
});
