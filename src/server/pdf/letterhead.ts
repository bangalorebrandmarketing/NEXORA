import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, degrees, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";

// BBM letterhead: A4, mark + wordmark header, orange→pink rule, numbered
// section headings, ink table headers with ivory zebra rows, "Page X of Y".
export const INK = rgb(0x1a / 255, 0x11 / 255, 0x18 / 255);
export const ORANGE = rgb(0xdf / 255, 0x61 / 255, 0x12 / 255);
export const PINK = rgb(0xd3 / 255, 0x17 / 255, 0x56 / 255);
export const IVORY = rgb(0xfc / 255, 0xf8 / 255, 0xf6 / 255);
export const BLUSH = rgb(0xf6 / 255, 0xee / 255, 0xe9 / 255);
export const MUTED = rgb(0x6b / 255, 0x62 / 255, 0x66 / 255);
const WHITE = rgb(1, 1, 1);

const A4: [number, number] = [595.28, 841.89];
const M = 48; // side margin
const TOP = 128; // body starts below header
const BOTTOM = 64;

export interface OrgProfile {
  brand_name: string; legal_name: string; tagline: string | null; phone: string | null; email: string | null;
  website: string | null; address: string | null; tax_id_label: string | null; tax_id: string | null;
}

interface Fonts { regular: PDFFont; semibold: PDFFont; display: PDFFont }
const ASSETS = path.join(process.cwd(), "src", "server", "pdf");

export class LetterheadDoc {
  private constructor(
    readonly pdf: PDFDocument,
    readonly f: Fonts,
    private mark: PDFImage,
    private org: OrgProfile,
    private footerLabel: string,
    private watermark?: string,
  ) {}
  page!: PDFPage;
  y = 0;

  static async create(org: OrgProfile, footerLabel: string, opts: { title: string; watermark?: string }) {
    const pdf = await PDFDocument.create();
    pdf.registerFontkit(fontkit);
    const [reg, semi, disp, mark] = await Promise.all([
      readFile(path.join(ASSETS, "fonts", "Barlow-Regular.ttf")),
      readFile(path.join(ASSETS, "fonts", "Barlow-SemiBold.ttf")),
      readFile(path.join(ASSETS, "fonts", "BarlowCondensed-ExtraBold.ttf")),
      readFile(path.join(ASSETS, "bbm-mark.png")),
    ]);
    const fonts = {
      regular: await pdf.embedFont(reg, { subset: true }),
      semibold: await pdf.embedFont(semi, { subset: true }),
      display: await pdf.embedFont(disp, { subset: true }),
    };
    pdf.setTitle(opts.title);
    pdf.setAuthor(org.brand_name);
    pdf.setCreator("NEXORA");
    pdf.setProducer("NEXORA");
    const doc = new LetterheadDoc(pdf, fonts, await pdf.embedPng(mark), org, footerLabel, opts.watermark);
    doc.newPage();
    return doc;
  }

  newPage() {
    this.page = this.pdf.addPage(A4);
    const p = this.page;
    const h = A4[1];
    const markW = 54;
    const markH = (this.mark.height / this.mark.width) * markW;
    p.drawImage(this.mark, { x: M, y: h - 40 - markH, width: markW, height: markH });
    p.drawText(this.org.brand_name.toUpperCase(), { x: M + markW + 12, y: h - 62, size: 19, font: this.f.display, color: INK });
    if (this.org.tagline) p.drawText(this.org.tagline.toUpperCase(), { x: M + markW + 12, y: h - 78, size: 8.5, font: this.f.semibold, color: ORANGE });
    const contact = [this.org.phone, this.org.email, this.org.website, this.org.address].filter(Boolean) as string[];
    contact.forEach((line, i) => {
      const w = this.f.regular.widthOfTextAtSize(line, 8.5);
      p.drawText(line, { x: A4[0] - M - w, y: h - 50 - i * 11, size: 8.5, font: this.f.regular, color: MUTED });
    });
    // gradient rule
    const steps = 60;
    const width = A4[0] - 2 * M;
    for (let i = 0; i < steps; i++) {
      const t = i / (steps - 1);
      p.drawRectangle({
        x: M + (width / steps) * i, y: h - 104, width: width / steps + 0.5, height: 2.2,
        color: rgb(0xdf / 255 + (0xd3 - 0xdf) / 255 * t, 0x61 / 255 + (0x17 - 0x61) / 255 * t, 0x12 / 255 + (0x56 - 0x12) / 255 * t),
      });
    }
    if (this.watermark) {
      p.drawText(this.watermark, { x: 150, y: 330, size: 96, font: this.f.display, color: PINK, opacity: 0.08, rotate: degrees(35) });
    }
    this.y = h - TOP;
  }

