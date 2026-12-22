import { format, parseISO } from "date-fns";
import type { ScheduledDateCase } from "./docket";

export interface DailyPdfOptions {
  dateKey: string;
  entries: ScheduledDateCase[];
  advocateName?: string;
  unverified?: boolean;
}

/** Format a YYYY-MM-DD date string cleanly without any hearing time. */
function formatPdfDate(dateKey: string, pattern = "EEEE, dd MMMM yyyy"): string {
  try {
    return format(parseISO(dateKey), pattern);
  } catch {
    return dateKey;
  }
}

/** Trigger a client-side file download cleanly across desktop and mobile browsers. */
export function downloadBlobFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Generate a multi-page ADV-Diary PDF report for all hearings scheduled on `dateKey`
 * completely client-side with zero hearing times included.
 */
export async function buildDailyHearingsPdfBlob({
  dateKey,
  entries,
  advocateName,
  unverified,
}: DailyPdfOptions): Promise<{ blob: Blob; filename: string; pageCount: number }> {
  if (entries.length === 0) {
    throw new Error("No hearings scheduled for this date.");
  }

  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const bottomLimit = pageHeight - 16;

  const formattedDate = formatPdfDate(dateKey);
  const generatedOn = format(new Date(), "dd MMM yyyy HH:mm");
  const hearingDateShort = formatPdfDate(dateKey, "dd MMM yyyy");

  const drawTopHeader = (isContinuation: boolean) => {
    if (!isContinuation) {
      doc.setFillColor(11, 42, 91);
      doc.roundedRect(margin, margin, contentWidth, 28, 3, 3, "F");

      doc.setTextColor(255, 255, 255);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(16);
      doc.text("ADV-Diary", margin + 5, margin + 9.5);

      doc.setFont("helvetica", "normal");
      doc.setFontSize(9.5);
      const subtitle = advocateName?.trim()
        ? `Court Hearing Cause List · ${advocateName.trim()}`
        : "Court Hearing Cause List";
      doc.text(subtitle, margin + 5, margin + 15.5);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.text(`Date: ${formattedDate}`, margin + 5, margin + 22.5);

      // Right-aligned Total Hearings badge
      const countText = `Total Hearings: ${entries.length}`;
      doc.setFillColor(22, 73, 160);
      doc.roundedRect(pageWidth - margin - 48, margin + 5.5, 43, 17, 2, 2, "F");
      doc.setFontSize(8);
      doc.setFont("helvetica", "normal");
      doc.text("SCHEDULED", pageWidth - margin - 26.5, margin + 11.5, { align: "center" });
      doc.setFontSize(10.5);
      doc.setFont("helvetica", "bold");
      doc.text(countText, pageWidth - margin - 26.5, margin + 18.5, { align: "center" });

      return margin + 34;
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(11, 42, 91);
    doc.text(`ADV-Diary · Cause List for ${hearingDateShort} (cont.)`, margin, margin + 5);
    doc.setDrawColor(210, 218, 228);
    doc.line(margin, margin + 7.5, pageWidth - margin, margin + 7.5);
    return margin + 12;
  };

  let cursorY = drawTopHeader(false);

  entries.forEach((entry, index) => {
    const c = entry.caseData;
    const hearingNotes = entry.hearings
      .map((h) => h.notes?.trim())
      .filter((v): v is string => Boolean(v));
    const hearingResults = entry.hearings
      .map((h) => h.result?.trim())
      .filter((v): v is string => Boolean(v));

    const detailLines: string[] = [];
    if (c.caseName) detailLines.push(`Case Name: ${c.caseName}`);
    detailLines.push(`Case Number: ${c.caseNumber}   |   Court: ${c.court}`);
    detailLines.push(
      `Hearing Date: ${hearingDateShort}${c.clientPhone ? `   |   Contact: ${c.clientPhone}` : ""}`
    );

    const metaParts: string[] = [];
    if (c.oppositeParty) metaParts.push(`Opposite Party: ${c.oppositeParty}`);
    if (c.caseType) metaParts.push(`Type: ${c.caseType}`);
    if (c.stage) metaParts.push(`Stage: ${c.stage}`);
    if (c.cnrNumber) metaParts.push(`CNR: ${c.cnrNumber}`);
    if (metaParts.length > 0) detailLines.push(metaParts.join("   |   "));

    const combinedNotes = [...new Set([...hearingNotes, ...(c.notes?.trim() ? [c.notes.trim()] : [])])];
    if (combinedNotes.length > 0) {
      detailLines.push(`Case Details: ${combinedNotes.join(" · ")}`);
    }
    if (hearingResults.length > 0) {
      detailLines.push(`Outcome: ${hearingResults.join(" · ")}`);
    }

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.2);
    const wrappedBlocks = detailLines.map((line) => doc.splitTextToSize(line, contentWidth - 10) as string[]);

    const titleLine = `${index + 1}. ${c.clientName}`;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    const wrappedTitle = doc.splitTextToSize(titleLine, contentWidth - 32) as string[];

    const lineHeight = 4.6;
    const titleHeight = wrappedTitle.length * 5.2;
    const bodyLinesCount = wrappedBlocks.reduce((sum, blk) => sum + blk.length, 0);
    const cardHeight = 9 + titleHeight + bodyLinesCount * lineHeight + (wrappedBlocks.length - 1) * 1.2;

    if (cursorY + cardHeight > bottomLimit) {
      doc.addPage();
      cursorY = drawTopHeader(true);
    }

    // Card surface and left accent stripe
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(219, 226, 235);
    doc.roundedRect(margin, cursorY, contentWidth, cardHeight, 2.2, 2.2, "FD");
    doc.setFillColor(c.status === "Closed" ? 100 : 11, c.status === "Closed" ? 116 : 42, c.status === "Closed" ? 139 : 91);
    doc.rect(margin, cursorY + 1, 1.8, cardHeight - 2, "F");

    let textY = cursorY + 6.5;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(wrappedTitle, margin + 5, textY);

    // Status pill at top right of card
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(c.status === "Closed" ? 71 : 180, c.status === "Closed" ? 85 : 83, c.status === "Closed" ? 105 : 9);
    doc.text(c.status.toUpperCase(), pageWidth - margin - 4, cursorY + 6.5, { align: "right" });

    textY += titleHeight + 1.5;

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.2);
    doc.setTextColor(51, 65, 85);

    for (const block of wrappedBlocks) {
      doc.text(block, margin + 5, textY);
      textY += block.length * lineHeight + 1.2;
    }

    cursorY += cardHeight + 4;
  });

  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, pageHeight - 11.5, pageWidth - margin, pageHeight - 11.5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    if (unverified) {
      doc.setTextColor(170, 30, 20);
      doc.setFont("helvetica", "bold");
    }
    const label = unverified ? "UNVERIFIED - May be incomplete. Check court list." : "ADV-Diary";
    doc.text(`${label} - Generated ${generatedOn}`, margin, pageHeight - 7);
    doc.text(`Page ${p} of ${pageCount}`, pageWidth - margin, pageHeight - 7, { align: "right" });
  }

  const blob = doc.output("blob");
  const filename = `ADV-Diary-Hearings-${dateKey}.pdf`;
  return { blob, filename, pageCount };
}

/** Generate and immediately download the daily court hearing PDF. */
export async function downloadDailyHearingsPdf(options: DailyPdfOptions): Promise<{ filename: string; pageCount: number }> {
  const { blob, filename, pageCount } = await buildDailyHearingsPdfBlob(options);
  downloadBlobFile(blob, filename);
  return { filename, pageCount };
}
