// Writes seed/documents/voltline-fitness/membership-terms.pdf: a plain one-font text PDF, so the seed
// exercises real PDF extraction. Rerun after editing TEXT: node scripts/make-seed-pdf.mjs
import { writeFileSync } from "node:fs";

const TEXT = `VOLTLINE FITNESS - MEMBERSHIP TERMS
Version 3, effective 1 September 2026

1. Who can join
Members must be 16 or older. Members aged 16 and 17 need a parent or guardian to sign
these terms. A valid ID is needed at sign up. Student Monthly needs a valid school ID.

2. Access
Members get 24/7 access with their personal app key. Keys are personal: sharing a key
ends the membership. Staffed hours are listed in the FAQ.

3. Freezing a membership
You can freeze a Monthly Flex or Annual membership for 1 to 2 months per year, for travel
or injury. A freeze costs PHP 200 per month and must be requested 7 days ahead at the
front desk or by email. Annual memberships are extended by the frozen time.

4. Guests
Members can bring one guest per month for free during staffed hours. Guests sign a waiver.

5. Health and safety
Tell a coach about injuries or health conditions before training. Coaches can't give
medical advice; check with your doctor before starting a new programme.

6. Conduct
Wipe down equipment after use and re-rack weights. Staff can end a membership for unsafe
or abusive behaviour.

7. Price changes
We give 30 days notice by email before any price change. Annual memberships keep their
price until renewal.

8. Cancelling
Cancellation rules are in the cancellation policy.`;

const lines = TEXT.split("\n");
const esc = (s) => s.replace(/[\\()]/g, (c) => `\\${c}`);
const ops = ["BT", "/F1 10 Tf", "13 TL", "50 800 Td", ...lines.map((l) => `(${esc(l)}) '`), "ET"].join("\n");

const objects = [
  "<< /Type /Catalog /Pages 2 0 R >>",
  "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
  "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
  `<< /Length ${Buffer.byteLength(ops, "latin1")} >>\nstream\n${ops}\nendstream`,
  "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
];

let pdf = "%PDF-1.4\n";
const offsets = objects.map((body, i) => {
  const offset = Buffer.byteLength(pdf, "latin1");
  pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  return offset;
});
const xref = Buffer.byteLength(pdf, "latin1");
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
pdf += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

const out = new URL("../seed/documents/voltline-fitness/membership-terms.pdf", import.meta.url);
writeFileSync(out, pdf, "latin1");
console.log(`wrote ${out.pathname}`);