  ensure(space: number) {
    if (this.y - space < BOTTOM) this.newPage();
  }

  wrap(text: string, font: PDFFont, size: number, width: number): string[] {
    const out: string[] = [];
    for (const para of text.replace(/\r/g, "").split("\n")) {
      if (!para.trim()) { out.push(""); continue; }
      let line = "";
      for (const word of para.split(/\s+/)) {
        const next = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(next, size) <= width) line = next;
        else {
          if (line) out.push(line);
          // hard-break very long words
          let w = word;
          while (font.widthOfTextAtSize(w, size) > width) {
            let cut = w.length - 1;
            while (cut > 1 && font.widthOfTextAtSize(w.slice(0, cut), size) > width) cut--;
            out.push(w.slice(0, cut));
            w = w.slice(cut);
          }
          line = w;
        }
      }
      out.push(line);
    }
    return out;
  }

  title(text: string, sub?: string) {
    this.ensure(50);
    this.page.drawText(text.toUpperCase(), { x: M, y: this.y, size: 22, font: this.f.display, color: INK });
    this.y -= 18;
    if (sub) {
      this.page.drawText(sub, { x: M, y: this.y, size: 10, font: this.f.regular, color: MUTED });
      this.y -= 14;
    }
    this.y -= 8;
  }

  heading(no: number, text: string) {
    this.ensure(40);
    this.y -= 6;
    const num = String(no).padStart(2, "0");
    this.page.drawText(num, { x: M, y: this.y, size: 13, font: this.f.display, color: ORANGE });
    this.page.drawText(text.toUpperCase(), { x: M + 24, y: this.y, size: 13, font: this.f.display, color: INK });
    this.y -= 16;
  }

  paragraph(text: string, opts: { size?: number; font?: PDFFont; color?: ReturnType<typeof rgb>; indent?: number } = {}) {
    const size = opts.size ?? 10;
    const font = opts.font ?? this.f.regular;
    const x = M + (opts.indent ?? 0);
    for (const line of this.wrap(text, font, size, A4[0] - M - x)) {
      this.ensure(size + 4);
      if (line) this.page.drawText(line, { x, y: this.y, size, font, color: opts.color ?? INK });
      this.y -= size + 4;
    }
    this.y -= 4;
  }

  keyValues(rows: [string, string][]) {
    for (const [k, v] of rows) {
      const lines = this.wrap(v, this.f.regular, 10, A4[0] - 2 * M - 120);
      this.ensure(lines.length * 14);
      this.page.drawText(k, { x: M, y: this.y, size: 9, font: this.f.semibold, color: MUTED });
      lines.forEach((l, i) => this.page.drawText(l, { x: M + 120, y: this.y - i * 14, size: 10, font: this.f.regular, color: INK }));
      this.y -= Math.max(1, lines.length) * 14;
    }
    this.y -= 6;
  }

  /** cols: widths as fractions; align "r" for numbers. */
  table(head: string[], rows: string[][], cols: { w: number; align?: "l" | "r" }[], opts: { totals?: [string, string, boolean?][] } = {}) {
    const width = A4[0] - 2 * M;
    const xs: number[] = [];
    let acc = M;
    cols.forEach((c) => { xs.push(acc); acc += c.w * width; });
    const pad = 5;
    const drawRow = (cells: string[], font: PDFFont, color: ReturnType<typeof rgb>, bg?: ReturnType<typeof rgb>) => {
      const wrapped = cells.map((c, i) => this.wrap(c, font, 9, cols[i].w * width - pad * 2));
      const hgt = Math.max(...wrapped.map((w) => w.length)) * 12 + 8;
      this.ensure(hgt);
      if (bg) this.page.drawRectangle({ x: M, y: this.y - hgt + 10, width, height: hgt, color: bg });
      wrapped.forEach((lines, i) => lines.forEach((l, j) => {
        const tw = font.widthOfTextAtSize(l, 9);
        const x = cols[i].align === "r" ? xs[i] + cols[i].w * width - pad - tw : xs[i] + pad;
        this.page.drawText(l, { x, y: this.y - j * 12, size: 9, font, color });
      }));
      this.y -= hgt;
    };
    drawRow(head, this.f.semibold, WHITE, INK);
    rows.forEach((r, i) => drawRow(r, this.f.regular, INK, i % 2 ? IVORY : undefined));
    for (const [label, value, strong] of opts.totals ?? []) {
      this.ensure(18);
      const font = strong ? this.f.semibold : this.f.regular;
      if (strong) this.page.drawRectangle({ x: M + width * 0.55, y: this.y - 6, width: width * 0.45, height: 18, color: BLUSH });
      this.page.drawText(label, { x: M + width * 0.57, y: this.y, size: 10, font, color: INK });
      const tw = font.widthOfTextAtSize(value, 10);
      this.page.drawText(value, { x: M + width - pad - tw, y: this.y, size: 10, font, color: INK });
      this.y -= 18;
    }
    this.y -= 8;
  }

  /** Two signature spaces side by side (BBM left, client right): signature, name, designation, date. Kept on one page. */
  signatureBlock(parties: [string, string]) {
    const lines = ["Signature", "Name", "Designation", "Date"];
    const rowH = 34;
    this.ensure(30 + lines.length * rowH);
    const gap = 30;
    const colW = (A4[0] - 2 * M - gap) / 2;
    parties.forEach((party, c) => {
      const x = M + c * (colW + gap);
      for (const [i, l] of this.wrap(party, this.f.semibold, 10, colW).entries()) {
        this.page.drawText(l, { x, y: this.y - i * 13, size: 10, font: this.f.semibold, color: INK });
      }
    });
    const partyLines = Math.max(...parties.map((p) => this.wrap(p, this.f.semibold, 10, colW).length));
    this.y -= partyLines * 13 + 10;
    for (const label of lines) {
      const extra = label === "Signature" ? 14 : 0;
      this.y -= rowH - 14 + extra;
      parties.forEach((_, c) => {
        const x = M + c * (colW + gap);
        this.page.drawLine({ start: { x, y: this.y }, end: { x: x + colW, y: this.y }, thickness: 0.6, color: MUTED });
        this.page.drawText(label, { x, y: this.y - 10, size: 8, font: this.f.regular, color: MUTED });
      });
      this.y -= 14;
    }
    this.y -= 8;
  }

  async finish(): Promise<Uint8Array> {
    const pages = this.pdf.getPages();
    pages.forEach((p, i) => {
      p.drawText(this.footerLabel, { x: M, y: 32, size: 8, font: this.f.regular, color: MUTED });
      const label = `Page ${i + 1} of ${pages.length}`;
      const w = this.f.regular.widthOfTextAtSize(label, 8);
      p.drawText(label, { x: A4[0] - M - w, y: 32, size: 8, font: this.f.regular, color: MUTED });
    });
    return this.pdf.save();
  }
}

export function inr(n: number | string, currency = "INR") {
  const v = Number(n);
  return `${currency} ${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
