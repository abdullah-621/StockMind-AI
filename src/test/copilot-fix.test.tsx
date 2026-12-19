import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  aggregateOpenBomDemand,
  buildGroundedCopilotFallback,
  hasFalseZeroPortfolioClaim,
  selectMethodologyDocs,
} from "../stockmind/engine/copilotGrounding";
import { MarkdownAnswer } from "../stockmind/components/MarkdownAnswer";
import { CopilotPage } from "../stockmind/pages/CopilotPage";
import { apiFetch } from "../stockmind/lib/api";

vi.mock("../stockmind/lib/api", () => ({
  apiFetch: vi.fn(),
}));

const mockedApiFetch = vi.mocked(apiFetch);

const snapshot = {
  totalActiveSkus: 150,
  potentialDeadAndOverstockSkus: 42,
  highRiskMaterialCount: 67,
  totalInventoryValueUsd: 2278613.34,
};

describe("Copilot false-zero guard", () => {
  it("blocks the reported empty-portfolio answer when records exist", () => {
    const bad = `Based on the verified database records currently available:
* **High Dead-Stock Risk Materials:** There are **0 materials** identified with high dead-stock risk (Total Active SKUs: **0**; Potential Dead/Overstock SKUs: **0**).`;
    expect(hasFalseZeroPortfolioClaim(bad, snapshot)).toBe(true);
  });

  it("allows a true zero for a narrow subset and a correct headline", () => {
    expect(
      hasFalseZeroPortfolioClaim(
        "StockMind has **150 active SKUs**. There are 0 materials in the selected warehouse.",
        snapshot,
      ),
    ).toBe(false);
    expect(hasFalseZeroPortfolioClaim("There are no at-risk materials.", snapshot)).toBe(true);
  });

  it("builds a deterministic fallback with exact counts and top records", () => {
    const answer = buildGroundedCopilotFallback({
      snapshot,
      syntheticMaterials: 150,
      topRiskMaterials: [
        {
          sku: "SM-KNIT-0001",
          name: "Synthetic knit fabric",
          category: "Potential Dead Stock",
          score: 91,
          daysInactive: 240,
          monthsOfSupply: 18,
          inventoryValueUsd: 12345.67,
          recommendedAction: "Review recovery options.",
        },
      ],
    });
    expect(answer).toContain("**150 active SKUs**");
    expect(answer).toContain("**67 materials**");
    expect(answer).toContain("**42 potential dead/overstock SKUs**");
    expect(answer).toContain("SM-KNIT-0001");
    expect(answer).not.toContain("0 materials");
  });
});

describe("Copilot context selection", () => {
  const docs = [
    { docId: "DOC-RISK-01", title: "Risk", content: "risk method" },
    { docId: "DOC-COMP-02", title: "Compatibility", content: "qc method" },
    { docId: "DOC-RECOV-03", title: "Recovery", content: "recovery method" },
  ];

  it("does not include methodology for a normal operational question", () => {
    expect(
      selectMethodologyDocs("Which materials have the highest dead-stock risk?", docs),
    ).toEqual([]);
  });

  it("includes only the relevant methodology when asked how it works", () => {
    expect(
      selectMethodologyDocs("How is dead-stock risk score calculated?", docs).map((d) => d.docId),
    ).toEqual(["DOC-RISK-01"]);
    expect(
      selectMethodologyDocs("Explain the QC sign-off policy for substitutes", docs).map(
        (d) => d.docId,
      ),
    ).toContain("DOC-COMP-02");
  });

  it("aggregates open BOM lines by SKU instead of sending every line", () => {
    const result = aggregateOpenBomDemand([
      { order_code: "PRD-1", sku: "SKU-1", required_qty: 100, allocated_qty: 25 },
      { order_code: "PRD-2", sku: "SKU-1", required_qty: 50, allocated_qty: 50 },
      { order_code: "PRD-3", sku: "SKU-2", required_qty: 20, allocated_qty: 5 },
    ]);
    expect(result.totalOpenBomLines).toBe(3);
    expect(result.skusWithOpenDemand).toBe(2);
    expect(result.topOpenBomDemandBySku[0]).toMatchObject({
      sku: "SKU-1",
      openQty: 75,
      orderCodes: ["PRD-1"],
    });
  });
});

