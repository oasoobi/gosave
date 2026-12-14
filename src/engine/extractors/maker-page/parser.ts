import { MakerPageSchema } from "./schema";
import type { MakerPage } from "./schema";

export function extractMakerPage(
  html: string,
  variable = "MAKER_PAGE"
): MakerPage {
  const escaped = variable.replace(
    /[.*+?^${}()|[\]\\]/g,
    "\\$&"
  );

  const match = new RegExp(
    `window\\.${escaped}\\s*=\\s*`
  ).exec(html);

  if (!match) {
    throw new Error(`${variable} not found`);
  }

  const start = match.index + match[0].length;

  let depth = 0;
  let inString = false;
  let escapedChar = false;
  let end = -1;

  for (let i = start; i < html.length; i++) {
    const char = html[i];

    if (inString) {
      if (escapedChar) {
        escapedChar = false;
      } else if (char === "\\") {
        escapedChar = true;
      } else if (char === '"') {
        inString = false;
      }

      continue;
    }

    if (char === '"') {
      inString = true;
    } else if (char === "{") {
      depth++;
    } else if (char === "}") {
      depth--;

      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }

  if (end === -1) {
    throw new Error("Invalid JavaScript object");
  }

  const raw = html.slice(start, end);
  const parsed: unknown = JSON.parse(raw);

  return MakerPageSchema.parse(parsed);
}