describe("MarkdownAnswer", () => {
  it("renders headings, bold, bullets, rules and tables without raw markers", () => {
    const { container } = render(
      <MarkdownAnswer
        text={`StockMind has **150 active SKUs**.\n\n### Highest risk\n- **SM-KNIT-0001** — *Potential Dead Stock*\n- \`SM-KNIT-0002\`\n\n---\n\n| SKU | Score |\n| --- | --- |\n| SM-KNIT-0001 | 91 |`}
      />,
    );
    expect(screen.getByText("150 active SKUs").tagName).toBe("STRONG");
    expect(screen.getByRole("heading", { name: "Highest risk" })).toBeInTheDocument();
    expect(screen.getByText("SM-KNIT-0001", { selector: "strong" })).toBeInTheDocument();
    expect(screen.getByText("Potential Dead Stock").tagName).toBe("EM");
    expect(container.querySelector("hr")).not.toBeNull();
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(container.textContent).not.toContain("**");
    expect(container.textContent).not.toContain("###");
  });

  it("does not render raw HTML from model text", () => {
    const { container } = render(
      <MarkdownAnswer text={"Safe **answer** <script>alert(1)</script>"} />,
    );
    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent).toContain("<script>alert(1)</script>");
  });
});

describe("CopilotPage optimistic chat", () => {
  beforeEach(() => {
    mockedApiFetch.mockReset();
  });

  it("shows the question and typing indicator immediately, clears input, then renders Markdown", async () => {
    let resolveChat: ((value: unknown) => void) | undefined;
    mockedApiFetch.mockImplementation((path: string) => {
      if (path === "/api/copilot/history") return Promise.resolve({ history: [] });
      return new Promise((resolve) => {
        resolveChat = resolve;
      });
    });

    render(<CopilotPage />);
    const input = screen.getByLabelText("Ask AI Inventory Copilot");
    fireEvent.change(input, { target: { value: "Which materials have high dead-stock risk?" } });
    fireEvent.click(screen.getByRole("button", { name: /Ask Copilot/i }));

    expect(screen.getByText("Which materials have high dead-stock risk?")).toBeInTheDocument();
    expect(screen.getByText(/Analyzing verified records/i)).toBeInTheDocument();
    expect(input).toHaveValue("");

    resolveChat?.({
      answer: "StockMind has **150 active SKUs**.\n\n- **SM-KNIT-0001** is high risk.",
      citations: [],
      groundedRecordsCount: 10,
    });

    await waitFor(() => expect(screen.getByText("150 active SKUs")).toBeInTheDocument());
    expect(screen.queryByText(/Analyzing verified records/i)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain("**150");
  });

  it("keeps the question in the thread on error and retries the same turn", async () => {
    let chatCalls = 0;
    mockedApiFetch.mockImplementation((path: string) => {
      if (path === "/api/copilot/history") return Promise.resolve({ history: [] });
      chatCalls += 1;
      if (chatCalls === 1) return Promise.reject(new Error("Copilot timed out."));
      return Promise.resolve({
        answer: "Recovered **answer**.",
        citations: [],
        groundedRecordsCount: 3,
      });
    });

    render(<CopilotPage />);
    fireEvent.change(screen.getByLabelText("Ask AI Inventory Copilot"), {
      target: { value: "Show recovery options" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Ask Copilot/i }));

    await waitFor(() => expect(screen.getByText("Copilot timed out.")).toBeInTheDocument());
    expect(screen.getByText("Show recovery options")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Retry question/i }));

    await waitFor(() => expect(screen.getByText("answer")).toBeInTheDocument());
    expect(screen.getAllByText("Show recovery options")).toHaveLength(1);
  });
});
